<?php

namespace Tests\Feature;

use App\Models\Exam;
use App\Models\ExamAttempt;
use App\Models\FaceEnrollToken;
use App\Models\User;
use App\Services\Realtime;
use App\Support\BiometricPolicy;
use App\Support\FaceReference;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

class FaceEnrollPhoneTest extends TestCase
{
    use RefreshDatabase;

    private const JPEG = '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

    private const POSES = ['front', 'front', 'left', 'left', 'right', 'right', 'up', 'up', 'down', 'down'];

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed();
        Storage::fake('local');
        Cache::flush();
        config(['services.ai_face.url' => 'http://face.test', 'services.realtime.internal_secret' => 'internal-secret']);
    }

    private function student(): User
    {
        return User::where('username', 'student01')->first();
    }

    private function link(): string
    {
        $url = $this->actingAs($this->student(), 'sanctum')->postJson('/api/v1/student/face/phone-link')->assertOk()->json('data.url');
        $this->app['auth']->forgetGuards();

        return basename($url);
    }

    /** The face service answers each image in turn: `true` = one clear face, `false` = no face. */
    private function faceService(array $answers): void
    {
        $seq = Http::fakeSequence('face.test/v1/embed');
        foreach ($answers as $i => $ok) {
            $seq->push($ok ? ['count' => 1, 'score' => 0.9, 'embedding' => [1.0 + $i, 2.0, 2.0, 0.0]] : ['count' => 0, 'score' => null, 'embedding' => null]);
        }
    }

    private function submit(string $token, int $n = 10, array $extra = [])
    {
        $frames = [];
        $meta = [];
        for ($i = 0; $i < $n; $i++) {
            $frames[] = UploadedFile::fake()->createWithContent("f{$i}.jpg", base64_decode(self::JPEG) . "frame-{$i}");
            $pose = self::POSES[$i % count(self::POSES)];
            // the second straight-ahead image is the most frontal one
            $meta[] = ['pose' => $pose, 'yaw' => $pose === 'front' ? ($i === 1 ? 1.5 : 6) : 20, 'pitch' => $pose === 'front' ? ($i === 1 ? -1 : 4) : 3];
        }

        return $this->post("/api/v1/public/face-enroll/{$token}/submit", $extra + [
            'frames' => $frames,
            'meta' => json_encode($meta),
            'agree' => '1',
            'consent_version' => BiometricPolicy::VERSION,
        ], ['Accept' => 'application/json']);
    }

    public function test_the_link_shows_whose_account_it_is_works_once_and_expires(): void
    {
        $student = $this->student();
        $token = $this->link();

        $info = $this->postJson("/api/v1/public/face-enroll/{$token}/info")->assertOk()->assertJsonPath('name', $student->name)->assertJsonPath('policy_version', BiometricPolicy::VERSION);
        if ($student->email) {
            $this->assertStringContainsString('***@', $info->json('email'));
            $this->assertNotSame($student->email, $info->json('email'));
        }
        $this->assertDatabaseMissing('face_enroll_tokens', ['token_hash' => $token]);

        $this->faceService(array_fill(0, 10, true));
        $this->submit($token)->assertOk()->assertJsonPath('count', 10);
        $this->postJson("/api/v1/public/face-enroll/{$token}/info")->assertStatus(410);
        $this->submit($token)->assertStatus(410);

        $student->fresh()->forceFill(['face_locked_at' => null])->save();
        $late = $this->link();
        $this->travel(FaceEnrollToken::TTL_MINUTES + 1)->minutes();
        $this->postJson("/api/v1/public/face-enroll/{$late}/info")->assertStatus(410);
        $this->postJson('/api/v1/public/face-enroll/' . str_repeat('a', 48) . '/info')->assertStatus(410);
    }

    public function test_nothing_is_processed_without_consent_to_the_current_policy(): void
    {
        $token = $this->link();
        Http::fake();

        $this->submit($token, 10, ['agree' => '0'])->assertStatus(422)->assertJsonValidationErrors('agree');
        $this->submit($token, 10, ['consent_version' => '1999-01'])->assertStatus(409)->assertJsonPath('code', 'policy_changed');

        Http::assertNothingSent();
        $this->assertFalse(FaceReference::has($this->student()->fresh()));
        $this->assertDatabaseMissing('biometric_consents', ['user_id' => $this->student()->id, 'source' => 'phone-enroll']);
    }

    public function test_too_few_or_unusable_images_are_refused_and_the_link_stays_valid(): void
    {
        $token = $this->link();

        $this->submit($token, 4)->assertStatus(422)->assertJsonValidationErrors('frames');
        $this->submit($token, 13)->assertStatus(422)->assertJsonValidationErrors('frames');

        $this->faceService([true, true, false, false, true, false, false, true, false, false]);
        $this->submit($token)->assertStatus(422)->assertJsonPath('rejected', [3, 4, 6, 7, 9, 10]);
        $this->assertFalse(FaceReference::has($this->student()->fresh()));
        Storage::disk('local')->assertMissing("faces/{$this->student()->id}");

        Http::fake(['face.test/*' => Http::response('down', 503)]);
        $this->submit($token)->assertStatus(503);

        $this->postJson("/api/v1/public/face-enroll/{$token}/info")->assertOk();
    }

    public function test_the_set_is_stored_with_the_most_frontal_image_as_the_reference(): void
    {
        $student = $this->student();
        $token = $this->link();
        $this->faceService(array_fill(0, 10, true));

        $this->submit($token)->assertOk();

        $student->refresh();
        $this->assertTrue(FaceReference::has($student));
        $this->assertNotNull($student->face_locked_at);
        $disk = Storage::disk('local');
        $this->assertSame(base64_decode(self::JPEG) . 'frame-1', $disk->get("faces/{$student->id}.jpg"));
        for ($n = 1; $n <= 10; $n++) {
            $disk->assertExists("faces/{$student->id}/{$n}.jpg");
        }
        $set = FaceReference::set($student);
        $this->assertSame(2, $set['best']);
        $this->assertSame(self::POSES, array_column($set['images'], 'pose'));
        $this->assertCount(10, $set['embeddings']);
        $this->assertEqualsWithDelta(1.0, array_sum(array_map(fn ($x) => $x * $x, $set['embeddings'][0])), 1e-4);

        $this->assertDatabaseHas('biometric_consents', ['user_id' => $student->id, 'source' => 'phone-enroll', 'policy_version' => BiometricPolicy::VERSION]);

        // the supervisor agent compares against every angle
        $attempt = ExamAttempt::create(['exam_id' => Exam::where('code', 'FOXY-2026')->value('id'), 'user_id' => $student->id, 'attempt_number' => 1, 'status' => 'IN_PROGRESS', 'started_at' => now()]);
        [$ts, $sig] = app(Realtime::class)->sign('');
        $this->withHeaders(['X-Foxy-Timestamp' => $ts, 'X-Foxy-Signature' => $sig])->get("/api/internal/v1/agent/attempts/{$attempt->id}/face-embeddings")
            ->assertOk()->assertJsonPath('count', 10);
        $this->withHeaders(['X-Foxy-Timestamp' => $ts, 'X-Foxy-Signature' => $sig])->get("/api/internal/v1/agent/attempts/{$attempt->id}/face-reference")
            ->assertOk()->assertHeader('Content-Type', 'image/jpeg');
    }

    public function test_students_cannot_enrol_from_the_laptop_webcam(): void
    {
        $frame = UploadedFile::fake()->createWithContent('f.jpg', base64_decode(self::JPEG));

        $this->actingAs($this->student(), 'sanctum')->post('/api/v1/student/face/enroll', ['frame' => $frame], ['Accept' => 'application/json'])
            ->assertStatus(403)->assertJsonPath('code', 'phone_only');
        $this->assertFalse(FaceReference::has($this->student()->fresh()));
    }

    public function test_staff_see_the_images_of_the_set_and_a_staff_upload_replaces_it(): void
    {
        $student = $this->student();
        $token = $this->link();
        $this->faceService(array_fill(0, 10, true));
        $this->submit($token)->assertOk();

        $admin = User::where('username', 'admin_ou')->first();
        $images = $this->actingAs($admin)->getJson("/admin/users/{$student->id}/face-images")->assertOk()->json('images');
        $this->assertCount(10, $images);
        $this->assertSame(['n' => 2, 'pose' => 'front', 'best' => true], $images[1]);
        $this->actingAs($admin)->get("/admin/users/{$student->id}/face-images/3")->assertOk()->assertHeader('Content-Type', 'image/jpeg');
        $this->actingAs($admin)->get("/admin/users/{$student->id}/face-images/11")->assertNotFound();
        $this->actingAs($admin)->get('/admin/faces')->assertOk();

        Http::fake(['face.test/v1/faces' => Http::response(['count' => 1, 'faces' => [['score' => 0.95]]])]);
        $this->actingAs($admin)->post("/admin/users/{$student->id}/face", ['photo' => UploadedFile::fake()->createWithContent('p.jpg', base64_decode(self::JPEG))])->assertRedirect();
        $this->assertSame([], $this->actingAs($admin)->getJson("/admin/users/{$student->id}/face-images")->json('images'));
        Storage::disk('local')->assertMissing("faces/{$student->id}/1.jpg");
    }
}

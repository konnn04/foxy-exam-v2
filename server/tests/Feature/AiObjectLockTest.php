<?php

namespace Tests\Feature;

use App\Models\Exam;
use App\Models\ExamAttempt;
use App\Models\User;
use App\Services\Realtime;
use App\Support\MonitoringConfig;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request as HttpRequest;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class AiObjectLockTest extends TestCase
{
    use RefreshDatabase;

    private const SIGNAL = 'http://ingest:8081/internal/v1/signal';

    private ExamAttempt $attempt;
    private Exam $exam;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed();
        config([
            'services.realtime.jwt_secret' => 'jwt',
            'services.realtime.internal_secret' => 'internal',
            'services.realtime.ingest_internal_url' => 'http://ingest:8081',
        ]);
        Http::fake(['http://ingest:8081/*' => Http::response(['ok' => true])]);
        $this->exam = Exam::where('code', 'FOXY-2026')->firstOrFail();
        $this->exam->update(['monitoring_config' => ['ai_face_check' => true, 'ai_objects' => true]]);
        $student = User::where('username', 'student01')->firstOrFail();
        $this->attempt = ExamAttempt::create(['exam_id' => $this->exam->id, 'user_id' => $student->id, 'attempt_number' => 1, 'status' => 'IN_PROGRESS', 'started_at' => now()]);
    }

    private function lock(array $body, ?int $id = null): \Illuminate\Testing\TestResponse
    {
        $raw = json_encode($body);
        [$ts, $sig] = app(Realtime::class)->sign($raw);

        return $this->call('POST', '/api/internal/v1/agent/attempts/' . ($id ?? $this->attempt->id) . '/object-lock', [], [], [], [
            'HTTP_X-Foxy-Timestamp' => $ts, 'HTTP_X-Foxy-Signature' => $sig, 'CONTENT_TYPE' => 'application/json', 'HTTP_ACCEPT' => 'application/json',
        ], $raw);
    }

    /** @return list<array> the commands sent to ingest */
    private function commands(): array
    {
        return collect(Http::recorded())
            ->filter(fn ($pair) => $pair[0]->url() === self::SIGNAL && isset($pair[0]['command']))
            ->map(fn ($pair) => $pair[0]['command'])->values()->all();
    }

    public function test_the_endpoint_must_be_signed(): void
    {
        $this->postJson("/api/internal/v1/agent/attempts/{$this->attempt->id}/object-lock", ['locked' => true, 'source' => 'camera', 'labels' => ['book']])->assertStatus(401);
        $this->assertSame([], $this->commands());
    }

    public function test_a_lock_reaches_the_candidate_and_is_kept_for_the_proctor_until_unlocked(): void
    {
        $this->lock(['locked' => true, 'source' => 'camera', 'labels' => ['cell phone']])->assertOk()->assertJson(['ok' => true, 'sent' => true]);

        $cmd = $this->commands()[0];
        $this->assertSame('AI_LOCK', $cmd['type']);
        $this->assertSame(['cell phone'], $cmd['labels']);
        $this->assertSame('camera', $cmd['source']);
        $this->assertStringContainsString('điện thoại', $cmd['message']);
        $this->assertStringStartsWith('ailock-', $cmd['id']);
        Http::assertSent(fn (HttpRequest $r) => $r->url() === self::SIGNAL && $r['attempt_id'] === $this->attempt->id && $r['exam_id'] === $this->exam->id && $r->hasHeader('X-Foxy-Signature'));

        $lock = $this->attempt->fresh()->device_info['ai_lock'];
        $this->assertSame(['cell phone'], $lock['camera']['labels']);
        $since = $lock['camera']['since'];

        // the agent re-sends while the object stays: the candidate gets it again, the start time is kept
        $this->travel(15)->seconds();
        $this->lock(['locked' => true, 'source' => 'camera', 'labels' => ['cell phone', 'book']])->assertOk();
        $this->assertCount(2, $this->commands());
        $lock = $this->attempt->fresh()->device_info['ai_lock'];
        $this->assertSame($since, $lock['camera']['since']);
        $this->assertSame(['cell phone', 'book'], $lock['camera']['labels']);

        // the phone camera locks separately; unlocking one source leaves the other
        $this->lock(['locked' => true, 'source' => 'phone', 'labels' => ['book']])->assertOk();
        $this->lock(['locked' => false, 'source' => 'camera'])->assertOk()->assertJson(['sent' => true]);
        $last = $this->commands()[3];
        $this->assertSame(['AI_UNLOCK', 'camera'], [$last['type'], $last['source']]);
        $this->assertSame(['phone'], array_keys($this->attempt->fresh()->device_info['ai_lock']));

        $this->lock(['locked' => false, 'source' => 'phone'])->assertOk();
        $this->assertArrayNotHasKey('ai_lock', $this->attempt->fresh()->device_info ?? []);
    }

    public function test_nothing_is_sent_when_the_exam_turns_the_lock_off(): void
    {
        $this->exam->update(['monitoring_config' => ['ai_face_check' => true, 'ai_objects' => true, 'ai_object_lock' => false]]);
        $this->lock(['locked' => true, 'source' => 'camera', 'labels' => ['book']])->assertOk()->assertJson(['sent' => false, 'reason' => 'option_off']);
        $this->assertSame([], $this->commands());
        $this->assertArrayNotHasKey('ai_lock', $this->attempt->fresh()->device_info ?? []);
    }

    public function test_the_lock_needs_an_object_check(): void
    {
        $this->exam->update(['monitoring_config' => ['ai_face_check' => true, 'ai_objects' => false, 'ai_object_lock' => true]]);
        $this->lock(['locked' => true, 'source' => 'camera', 'labels' => ['book']])->assertOk()->assertJson(['sent' => false]);
        $this->assertSame([], $this->commands());
    }

    public function test_an_attempt_that_no_longer_runs_is_not_locked_and_its_lock_is_cleared(): void
    {
        $this->lock(['locked' => true, 'source' => 'camera', 'labels' => ['book']])->assertOk();
        $this->attempt->update(['status' => 'SUBMITTED']);

        $this->lock(['locked' => true, 'source' => 'camera', 'labels' => ['book']])->assertStatus(409)->assertJson(['error' => 'not_running']);
        $this->assertCount(1, $this->commands());
        $this->assertArrayNotHasKey('ai_lock', $this->attempt->fresh()->device_info ?? []);

        $this->lock(['locked' => true, 'source' => 'camera', 'labels' => ['book']], 999999)->assertStatus(404);
    }

    public function test_bad_bodies_are_refused(): void
    {
        $this->lock(['locked' => true, 'source' => 'screen', 'labels' => ['book']])->assertStatus(422);
        $this->lock(['locked' => true, 'source' => 'camera'])->assertStatus(422);
        $this->lock(['source' => 'camera'])->assertStatus(422);
        $this->assertSame([], $this->commands());
    }

    public function test_the_option_defaults_on_with_an_object_check_and_follows_its_dependencies(): void
    {
        $this->assertTrue(MonitoringConfig::objectLockOn(['ai_face_check' => true, 'ai_objects' => true]));
        $this->assertTrue(MonitoringConfig::objectLockOn(['extra_camera' => 'optional', 'extra_camera_objects' => true]));
        $this->assertFalse(MonitoringConfig::objectLockOn(['ai_face_check' => true, 'ai_objects' => true, 'ai_object_lock' => false]));
        $this->assertFalse(MonitoringConfig::objectLockOn(['ai_face_check' => false, 'ai_objects' => true, 'ai_object_lock' => true]));
        $this->assertFalse(MonitoringConfig::objectLockOn(['extra_camera' => 'off', 'extra_camera_objects' => true]));

        $saved = MonitoringConfig::fromRequest(['ai_face_check' => true], ['ai_objects' => true]);
        $this->assertTrue($saved['ai_object_lock'], 'a form that does not send the option keeps it on');
        $this->assertFalse(MonitoringConfig::fromRequest(['ai_face_check' => true], ['ai_objects' => true, 'ai_object_lock' => false])['ai_object_lock']);
        $this->assertFalse(MonitoringConfig::fromRequest(['ai_face_check' => true], ['ai_objects' => false, 'ai_object_lock' => true])['ai_object_lock']);
    }
}

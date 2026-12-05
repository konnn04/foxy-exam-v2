<?php

namespace Tests\Feature;

use App\Models\Exam;
use App\Models\ExamAttempt;
use App\Models\User;
use App\Services\Realtime;
use App\Support\AiTuning;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request as HttpRequest;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class AiTuningTest extends TestCase
{
    use RefreshDatabase;

    private User $root;
    private User $admin;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed();
        Cache::flush();
        config([
            'services.realtime.internal_secret' => 'internal-secret',
            'services.ai_objects.url' => 'http://objects.test',
            'services.ai_objects.token' => 'tok',
            'foxy.precheck.required' => false,
        ]);
        Http::fake(['objects.test/health' => Http::response(['ok' => true, 'device' => 'cuda', 'models' => [
            'default' => 'ssdlite320_mobilenet_v3_large', 'loaded' => ['ssdlite320_mobilenet_v3_large'],
            'available' => ['ssdlite320_mobilenet_v3_large', 'fasterrcnn_mobilenet_v3_large_fpn', 'fasterrcnn_resnet50_fpn_v2', 'retinanet_resnet50_fpn_v2'],
        ]]), 'objects.test/*' => Http::response(['ok' => true])]);
        $this->root = User::where('role', 'SUPER_ADMIN')->firstOrFail();
        $this->admin = User::where('username', 'admin_ou')->firstOrFail();
    }

    private function payload(array $agent = [], array $media = []): array
    {
        return ['agent' => array_merge(AiTuning::DEFAULTS['agent'], $agent), 'media' => array_merge(AiTuning::DEFAULTS['media'], $media)];
    }

    private function signed(string $path)
    {
        [$ts, $sig] = app(Realtime::class)->sign('');

        return $this->withHeaders(['X-Foxy-Timestamp' => $ts, 'X-Foxy-Signature' => $sig])->get($path);
    }

    public function test_only_the_platform_super_admin_reads_and_changes_the_tuning(): void
    {
        $this->actingAs($this->admin)->getJson('/admin/platform/ai-tuning')->assertForbidden();
        $this->actingAs($this->admin)->post('/admin/platform/ai-tuning', $this->payload())->assertForbidden();
        $this->asSchoolAdmin($this->root, 'OU')->post('/admin/platform/ai-tuning', $this->payload())->assertForbidden();
        $this->flushSession();

        $this->actingAs($this->root)->get('/admin/platform/ai-tuning')->assertOk()->assertInertia(fn ($p) => $p
            ->component('Admin/Platform/AiTuning')
            ->where('agent.face_fps', 0.5)->where('agent.object_fps', 1)
            ->where('media.camera_resolution', '1280x720')->where('defaults.media.screen_fps', 5)
            ->where('objectService.device', 'cuda')
            ->where('objectService.available', fn ($a) => !in_array('yolo11n', collect($a)->all(), true)));
    }

    public function test_saving_is_audited_and_served_to_the_agent_and_the_client(): void
    {
        $this->actingAs($this->root)->post('/admin/platform/ai-tuning', $this->payload(
            ['face_fps' => 2, 'object_fps' => 0.5, 'object_min_score' => 0.6, 'object_model' => 'fasterrcnn_mobilenet_v3_large_fpn', 'device_window' => 4, 'device_need' => 3],
            ['camera_resolution' => '960x540', 'camera_fps' => 20, 'camera_bitrate_kbps' => 1200, 'screen_resolution' => '1920x1080', 'screen_fps' => 3, 'simulcast' => true],
        ))->assertRedirect()->assertSessionHasNoErrors();
        $this->assertDatabaseHas('audit_logs', ['action' => 'platform.ai_tuning']);
        Http::assertSent(fn (HttpRequest $r) => $r->url() === 'http://objects.test/v1/model' && $r['model'] === 'fasterrcnn_mobilenet_v3_large_fpn' && $r->hasHeader('X-AI-Token', 'tok'));

        $this->get('/api/internal/v1/agent/config')->assertStatus(401);
        $cfg = $this->signed('/api/internal/v1/agent/config')->assertOk()->json();
        $this->assertSame(array_keys(AiTuning::DEFAULTS['agent']), array_keys($cfg));
        $this->assertEquals(2, $cfg['face_fps']);
        $this->assertEquals(0.5, $cfg['object_fps']);
        $this->assertSame('fasterrcnn_mobilenet_v3_large_fpn', $cfg['object_model']);
        $this->assertSame([4, 3, 120], [$cfg['device_window'], $cfg['device_need'], $cfg['face_cooldown']]);

        $student = User::where('username', 'student01')->firstOrFail();
        $exam = Exam::where('code', 'FOXY-2026')->firstOrFail();
        $media = $this->actingAs($student, 'sanctum')->getJson("/api/v1/student/exams/{$exam->id}")->assertOk()->json('data.media');
        $this->assertSame(['width' => 960, 'height' => 540, 'fps' => 20, 'max_bitrate' => 1_200_000, 'content_hint' => 'detail', 'degradation' => 'balanced'], $media['camera']);
        $this->assertSame([1920, 1080, 3, 600_000, 'detail'], [$media['screen']['width'], $media['screen']['height'], $media['screen']['fps'], $media['screen']['max_bitrate'], $media['screen']['content_hint']]);
        $this->assertTrue($media['simulcast']);

        config(['services.realtime.jwt_secret' => str_repeat('j', 32), 'services.realtime.livekit.url' => '', 'services.realtime.record_url' => 'https://rt.test/record', 'services.realtime.ingest_url' => 'https://rt.test/ingest']);
        $attempt = ExamAttempt::create(['exam_id' => $exam->id, 'user_id' => $student->id, 'attempt_number' => 1, 'status' => 'IN_PROGRESS', 'started_at' => now()]);
        $this->actingAs($student, 'sanctum')->postJson('/api/v1/student/realtime/session', ['attempt_id' => $attempt->id])->assertOk()
            ->assertJsonPath('data.media.camera.width', 960)->assertJsonPath('data.media.screen.max_bitrate', 600_000);
    }

    public function test_defaults_before_anything_is_saved(): void
    {
        $cfg = $this->signed('/api/internal/v1/agent/config')->assertOk()->json();
        $this->assertEquals(['face_fps' => 0.5, 'object_fps' => 1, 'object_min_score' => 0.5, 'face_match_threshold' => 0.35, 'object_model' => 'ssdlite320_mobilenet_v3_large'],
            array_intersect_key($cfg, array_flip(['face_fps', 'object_fps', 'object_min_score', 'face_match_threshold', 'object_model'])));
        $m = AiTuning::clientMedia();
        $this->assertSame([1280, 720, 15, 900_000], [$m['camera']['width'], $m['camera']['height'], $m['camera']['fps'], $m['camera']['max_bitrate']]);
        $this->assertSame([1280, 720, 5, 600_000], [$m['screen']['width'], $m['screen']['height'], $m['screen']['fps'], $m['screen']['max_bitrate']]);
        $this->assertFalse($m['simulcast']);
    }

    public function test_values_outside_the_bounds_are_refused(): void
    {
        $bad = [
            [['face_fps' => 10], [], 'agent.face_fps'],
            [['object_fps' => 0.1], [], 'agent.object_fps'],
            [['screen_fps' => 3], [], 'agent.screen_fps'],
            [['object_min_score' => 0.99], [], 'agent.object_min_score'],
            [['face_match_threshold' => 0], [], 'agent.face_match_threshold'],
            [['device_window' => 3, 'device_need' => 4], [], 'agent.device_need'],
            [['face_window' => 21], [], 'agent.face_window'],
            [['people_cooldown' => 5], [], 'agent.people_cooldown'],
            [['object_model' => 'resnet9000'], [], 'agent.object_model'],
            [[], ['camera_resolution' => '4096x2160'], 'media.camera_resolution'],
            [[], ['camera_fps' => 60], 'media.camera_fps'],
            [[], ['screen_fps' => 0], 'media.screen_fps'],
            [[], ['screen_bitrate_kbps' => 50], 'media.screen_bitrate_kbps'],
            [[], ['screen_resolution' => '800x600'], 'media.screen_resolution'],
        ];
        foreach ($bad as [$agent, $media, $field]) {
            $this->actingAs($this->root)->post('/admin/platform/ai-tuning', $this->payload($agent, $media))->assertSessionHasErrors($field);
        }
        // a model the object service does not have installed (YOLO without ultralytics)
        $this->actingAs($this->root)->post('/admin/platform/ai-tuning', $this->payload(['object_model' => 'yolo11n']))->assertSessionHasErrors('agent.object_model');
        $this->assertNull(\App\Support\SystemSetting::get(AiTuning::KEY));
        $this->assertDatabaseMissing('audit_logs', ['action' => 'platform.ai_tuning']);
    }
}

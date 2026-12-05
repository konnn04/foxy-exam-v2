<?php

namespace Tests\Feature;

use App\Http\Middleware\RequireClientVersion;
use App\Models\Exam;
use App\Models\User;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class ClientVersionTest extends TestCase
{
    use RefreshDatabase;

    private User $student;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed();
        $this->student = User::where('username', 'student01')->firstOrFail();
    }

    private function studentRequest(?string $version)
    {
        $headers = $version === null ? [] : [RequireClientVersion::HEADER => $version];

        return $this->actingAs($this->student, 'sanctum')->getJson('/api/v1/student/notifications', $headers);
    }

    public function test_no_minimum_means_no_check(): void
    {
        config(['foxy.client.min_version' => null]);

        $this->studentRequest(null)->assertOk();
        $this->studentRequest('0.0.1')->assertOk();
    }

    public function test_missing_or_old_client_gets_426(): void
    {
        config(['foxy.client.min_version' => '0.1.10']);

        foreach ([null, '', 'garbage', '0.1.9', 'v0.1.2', '0.0.99'] as $version) {
            $this->studentRequest($version)
                ->assertStatus(426)
                ->assertJsonPath('error_code', 'CLIENT_OUTDATED')
                ->assertJsonPath('min_version', '0.1.10');
        }
    }

    public function test_current_or_newer_client_passes(): void
    {
        config(['foxy.client.min_version' => 'v0.1.10']);

        foreach (['0.1.10', 'v0.1.10', '0.1.11', '0.2.0', '1.0.0', '0.1.10-beta.1'] as $version) {
            $this->studentRequest($version)->assertOk();
        }
    }

    public function test_only_the_student_api_is_gated(): void
    {
        config(['foxy.client.min_version' => '9.0.0']);

        $this->getJson('/api/v1/health')->assertOk();
        $this->actingAs($this->student, 'sanctum')->getJson('/api/v1/auth/me')->assertOk();
        $this->studentRequest('1.0.0')->assertStatus(426);
    }

    public function test_unauthenticated_requests_still_get_401(): void
    {
        config(['foxy.client.min_version' => '9.0.0']);

        $this->getJson('/api/v1/student/notifications')->assertUnauthorized();
    }

    public function test_entering_an_exam_needs_the_latest_release(): void
    {
        config(['foxy.client.min_version' => null, 'foxy.client.require_latest' => true]);
        Cache::forget('foxy_latest_client_release');
        $up = true;
        Http::fake(['api.github.com/*' => function () use (&$up) {
            return $up ? Http::response([
                ['tag_name' => 'client-v0.3.0', 'draft' => false, 'prerelease' => false, 'published_at' => '2026-12-01T00:00:00Z', 'assets' => []],
                ['tag_name' => 'client-v0.2.9', 'draft' => false, 'prerelease' => false, 'published_at' => '2026-11-01T00:00:00Z', 'assets' => []],
            ]) : Http::response('', 500);
        }]);
        $exam = Exam::where('code', 'FOXY-2026')->firstOrFail();
        $enter = fn (?string $v) => $this->actingAs($this->student, 'sanctum')
            ->postJson("/api/v1/student/exams/{$exam->id}/precheck", [], $v ? [RequireClientVersion::HEADER => $v] : []);

        $enter('0.2.9')->assertStatus(426)->assertJsonPath('error_code', 'CLIENT_OUTDATED')->assertJsonPath('min_version', '0.3.0');
        $enter(null)->assertStatus(426);
        $this->assertNotSame(426, $enter('0.3.0')->status());
        $this->studentRequest('0.2.9')->assertOk(); // the rest of the app keeps working, so a running attempt is not cut off

        // GitHub unreachable: nobody is held back
        $up = false;
        Cache::forget('foxy_latest_client_release');
        $this->assertNotSame(426, $enter('0.2.9')->status());
    }

    public function test_normalize(): void
    {
        $this->assertSame('1.2.3', RequireClientVersion::normalize('v1.2.3'));
        $this->assertSame('1.2.3', RequireClientVersion::normalize(' 1.2.3+build '));
        $this->assertNull(RequireClientVersion::normalize('1.2'));
        $this->assertNull(RequireClientVersion::normalize(''));
    }
}

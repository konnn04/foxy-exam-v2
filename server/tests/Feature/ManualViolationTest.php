<?php

namespace Tests\Feature;

use App\Models\Exam;
use App\Models\ExamAttempt;
use App\Models\User;
use App\Models\Violation;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class ManualViolationTest extends TestCase
{
    use RefreshDatabase;

    private ExamAttempt $attempt;
    private User $admin;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed();
        $exam = Exam::where('code', 'FOXY-2026')->firstOrFail();
        $student = User::where('username', 'student01')->firstOrFail();
        $this->admin = User::where('username', 'admin_ou')->firstOrFail();
        $this->attempt = ExamAttempt::create(['exam_id' => $exam->id, 'user_id' => $student->id, 'attempt_number' => 1, 'status' => 'SUBMITTED', 'started_at' => now()->subMinutes(30), 'submitted_at' => now()->subMinutes(5)]);
    }

    private function flag(array $body): Violation
    {
        $this->actingAs($this->admin)->post("/admin/attempts/{$this->attempt->id}/violations", $body + ['severity' => 'LOW', 'message' => 'Nhìn sang bên cạnh'])->assertRedirect();

        return Violation::where('exam_attempt_id', $this->attempt->id)->latest('id')->firstOrFail();
    }

    public function test_a_manual_violation_is_confirmed_and_raises_the_risk(): void
    {
        $v = $this->flag(['severity' => 'HIGH']);
        $this->assertEquals(['MANUAL', true, 'proctor'], [$v->violation_type, $v->is_reviewed, $v->details['source']]);
        $this->assertGreaterThan(0, $this->attempt->fresh()->risk_score);
    }

    public function test_a_moment_picked_on_the_recordings_is_kept_inside_the_attempt(): void
    {
        $this->assertEqualsWithDelta(now()->subMinutes(10)->timestamp, $this->flag(['at' => now()->subMinutes(10)->toIso8601String()])->timestamp->timestamp, 2);
        $this->assertEqualsWithDelta($this->attempt->started_at->timestamp, $this->flag(['at' => now()->subHours(3)->toIso8601String()])->timestamp->timestamp, 2, 'never before the start');
        $this->assertEqualsWithDelta($this->attempt->submitted_at->timestamp, $this->flag(['at' => now()->toIso8601String()])->timestamp->timestamp, 2, 'never after the submission');
        $this->actingAs($this->admin)->post("/admin/attempts/{$this->attempt->id}/violations", ['severity' => 'LOW', 'message' => 'x', 'at' => 'hôm qua'])->assertSessionHasErrors('at');
    }
}

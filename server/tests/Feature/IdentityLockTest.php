<?php

namespace Tests\Feature;

use App\Models\ClassicalQuestion;
use App\Models\ClassicalQuestionAnswer;
use App\Models\Exam;
use App\Models\ExamAttempt;
use App\Models\QuestionSet;
use App\Models\User;
use App\Models\UserNotification;
use App\Services\Realtime;
use App\Support\IdentityCheck;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class IdentityLockTest extends TestCase
{
    use RefreshDatabase;

    private ExamAttempt $attempt;
    private Exam $exam;
    private User $student;
    private User $proctor;
    private ClassicalQuestion $question;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed();
        config([
            'foxy.precheck.required' => false,
            'services.realtime.jwt_secret' => 'jwt',
            'services.realtime.internal_secret' => 'internal',
            'services.realtime.ingest_internal_url' => 'http://ingest:8081',
        ]);
        Http::fake(['http://ingest:8081/*' => Http::response(['ok' => true])]);
        $this->student = User::where('username', 'student01')->firstOrFail();
        $this->exam = Exam::where('code', 'FOXY-2026')->firstOrFail();
        $set = QuestionSet::create(['organization_id' => $this->exam->organization_id, 'name' => 'Lock', 'code' => 'LOCK-1', 'type' => 'CLASSICAL', 'status' => 'PUBLISHED', 'max_score' => 10]);
        $this->question = ClassicalQuestion::create(['question_set_id' => $set->id, 'type' => 'SINGLE_CHOICE', 'content' => 'Q1', 'difficulty' => 'easy', 'points' => 1, 'order' => 1]);
        ClassicalQuestionAnswer::create(['classical_question_id' => $this->question->id, 'content' => 'A', 'is_correct' => false, 'order' => 1]);
        $b = ClassicalQuestionAnswer::create(['classical_question_id' => $this->question->id, 'content' => 'B', 'is_correct' => true, 'order' => 2]);
        $this->question->setAttribute('pick', $b->id);
        $this->exam->update(['type' => 'QUIZ', 'question_set_id' => $set->id, 'monitoring_config' => ['ai_face_check' => true]]);
        $this->proctor = User::where('organization_id', $this->exam->organization_id)->where('role', 'TEACHER')->firstOrFail();
        $this->exam->proctors()->syncWithoutDetaching([$this->proctor->id]);
        $this->attempt = ExamAttempt::create(['exam_id' => $this->exam->id, 'user_id' => $this->student->id, 'attempt_number' => 1, 'status' => 'IN_PROGRESS', 'started_at' => now()]);
    }

    private function bulk(array $body): \Illuminate\Testing\TestResponse
    {
        $raw = json_encode($body);
        [$ts, $sig] = app(Realtime::class)->sign($raw);

        return $this->call('POST', '/api/internal/v1/events/bulk', [], [], [], [
            'HTTP_X-Foxy-Timestamp' => $ts, 'HTTP_X-Foxy-Signature' => $sig, 'CONTENT_TYPE' => 'application/json', 'HTTP_ACCEPT' => 'application/json',
        ], $raw);
    }

    private function answer(): \Illuminate\Testing\TestResponse
    {
        return $this->actingAs($this->student, 'sanctum')->postJson("/api/v1/student/exams/{$this->exam->id}/take/{$this->attempt->id}/save-answer", [
            'question_id' => $this->question->id, 'answer_id' => $this->question->pick,
        ]);
    }

    public function test_a_face_mismatch_from_the_agent_locks_the_paper_and_tells_the_proctors(): void
    {
        $this->bulk(['violations' => [[
            'client_event_id' => 'agent:fm-1', 'attempt_id' => $this->attempt->id, 'violation_type' => 'FACE_MISMATCH', 'severity' => 'HIGH', 'occurred_at' => now()->getTimestampMs(),
        ]]])->assertOk();

        $this->assertTrue(IdentityCheck::locked($this->attempt));
        $commands = collect(Http::recorded())->map(fn ($p) => $p[0]['command']['type'] ?? null)->filter()->values()->all();
        $this->assertContains('ID_LOCK', $commands);
        $this->assertTrue(UserNotification::where('user_id', $this->proctor->id)->where('key', 'identity_mismatch')->exists());

        $this->answer()->assertStatus(423)->assertJsonPath('error_code', 'IDENTITY_LOCKED');
        $this->assertSame(0, DB::table('attempt_actions')->count());

        IdentityCheck::unlock($this->attempt->id);
        $this->answer()->assertOk();
        $row = DB::table('attempt_actions')->first();
        $this->assertSame('answer', $row->kind);
        $this->assertSame([$this->question->pick], json_decode($row->detail, true)['ids']);
    }

    public function test_the_attempt_page_numbers_the_actions_like_the_app(): void
    {
        $this->answer()->assertOk();
        $admin = User::where('username', 'admin_ou')->firstOrFail();
        $this->actingAs($admin)->get("/admin/attempts/{$this->attempt->id}")->assertOk()
            ->assertInertia(fn ($page) => $page->where('actions.0.question', 1)->where('actions.0.choices', ['B']));
    }
}

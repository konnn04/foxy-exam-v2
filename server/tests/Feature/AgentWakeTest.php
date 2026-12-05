<?php

namespace Tests\Feature;

use App\Models\Course;
use App\Models\Exam;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request as HttpRequest;
use Illuminate\Support\Facades\Http;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class AgentWakeTest extends TestCase
{
    use RefreshDatabase;

    private User $student;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed();
        // every AI service is faked: the test must not depend on what .env points at (CI copies .env.example)
        config([
            'services.ai_agent.url' => 'http://agent.test', 'services.ai_agent.token' => 'tok',
            'services.ai_face.url' => 'http://face.test', 'services.ai_objects.url' => 'http://objects.test',
            'services.ai_worker.enforce' => true, 'foxy.precheck.required' => false,
        ]);
        Http::fake(['agent.test/*' => Http::response(['ok' => true]), 'face.test/*' => Http::response(['ok' => true]), 'objects.test/*' => Http::response(['ok' => true])]);
        $this->student = User::where('username', 'student01')->firstOrFail();
        Sanctum::actingAs($this->student);
    }

    private function exam(array $config): Exam
    {
        static $n = 0;
        $n++;
        $course = Course::create(['organization_id' => $this->student->organization_id, 'code' => "WAKE{$n}", 'name' => 'Wake']);
        $course->students()->attach($this->student->id);

        return Exam::create([
            'organization_id' => $this->student->organization_id, 'course_id' => $course->id, 'title' => "Wake {$n}", 'code' => "WAKE-{$n}",
            'type' => 'QUIZ', 'status' => 'PUBLISHED', 'duration_minutes' => 60, 'monitoring_config' => $config,
        ]);
    }

    public function test_starting_an_ai_exam_wakes_the_agent_for_its_rooms(): void
    {
        $exam = $this->exam(['ai_face_check' => true, 'ai_objects' => true, 'extra_camera' => 'optional']);
        $attemptId = $this->postJson("/api/v1/student/exams/{$exam->id}/start")->assertOk()->json('data.attempt_id');

        Http::assertSent(fn (HttpRequest $r) => $r->url() === 'http://agent.test/v1/watch'
            && $r->hasHeader('X-AI-Token', 'tok')
            && $r['exam_id'] === $exam->id && $r['user_id'] === $this->student->id && $r['attempt_id'] === $attemptId && $r['phone'] === true);

        // resuming wakes it again (the agent may have restarted in between)
        $this->postJson("/api/v1/student/exams/{$exam->id}/start")->assertOk();
        $this->assertCount(2, Http::recorded(fn (HttpRequest $r) => str_ends_with($r->url(), '/v1/watch')));
    }

    public function test_an_exam_without_ai_checks_does_not_wake_it(): void
    {
        $exam = $this->exam(['ai_face_check' => false]);
        $this->postJson("/api/v1/student/exams/{$exam->id}/start")->assertOk();
        Http::assertNotSent(fn (HttpRequest $r) => str_ends_with($r->url(), '/v1/watch'));
    }
}

<?php

namespace Tests\Feature;

use App\Models\Exam;
use App\Models\ExamAttempt;
use App\Models\ProgrammingProblem;
use App\Models\QuestionSet;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class CodePaperTest extends TestCase
{
    use RefreshDatabase;

    public function test_the_code_paper_has_the_problems_of_the_exam_question_set(): void
    {
        $this->seed();
        $student = User::where('username', 'student01')->firstOrFail();
        $exam = Exam::where('code', 'FOXY-2026')->firstOrFail();
        $set = QuestionSet::create(['organization_id' => $exam->organization_id, 'name' => 'Code', 'code' => 'CODE-1', 'type' => 'PROGRAMMING', 'status' => 'PUBLISHED', 'max_score' => 10]);
        $mine = ProgrammingProblem::create(['question_set_id' => $set->id, 'title' => 'Tổng hai số', 'description' => 'a+b', 'difficulty' => 'easy', 'order' => 1]);
        $other = ProgrammingProblem::create(['question_set_id' => QuestionSet::create(['organization_id' => $exam->organization_id, 'name' => 'Other', 'code' => 'CODE-2', 'type' => 'PROGRAMMING', 'status' => 'PUBLISHED', 'max_score' => 10])->id, 'title' => 'Khác', 'description' => 'x', 'difficulty' => 'easy', 'order' => 1]);
        ProgrammingProblem::where('exam_id', $exam->id)->update(['exam_id' => null]);
        $exam->update(['type' => 'PROGRAMMING', 'question_set_id' => $set->id]);
        ExamAttempt::create(['exam_id' => $exam->id, 'user_id' => $student->id, 'attempt_number' => 1, 'status' => 'IN_PROGRESS', 'started_at' => now()]);

        $this->actingAs($student, 'sanctum')->getJson('/api/v1/student/paper')->assertOk()
            ->assertJsonCount(1, 'data.problems')
            ->assertJsonPath('data.problems.0.id', $mine->id)
            ->assertJsonPath('data.problems.0.allowed_languages', ['cpp', 'python', 'java']);

        // a problem from another set cannot be submitted into this attempt
        $this->actingAs($student, 'sanctum')->postJson('/api/v1/student/submit', [
            'programming_problem_id' => $other->id, 'language' => 'python', 'source_code' => 'print(1)',
        ])->assertNotFound();
        $this->actingAs($student, 'sanctum')->postJson('/api/v1/student/submit', [
            'programming_problem_id' => $mine->id, 'language' => 'python', 'source_code' => 'print(1)',
        ])->assertOk();
    }
}

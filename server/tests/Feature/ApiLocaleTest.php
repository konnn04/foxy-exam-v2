<?php

namespace Tests\Feature;

use App\Models\Course;
use App\Models\Exam;
use App\Models\ExamPrecheck;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class ApiLocaleTest extends TestCase
{
    use RefreshDatabase;

    private Exam $exam;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed();
        config(['foxy.precheck.required' => true]);
        $student = User::where('username', 'student01')->firstOrFail();
        $course = Course::create(['organization_id' => $student->organization_id, 'code' => 'LOC1', 'name' => 'Locale']);
        $course->students()->attach($student->id);
        $this->exam = Exam::create([
            'organization_id' => $student->organization_id, 'course_id' => $course->id, 'title' => 'Locale', 'code' => 'LOC-1',
            'type' => 'QUIZ', 'status' => 'PUBLISHED', 'duration_minutes' => 60, 'max_attempts' => 3,
            'monitoring_config' => ['ai_face_check' => false, 'allow_multi_monitor' => false],
        ]);
        Sanctum::actingAs($student);
    }

    public function test_student_api_errors_follow_accept_language(): void
    {
        $start = fn (string $lang) => $this->withHeader('Accept-Language', $lang)->postJson("/api/v1/student/exams/{$this->exam->id}/start", ['precheck_token' => null]);

        $start('en')->assertStatus(428)->assertJsonPath('error_code', 'PRECHECK_REQUIRED')
            ->assertJsonPath('message', __('api.exam.precheck_required', [], 'en'));
        $start('vi')->assertStatus(428)->assertJsonPath('message', __('api.exam.precheck_required', [], 'vi'));
        $start('en-US,en;q=0.9')->assertJsonPath('message', fn ($m) => str_starts_with($m, 'Complete the device check'));
        $start('fr')->assertJsonPath('message', fn ($m) => str_starts_with($m, 'Cần hoàn tất'), 'unknown language: Vietnamese');
    }

    public function test_precheck_reasons_are_localized_but_stored_in_vietnamese(): void
    {
        $env = ['os_family' => 'windows', 'vm' => ['detected' => false], 'displays' => 2, 'camera_label' => 'Integrated Camera'];
        $checks = ['network' => 'ok', 'exam' => 'ok', 'display' => 'fail', 'apps' => 'ok'];

        $this->withHeader('Accept-Language', 'en')->postJson("/api/v1/student/exams/{$this->exam->id}/precheck", ['checks' => $checks, 'env' => $env])
            ->assertStatus(422)->assertJsonPath('error_code', 'PRECHECK_FAILED')
            ->assertJsonPath('reasons', ['2 displays are in use. Only one display is allowed.', 'Not passed: display.']);

        $this->assertSame(['Đang dùng 2 màn hình. Chỉ được dùng một màn hình.', 'Chưa đạt: màn hình.'], ExamPrecheck::latest('id')->first()->reasons);
    }

    public function test_both_catalogs_have_the_same_keys(): void
    {
        $vi = json_decode(file_get_contents(lang_path('vi/api.json')), true);
        $en = json_decode(file_get_contents(lang_path('en/api.json')), true);
        $this->assertSame(array_keys($vi), array_keys($en));
    }
}

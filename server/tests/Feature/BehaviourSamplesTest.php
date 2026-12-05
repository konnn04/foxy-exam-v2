<?php

namespace Tests\Feature;

use App\Console\Commands\BehaviourExport;
use App\Models\AttemptBehaviourSample;
use App\Models\EditOpLog;
use App\Models\Exam;
use App\Models\ExamAttempt;
use App\Models\User;
use App\Models\Violation;
use App\Services\BehaviourSamples;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

class BehaviourSamplesTest extends TestCase
{
    use RefreshDatabase;

    private ExamAttempt $attempt;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed();
        $exam = Exam::where('code', 'FOXY-2026')->firstOrFail();
        $student = User::where('username', 'student01')->firstOrFail();
        $start = now()->subMinutes(10)->startOfMinute();
        $this->attempt = ExamAttempt::create(['exam_id' => $exam->id, 'user_id' => $student->id, 'attempt_number' => 1, 'status' => 'IN_PROGRESS', 'started_at' => $start]);
        $log = fn (int $sec, array $row) => EditOpLog::create(['exam_attempt_id' => $this->attempt->id, 'batch_seq' => $sec, 'created_at' => $start->copy()->addSeconds($sec)] + $row);
        $log(10, ['keystroke_count' => 40, 'paste_event_count' => 0, 'synthetic_flags' => ['cpu' => 30, 'ram' => 50, 'att' => 90, 'faces_max' => 1, 'ikd_ms' => 180, 'ikd_sd' => 40, 'mouse_count' => 3]]);
        $log(25, ['keystroke_count' => 20, 'paste_event_count' => 1, 'synthetic_flags' => ['cpu' => 70, 'att' => 70, 'faces_max' => 2, 'blur_n' => 1, 'blur_s' => 9, 'bulk_insert' => true, 'chars_count' => 300]]);
        $log(130, ['keystroke_count' => 5, 'paste_event_count' => 0, 'synthetic_flags' => ['away_s' => 12, 'no_face_s' => 4]]);
        Violation::create(['exam_attempt_id' => $this->attempt->id, 'violation_type' => 'MULTIPLE_PEOPLE', 'severity' => 'HIGH', 'details' => [], 'timestamp' => $start->copy()->addSeconds(30), 'is_reviewed' => true, 'is_false_positive' => false]);
        Violation::create(['exam_attempt_id' => $this->attempt->id, 'violation_type' => 'LOOKING_AWAY', 'severity' => 'LOW', 'details' => [], 'timestamp' => $start->copy()->addSeconds(140), 'is_reviewed' => true, 'is_false_positive' => true]);
    }

    public function test_an_attempt_becomes_one_row_per_minute(): void
    {
        $this->attempt->update(['status' => 'SUBMITTED', 'submitted_at' => $this->attempt->started_at->copy()->addMinutes(5)]);
        $this->assertSame(5, BehaviourSamples::build($this->attempt->fresh()));

        $m = AttemptBehaviourSample::where('exam_attempt_id', $this->attempt->id)->orderBy('minute')->get()->keyBy('minute');
        $this->assertSame([60, 1, 300, 3, 180, 40, 80, 2, 1, 9, 70, 50], [$m[0]->keys, $m[0]->pastes, $m[0]->injected_keys, $m[0]->clicks, $m[0]->ikd_ms, $m[0]->ikd_sd, $m[0]->attention, $m[0]->faces_max, $m[0]->blur_n, $m[0]->blur_s, $m[0]->cpu_max, $m[0]->ram_max]);
        $this->assertSame([1, 1, ['MULTIPLE_PEOPLE' => 1], 'confirmed'], [$m[0]->violations, $m[0]->violations_high, $m[0]->violation_types, $m[0]->label]);
        $this->assertSame([12, 4, 'false_positive'], [$m[2]->away_s, $m[2]->no_face_s, $m[2]->label]);
        $this->assertSame([0, null], [$m[4]->keys, $m[4]->label]);

        BehaviourSamples::build($this->attempt->fresh());
        $this->assertSame(5, AttemptBehaviourSample::where('exam_attempt_id', $this->attempt->id)->count(), 'rebuilding replaces the rows');
    }

    public function test_the_export_is_pseudonymised(): void
    {
        Storage::fake('local');
        $this->attempt->update(['status' => 'SUBMITTED', 'submitted_at' => $this->attempt->started_at->copy()->addMinutes(3)]);
        $this->artisan('behaviour:collect', ['--attempt' => $this->attempt->id])->assertSuccessful();
        $this->artisan('behaviour:export', ['--labelled' => true])->assertSuccessful();

        $csv = Storage::disk('local')->get(Storage::disk('local')->files('exports')[0]);
        $lines = array_values(array_filter(explode("\n", $csv)));
        $this->assertCount(3, $lines, 'header + the two reviewed minutes');
        $this->assertStringContainsString(BehaviourExport::pseudonym('user', $this->attempt->user_id), $lines[1]);
        $this->assertStringNotContainsString('student01', $csv);
    }
}

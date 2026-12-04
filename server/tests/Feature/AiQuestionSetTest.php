<?php

namespace Tests\Feature;

use App\Models\ClassicalQuestion;
use App\Models\Course;
use App\Models\CreditTransaction;
use App\Models\Organization;
use App\Models\QuestionSet;
use App\Models\User;
use App\Services\CreditService;
use App\Services\QuestionGenerator;
use App\Support\SystemAi;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request as HttpRequest;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class AiQuestionSetTest extends TestCase
{
    use RefreshDatabase;

    private const PAPER_JSON = '{"set":{"name":"Đề giữa kỳ Địa lý","code":"dia ly gk","subject":"Địa lý"},"questions":[
        {"kind":"single_choice","content":"Thủ đô Việt Nam?","options":[{"text":"Hà Nội","correct":true},{"text":"Huế","correct":false}],"difficulty":"EASY"},
        {"kind":"true_false","content":"Huế ở miền Trung.","is_true":true},
        {"kind":"fill_blank","content":"Sông dài nhất chảy qua Hà Nội là sông [1].","blanks":[["Hồng"]]}
    ]}';

    private User $teacher;
    private Organization $ou;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed();
        $this->teacher = User::where('username', 'teacher_ou')->firstOrFail();
        $this->ou = $this->teacher->organization;
        SystemAi::save('deepseek', '', true, 'sk-system', false);
    }

    private function paper(array $over = []): array
    {
        return ['mode' => 'extract', 'count' => 0, 'kinds' => QuestionGenerator::KINDS, 'difficulty' => 'mixed', 'language' => 'vi', 'keep_answers' => true, 'points' => 0.5, ...$over];
    }

    public function test_the_extract_prompt_copies_existing_questions_and_asks_for_set_metadata(): void
    {
        $extract = $this->actingAs($this->teacher)->postJson('/admin/question-sets/from-file/prompt', $this->paper())->assertOk()->json('prompt');
        $this->assertStringContainsString('ALREADY in the document', $extract);
        $this->assertStringContainsString('Take every question of the document', $extract);
        $this->assertStringContainsString('answer key', $extract);
        $this->assertStringContainsString('"set"', $extract);

        $limited = QuestionGenerator::systemPrompt([...$this->paper(['count' => 20, 'keep_answers' => false]), 'points' => 1, 'instructions' => null]);
        $this->assertStringContainsString('at most the first 20 questions', $limited);
        $this->assertStringContainsString('Ignore any answer key', $limited);

        $generate = QuestionGenerator::systemPrompt(['count' => 5, 'kinds' => ['essay'], 'difficulty' => 'HARD', 'language' => 'vi', 'points' => 1, 'instructions' => null]);
        $this->assertStringContainsString('exactly 5 questions', $generate);
        $this->assertStringNotContainsString('"set"', $generate);
    }

    public function test_generate_returns_drafts_and_a_free_code_and_charges_one_system_credit(): void
    {
        QuestionSet::create(['organization_id' => $this->ou->id, 'name' => 'x', 'code' => 'DIA-LY-GK', 'type' => 'CLASSICAL', 'status' => 'DRAFT', 'max_score' => 10]);
        Http::fake(['api.deepseek.com/*' => Http::response(['choices' => [['message' => ['content' => self::PAPER_JSON]]]])]);
        $before = app(CreditService::class)->balance($this->ou, 'ai');

        $res = $this->actingAs($this->teacher)->postJson('/admin/question-sets/from-file/generate', [...$this->paper(), 'text' => "Câu 1. Thủ đô Việt Nam?\nA. Hà Nội  B. Huế\nĐáp án: A"])->assertOk();

        $this->assertCount(3, $res->json('questions'));
        $this->assertSame('Đề giữa kỳ Địa lý', $res->json('set.name'));
        $this->assertSame('DIA-LY-GK-2', $res->json('set.code'), 'the suggested code is made unique in the school');
        $this->assertSame(0.5, $res->json('questions.0.points'));
        $this->assertSame($before - 1, $res->json('ai_credits'));
        Http::assertSent(fn (HttpRequest $r) => str_contains($r['messages'][0]['content'], 'ALREADY in the document') && str_contains($r['messages'][1]['content'], 'Exam paper'));
        $this->assertSame(0, QuestionSet::where('code', 'DIA-LY-GK-2')->count(), 'nothing saved before review');
    }

    public function test_a_scanned_paper_goes_to_gemini_as_a_file(): void
    {
        SystemAi::save('gemini', '', true, 'g-key', false);
        Http::fake(['generativelanguage.googleapis.com/*' => Http::response(['candidates' => [['content' => ['parts' => [['text' => self::PAPER_JSON]]]]]])]);

        $this->actingAs($this->teacher)->post('/admin/question-sets/from-file/generate', [
            ...$this->paper(), 'file' => UploadedFile::fake()->create('de-scan.pdf', 20, 'application/pdf'),
        ], ['Accept' => 'application/json'])->assertOk()->assertJsonCount(3, 'questions');

        Http::assertSent(fn (HttpRequest $r) => $r->hasHeader('x-goog-api-key', 'g-key') && isset($r['contents'][0]['parts'][1]['inline_data']));
    }

    public function test_save_creates_the_whole_set_in_one_transaction_without_charging_again(): void
    {
        $course = Course::create(['organization_id' => $this->ou->id, 'code' => 'GEO', 'name' => 'Địa lý']);
        $drafts = QuestionGenerator::normalize(self::PAPER_JSON)['questions'];
        $ledger = CreditTransaction::count();

        $res = $this->actingAs($this->teacher)->postJson('/admin/question-sets/from-file/save', [
            'name' => 'Đề giữa kỳ', 'code' => 'gk-01', 'course_id' => $course->id, 'questions' => $drafts,
        ])->assertOk();

        $set = QuestionSet::findOrFail($res->json('id'));
        $this->assertSame("/admin/question-sets/{$set->id}", $res->json('url'));
        $this->assertSame(['CLASSICAL', 'DRAFT', 'GK-01', $course->id, $this->ou->id], [$set->type, $set->status, $set->code, $set->course_id, $set->organization_id]);
        $this->assertSame(['SINGLE_CHOICE', 'TRUE_FALSE', 'MULTIPLE_FILL_IN_BLANK'], ClassicalQuestion::where('question_set_id', $set->id)->orderBy('order')->pluck('type')->all());
        $this->assertDatabaseHas('audit_logs', ['action' => 'bank.ai_import_save', 'target_id' => (string) $set->id]);
        $this->assertSame($ledger, CreditTransaction::count(), 'the credit was taken when the AI ran, not again on save');

        // the same code again, or one bad question: nothing is created
        $this->actingAs($this->teacher)->postJson('/admin/question-sets/from-file/save', ['name' => 'Lại', 'code' => 'GK-01', 'questions' => $drafts])->assertStatus(422)->assertJsonValidationErrors('code');
        $bad = [$drafts[0], ['type' => 'SINGLE_CHOICE', 'content' => 'x', 'difficulty' => 'EASY', 'answers' => [['content' => 'a', 'is_correct' => false], ['content' => 'b', 'is_correct' => false]]]];
        $this->actingAs($this->teacher)->postJson('/admin/question-sets/from-file/save', ['name' => 'Hỏng', 'code' => 'GK-02', 'questions' => $bad])->assertStatus(422);
        $this->assertFalse(QuestionSet::where('code', 'GK-02')->exists());
    }

    public function test_a_course_of_another_school_is_refused_and_no_credits_means_no_call(): void
    {
        $other = Organization::create(['name' => 'Khác', 'code' => 'OTHER', 'slug' => 'other', 'type' => 'UNIVERSITY', 'status' => 'ACTIVE']);
        $foreign = Course::create(['organization_id' => $other->id, 'code' => 'F1', 'name' => 'Ngoại']);
        $drafts = QuestionGenerator::normalize(self::PAPER_JSON)['questions'];
        $status = $this->actingAs($this->teacher)->postJson('/admin/question-sets/from-file/save', ['name' => 'x', 'code' => 'X1', 'course_id' => $foreign->id, 'questions' => $drafts])->status();
        $this->assertContains($status, [403, 404]);
        $this->assertFalse(QuestionSet::where('code', 'X1')->exists());

        $credits = app(CreditService::class);
        $credits->adjust($this->ou, 'ai', -$credits->balance($this->ou, 'ai'), 'adjust', 'test', null);
        Http::fake();
        $this->actingAs($this->teacher)->postJson('/admin/question-sets/from-file/generate', [...$this->paper(), 'text' => 'Câu 1 …'])
            ->assertStatus(422)->assertJsonPath('message', fn ($m) => str_contains($m, 'hết credit AI'));
        Http::assertNothingSent();
    }

    public function test_manual_mode_parses_pasted_json_with_the_set_metadata(): void
    {
        $this->actingAs($this->teacher)->postJson('/admin/question-sets/from-file/parse', ['json' => self::PAPER_JSON])->assertOk()
            ->assertJsonCount(3, 'questions')->assertJsonPath('set.code', 'DIA-LY-GK')->assertJsonPath('set.subject', 'Địa lý');
    }
}

<?php

namespace App\Http\Controllers\Admin;

use App\Http\Controllers\Controller;
use App\Models\Course;
use App\Models\QuestionSet;
use App\Services\CreditService;
use App\Services\QuestionGenerator;
use App\Services\TenantContext;
use App\Support\Audit;
use App\Support\ClassicalQuestionWriter;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use RuntimeException;

/** "Tạo bộ đề từ file (AI)" on the question bank list: an exam paper in, a whole new CLASSICAL set out. */
class AiQuestionSetController extends Controller
{
    public function __construct(private TenantContext $tenant)
    {
    }

    private function options(Request $request): array
    {
        $v = $request->validate([
            'mode' => ['required', 'in:extract,generate'],
            'count' => ['required', 'integer', 'min:0', 'max:100'],
            'kinds' => ['required', 'array', 'min:1'],
            'kinds.*' => ['in:' . implode(',', QuestionGenerator::KINDS)],
            'difficulty' => ['required', 'in:mixed,EASY,MEDIUM,HARD,EXPERT'],
            'language' => ['required', 'in:vi,en'],
            'points' => ['nullable', 'numeric', 'min:0', 'max:100'],
            'keep_answers' => ['nullable', 'boolean'],
            'instructions' => ['nullable', 'string', 'max:1000'],
        ]);
        $count = (int) $v['count'];
        if ($v['mode'] === 'generate' && $count < 1) {
            $count = 10; // "take everything" only means something for an existing paper
        }

        return [
            'mode' => $v['mode'], 'count' => $count, 'kinds' => array_values(array_unique($v['kinds'])), 'difficulty' => $v['difficulty'],
            'language' => $v['language'], 'points' => (float) ($v['points'] ?? 1), 'instructions' => $v['instructions'] ?? null,
            'keep_answers' => (bool) ($v['keep_answers'] ?? true), 'with_meta' => true,
        ];
    }

    /** A code not used yet in this organization (the AI's suggestion, or one derived from the name). */
    private function freeCode(?array $set): string
    {
        $base = $set['code'] ?? '';
        if ($base === '') {
            $base = strtoupper(Str::of(Str::ascii($set['name'] ?? 'AI'))->replaceMatches('/[^A-Za-z0-9]+/', '-')->trim('-')->limit(20, ''));
        }
        $base = mb_substr($base ?: 'AI', 0, 40);
        $code = $base;
        for ($i = 2; QuestionSet::where('organization_id', $this->tenant->id())->where('code', $code)->exists(); $i++) {
            $code = "{$base}-{$i}";
        }

        return $code;
    }

    private function withSuggestion(array $result): array
    {
        $set = $result['set'] ?? null;
        $result['set'] = ['name' => $set['name'] ?? '', 'subject' => $set['subject'] ?? '', 'code' => $this->freeCode($set)];

        return $result;
    }

    public function prompt(Request $request)
    {
        return response()->json(['prompt' => QuestionGenerator::systemPrompt($this->options($request))]);
    }

    public function generate(Request $request, QuestionGenerator $gen, CreditService $credits)
    {
        $o = $this->options($request);
        $request->validate([
            'text' => ['nullable', 'string', 'max:200000'],
            'file' => ['nullable', 'file', 'max:15360', 'mimes:pdf,png,jpg,jpeg,webp'],
        ]);
        $text = (string) $request->input('text', '');
        $file = $request->file('file');
        if (trim($text) === '' && !$file) {
            return response()->json(['message' => 'Hãy chọn tệp hoặc dán nội dung đề thi.'], 422);
        }
        $org = $this->tenant->current();

        try {
            $result = $gen->generate($org, $o, $text, $file ? ['mime' => $file->getMimeType(), 'data' => $file->get()] : null, 'ai:new-set');
        } catch (RuntimeException $e) {
            return response()->json(['message' => $e->getMessage()], 422);
        } catch (\Throwable $e) {
            report($e);

            return response()->json(['message' => 'Không kết nối được tới nhà cung cấp AI. Thử lại sau ít phút.'], 502);
        }

        Audit::record('bank.ai_import_generate', 'Đọc đề bằng AI (' . ($o['mode'] === 'extract' ? 'trích câu có sẵn' : 'soạn câu mới') . ')', 'bank', null,
            ['model' => $result['model'], 'returned' => count($result['questions']), 'source' => $result['source'], 'charged' => $result['charged']]);

        return response()->json([...$this->withSuggestion($result), 'ai_credits' => $credits->balance($org, 'ai')]);
    }

    /** JSON pasted back from a chatbot (manual mode). */
    public function parse(Request $request)
    {
        $v = $request->validate(['json' => ['required', 'string', 'max:500000'], 'points' => ['nullable', 'numeric', 'min:0', 'max:100']]);
        try {
            return response()->json($this->withSuggestion(QuestionGenerator::normalize($v['json'], (float) ($v['points'] ?? 1))));
        } catch (RuntimeException $e) {
            return response()->json(['message' => $e->getMessage()], 422);
        }
    }

    /** Creates the set (CLASSICAL, DRAFT) and every kept question in one transaction. */
    public function save(Request $request)
    {
        $orgId = $this->tenant->id();
        $rules = [
            'name' => ['required', 'string', 'max:255'],
            'code' => ['required', 'string', 'max:50', 'regex:/^[A-Za-z0-9_\-]+$/', Rule::unique('question_sets', 'code')->where('organization_id', $orgId)],
            'course_id' => ['nullable', 'integer', 'exists:courses,id'],
            'description' => ['nullable', 'string', 'max:2000'],
            'max_score' => ['nullable', 'numeric', 'min:0', 'max:1000'],
            'questions' => ['required', 'array', 'min:1', 'max:100'],
        ];
        foreach (ClassicalQuestionWriter::rules('questions.*.') as $k => $r) {
            $rules[$k] = $r;
        }
        $v = $request->validate($rules, ['code.unique' => 'Mã bộ đề đã tồn tại trong đơn vị. Hãy đổi mã khác.']);
        if (!empty($v['course_id'])) {
            $this->tenant->enforceOwnership(Course::findOrFail($v['course_id']));
        }

        $qs = DB::transaction(function () use ($v, $orgId) {
            $qs = QuestionSet::create([
                'organization_id' => $orgId,
                'course_id' => $v['course_id'] ?? null,
                'name' => $v['name'],
                'code' => strtoupper($v['code']),
                'type' => 'CLASSICAL',
                'description' => $v['description'] ?? null,
                'max_score' => $v['max_score'] ?? 10,
                'status' => 'DRAFT',
                'created_by' => Auth::id(),
            ]);
            foreach ($v['questions'] as $i => $q) {
                abort_if($q['type'] === 'GROUP_QUESTION', 422, 'Không tạo câu hỏi nhóm từ AI.');
                ClassicalQuestionWriter::check($q, 'Câu ' . ($i + 1));
                ClassicalQuestionWriter::store($qs, $q, null, $i + 1);
            }

            return $qs;
        });
        Audit::record('bank.ai_import_save', "Tạo bộ đề {$qs->code} từ file bằng AI (" . count($v['questions']) . ' câu)', 'bank', $qs->id);

        return response()->json(['id' => $qs->id, 'saved' => count($v['questions']), 'url' => "/admin/question-sets/{$qs->id}"]);
    }
}

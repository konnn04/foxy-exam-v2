<?php

namespace App\Services;

use App\Models\Organization;
use App\Support\SystemAi;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\Http;
use RuntimeException;

/**
 * Turns study material (text, or a PDF / image for Gemini, which reads it with its own OCR) into DRAFT questions in the
 * exact payload format of POST /admin/question-sets/{id}/classical-questions. Nothing is saved here: the lecturer reviews
 * the drafts first. The organization's own key (Cài đặt tổ chức → Trợ lý AI) is free; without one the platform's system AI
 * is used when the platform allows it, at the cost of AI credits (docs/SYSTEM_GUIDE.md, "Tín dụng (credit) và AI hệ thống").
 */
class QuestionGenerator
{
    public function __construct(private CreditService $credits)
    {
    }

    public const PROVIDERS = [
        'gemini' => ['label' => 'Google Gemini', 'model' => 'gemini-2.5-flash', 'files' => true],
        'deepseek' => ['label' => 'DeepSeek', 'model' => 'deepseek-chat', 'files' => false],
    ];

    public const KINDS = ['single_choice', 'multiple_choice', 'true_false', 'fill_blank', 'short_answer', 'essay'];

    private const MAX_SOURCE_CHARS = 60000;

    /** @return array{provider:string,model:string,enabled:bool,has_key:bool,key_hint:?string} */
    public static function settingsFor(Organization $org): array
    {
        $ai = $org->settings['ai'] ?? [];
        $provider = isset(self::PROVIDERS[$ai['provider'] ?? '']) ? $ai['provider'] : 'gemini';
        $key = self::decryptKey($ai['api_key'] ?? null);

        return [
            'provider' => $provider,
            'model' => $ai['model'] ?? '',
            'enabled' => (bool) ($ai['enabled'] ?? false),
            'has_key' => $key !== null,
            'key_hint' => $key ? '••••' . substr($key, -4) : null,
        ];
    }

    public static function decryptKey(?string $stored): ?string
    {
        if (!$stored) {
            return null;
        }
        try {
            return Crypt::decryptString($stored);
        } catch (\Throwable) {
            return null; // APP_KEY rotated: the admin has to enter the key again
        }
    }

    /**
     * Which key a request of this organization would use: its own (free) or the platform's (AI credits).
     *
     * @return array{source:string,provider:string,model:string,key:string}
     */
    public function resolve(Organization $org): array
    {
        $own = self::settingsFor($org);
        $key = self::decryptKey($org->settings['ai']['api_key'] ?? null);
        if ($own['enabled'] && $key) {
            return ['source' => 'own', 'provider' => $own['provider'], 'model' => $own['model'] ?: self::PROVIDERS[$own['provider']]['model'], 'key' => $key];
        }
        $system = SystemAi::config();
        if ($system && $this->credits->allowsSystemAi($org)) {
            return ['source' => 'system', ...$system];
        }

        throw new RuntimeException($system
            ? 'Trường chưa bật Trợ lý AI riêng (Cài đặt tổ chức → Trợ lý AI) và AI hệ thống chưa được mở cho đơn vị này. Liên hệ quản trị nền tảng.'
            : 'Trường chưa bật Trợ lý AI hoặc chưa nhập khoá API (Cài đặt tổ chức → Trợ lý AI).');
    }

    /** For the UI: where generation would run and what it costs. Never contains a key. */
    public function availability(Organization $org): array
    {
        try {
            $r = $this->resolve($org);
        } catch (RuntimeException) {
            $r = null;
        }

        return [
            'source' => $r['source'] ?? null,
            'provider' => $r['provider'] ?? null,
            'files' => $r ? self::PROVIDERS[$r['provider']]['files'] : false,
            'ai_credits' => $this->credits->balance($org, 'ai'),
            'cost' => ($r['source'] ?? null) === 'system' ? SystemAi::aiCost() : 0,
        ];
    }

    /**
     * The instructions every provider receives. Kept in one place so the manual "copy the prompt" mode and the API mode
     * produce the same JSON. mode "generate" writes new questions from study material; "extract" copies the questions of
     * an existing exam paper faithfully. with_meta also asks for a suggested set name / code / subject.
     *
     * @param  array{count:int,kinds:array<int,string>,difficulty:string,language:string,points:float,instructions:?string,mode?:string,keep_answers?:bool,with_meta?:bool}  $o
     */
    public static function systemPrompt(array $o): string
    {
        $kinds = implode(', ', $o['kinds']);
        $lang = $o['language'] === 'en' ? 'English' : 'Vietnamese (tiếng Việt có dấu)';
        $extra = trim((string) ($o['instructions'] ?? ''));
        $extract = ($o['mode'] ?? 'generate') === 'extract';

        if ($extract) {
            $count = (int) $o['count'] > 0 ? "Take at most the first {$o['count']} questions, in the order of the document." : 'Take every question of the document, in order.';
            $difficulty = $o['difficulty'] === 'mixed' ? 'Estimate the difficulty of each question.' : "Mark every question {$o['difficulty']}.";
            $answers = ($o['keep_answers'] ?? true)
                ? 'If the document has an answer key (marked options, a key table, bold or underlined answers, "Đáp án"), use it exactly. Only when a question has no key, solve it yourself.'
                : 'Ignore any answer key in the document and solve every question yourself.';
            $rules = <<<RULES
You are digitising an existing exam paper for a university exam system (FoxyExam). Copy the questions that are ALREADY in the document the user provides.

Rules
- Do not write new questions and do not drop questions that fit an allowed kind. {$count}
- Keep the wording, numbers, formulas and options exactly as written (fix only obvious OCR errors). Do not translate. Remove the question numbering ("Câu 1.", "1)") and option letters ("A.", "B)") from the text.
- Allowed question kinds: {$kinds}. Map every question to the closest allowed kind; skip a question only when none fits.
- {$answers}
- {$difficulty} Use EASY | MEDIUM | HARD | EXPERT.
- fill_blank: replace each blank (….., ___) in "content" with [1], [2]… and list the accepted answers of each blank in "blanks".
- short_answer: "reference" is the expected answer, under 300 characters. essay: "reference" holds the grading guide if the document has one.
- "explanation": the explanation given in the document, or one short sentence justifying the answer.
- "topic": a short tag (max 40 characters) naming the chapter or concept.
- Use plain text. Use LaTeX between $ $ only for formulas. No Markdown headings.
RULES;
        } else {
            $difficulty = $o['difficulty'] === 'mixed'
                ? 'a balanced mix: about 30% EASY, 40% MEDIUM, 20% HARD, 10% EXPERT'
                : "all {$o['difficulty']}";
            $rules = <<<RULES
You are an assessment designer for a university exam system (FoxyExam). Write exam questions ONLY from the source material the user provides.

Rules
- Write exactly {$o['count']} questions in {$lang}.
- Allowed question kinds: {$kinds}. Spread the questions across these kinds.
- Difficulty: {$difficulty}. Use EASY | MEDIUM | HARD | EXPERT.
- Every question must be answerable from the source material alone. Never invent facts that are not in it.
- Choice questions have 4 options (2 to 6 allowed), plausible distractors, exactly one correct option for single_choice and two or more for multiple_choice. Do not use "all of the above" or "none of the above".
- fill_blank: put [1], [2]… in "content" where the candidate types; "blanks" lists the accepted answers of each blank, in order (several spellings allowed).
- short_answer: "reference" is the model answer, under 300 characters; separate alternative accepted answers with " | ".
- essay: "reference" holds the grading guide for the lecturer.
- "explanation" is one or two sentences that justify the answer, shown to candidates after the exam.
- "topic" is a short tag (max 40 characters) naming the chapter or concept.
- Use plain text. Use LaTeX between $ $ only for formulas. No Markdown headings.
RULES;
        }

        $meta = ($o['with_meta'] ?? false)
            ? "  \"set\": {\"name\": \"suggested name of the question set\", \"code\": \"SHORT-CODE (A-Z, 0-9, -; max 20)\", \"subject\": \"subject / course name\"},\n"
            : '';
        $metaRule = $meta ? "\n\"set\" describes the whole paper: a name a lecturer would recognise ({$lang}), a short code and the subject." : '';

        return <<<PROMPT
{$rules}
{$extra}

Output: a single JSON object, no prose, no code fences, matching exactly:
{
{$meta}  "questions": [
    {
      "kind": "single_choice | multiple_choice | true_false | fill_blank | short_answer | essay",
      "content": "question text",
      "options": [{"text": "…", "correct": true}],
      "is_true": true,
      "blanks": [["accepted answer", "other spelling"]],
      "reference": "…",
      "difficulty": "EASY | MEDIUM | HARD | EXPERT",
      "explanation": "…",
      "topic": "…"
    }
  ]
}
Only include the fields that apply to the kind ("options" for choice kinds, "is_true" for true_false, "blanks" for fill_blank, "reference" for short_answer and essay).{$metaRule}
PROMPT;
    }

    /**
     * Resolves the key, charges the system AI's credit before the call and gives it back when the call or its result
     * fails, so a credit is only spent on a batch that produced usable questions.
     *
     * @param  array{count:int,kinds:array<int,string>,difficulty:string,language:string,points:float,instructions:?string}  $o
     * @param  array{mime:string,data:string}|null  $file  raw bytes, Gemini only
     * @return array{questions: list<array<string,mixed>>, rejected: list<string>, set: ?array, model: string, source: string, charged: int}
     */
    public function generate(Organization $org, array $o, string $text, ?array $file = null, string $ref = 'ai'): array
    {
        $cfg = $this->resolve($org);
        if ($file && !self::PROVIDERS[$cfg['provider']]['files']) {
            throw new RuntimeException('DeepSeek chỉ nhận văn bản. Hãy dùng tệp Word / PDF có chữ, hoặc chuyển sang Gemini để đọc PDF scan và ảnh.');
        }

        $usage = $cfg['source'] === 'system' ? $this->credits->consume($org, 'ai', SystemAi::aiCost(), $ref, 'AI hệ thống (' . $cfg['model'] . ')') : null;
        try {
            $result = $this->call($cfg, $o, $text, $file);
            if (!$result['questions']) {
                throw new RuntimeException($result['rejected']
                    ? 'Không có câu nào dùng được. ' . $result['rejected'][0]
                    : 'AI không trả về câu hỏi nào. Thử lại với tài liệu dài hơn hoặc bớt yêu cầu.');
            }
        } catch (\Throwable $e) {
            if ($usage) {
                $this->credits->refund($usage, 'Hoàn credit: AI không tạo được câu hỏi');
            }
            throw $e;
        }

        return [...$result, 'source' => $cfg['source'], 'charged' => $usage ? -$usage->delta : 0];
    }

    /**
     * One provider call with an explicit config (no credits): connection tests and generate().
     *
     * @param  array{provider:string,model:string,key:string}  $cfg
     */
    public function call(array $cfg, array $o, string $text, ?array $file = null): array
    {
        $model = $cfg['model'] ?: self::PROVIDERS[$cfg['provider']]['model'];
        $system = self::systemPrompt($o);
        $label = ($o['mode'] ?? 'generate') === 'extract' ? 'Exam paper' : 'Source material';
        $user = "{$label}:\n\"\"\"\n" . mb_substr($text, 0, self::MAX_SOURCE_CHARS) . "\n\"\"\"";

        $raw = $cfg['provider'] === 'deepseek'
            ? $this->deepseek($cfg['key'], $model, $system, $user)
            : $this->gemini($cfg['key'], $model, $system, $user, $file);

        return [...self::normalize($raw, (float) $o['points']), 'model' => $model];
    }

    /** The organization's own key only (Cài đặt tổ chức → Kiểm tra kết nối): never falls back to the system AI. */
    public function ownConfig(Organization $org): array
    {
        $own = self::settingsFor($org);
        $key = self::decryptKey($org->settings['ai']['api_key'] ?? null);
        if (!$own['enabled'] || !$key) {
            throw new RuntimeException('Trường chưa bật Trợ lý AI hoặc chưa nhập khoá API (Cài đặt tổ chức → Trợ lý AI).');
        }

        return ['provider' => $own['provider'], 'model' => $own['model'], 'key' => $key];
    }

    private function deepseek(string $key, string $model, string $system, string $user): string
    {
        $res = Http::withToken($key)->timeout(150)->acceptJson()->post('https://api.deepseek.com/chat/completions', [
            'model' => $model,
            'messages' => [['role' => 'system', 'content' => $system], ['role' => 'user', 'content' => $user]],
            'response_format' => ['type' => 'json_object'],
            'temperature' => 0.4,
            'max_tokens' => 8000,
        ]);
        if (!$res->successful()) {
            throw new RuntimeException('DeepSeek từ chối yêu cầu: ' . self::apiError($res->json(), $res->status()));
        }

        return (string) $res->json('choices.0.message.content', '');
    }

    private function gemini(string $key, string $model, string $system, string $user, ?array $file): string
    {
        $parts = [['text' => $user]];
        if ($file) {
            $parts[] = ['inline_data' => ['mime_type' => $file['mime'], 'data' => base64_encode($file['data'])]];
        }
        $res = Http::withHeaders(['x-goog-api-key' => $key])->timeout(150)->acceptJson()
            ->post('https://generativelanguage.googleapis.com/v1beta/models/' . rawurlencode($model) . ':generateContent', [
                'systemInstruction' => ['parts' => [['text' => $system]]],
                'contents' => [['role' => 'user', 'parts' => $parts]],
                'generationConfig' => ['responseMimeType' => 'application/json', 'temperature' => 0.4, 'maxOutputTokens' => 16000],
            ]);
        if (!$res->successful()) {
            throw new RuntimeException('Gemini từ chối yêu cầu: ' . self::apiError($res->json(), $res->status()));
        }

        return collect($res->json('candidates.0.content.parts', []))->pluck('text')->implode('');
    }

    private static function apiError(mixed $json, int $status): string
    {
        $msg = is_array($json) ? ($json['error']['message'] ?? null) : null;

        return match (true) {
            $status === 401 || $status === 403 => 'khoá API không hợp lệ hoặc chưa được cấp quyền.',
            $status === 429 => 'đã hết hạn mức hoặc gọi quá nhanh, thử lại sau ít phút.',
            default => $msg ? mb_substr($msg, 0, 200) : "lỗi HTTP {$status}.",
        };
    }

    /**
     * Converts the model's JSON (or JSON pasted by the lecturer from any chatbot) into question payloads.
     * Anything that would not pass ClassicalQuestionWriter is dropped with a reason instead of failing the whole batch.
     *
     * @return array{questions: list<array<string,mixed>>, rejected: list<string>, set: ?array{name:string,code:string,subject:string}}
     */
    public static function normalize(string $raw, float $points = 1.0): array
    {
        $raw = trim($raw);
        $raw = preg_replace('/^```(?:json)?\s*|\s*```$/i', '', $raw) ?? $raw;
        $data = json_decode($raw, true);
        if (!is_array($data)) {
            // some models wrap the object in prose: take the outermost {...}
            $start = strpos($raw, '{');
            $end = strrpos($raw, '}');
            $data = $start !== false && $end > $start ? json_decode(substr($raw, $start, $end - $start + 1), true) : null;
        }
        $list = is_array($data) ? ($data['questions'] ?? (array_is_list($data) ? $data : null)) : null;
        if (!is_array($list)) {
            throw new RuntimeException('Kết quả trả về không phải JSON đúng định dạng { "questions": [...] }.');
        }

        $out = [];
        $rejected = [];
        $str = fn ($v, int $max = 5000) => mb_substr(trim(strip_tags((string) $v)), 0, $max);
        $diff = fn ($v) => in_array(strtoupper((string) $v), ['EASY', 'MEDIUM', 'HARD', 'EXPERT'], true) ? strtoupper((string) $v) : 'MEDIUM';

        foreach (array_slice($list, 0, 100) as $i => $q) {
            $n = $i + 1;
            if (!is_array($q)) {
                $rejected[] = "Câu {$n}: không phải một đối tượng JSON.";
                continue;
            }
            $kind = strtolower((string) ($q['kind'] ?? $q['type'] ?? ''));
            $content = $str($q['content'] ?? $q['question'] ?? '');
            if ($content === '') {
                $rejected[] = "Câu {$n}: thiếu nội dung.";
                continue;
            }
            $base = [
                'content' => $content,
                'explanation' => $str($q['explanation'] ?? '', 2000) ?: null,
                'points' => $points,
                'difficulty' => $diff($q['difficulty'] ?? 'MEDIUM'),
                'skill' => $str($q['topic'] ?? $q['skill'] ?? '', 40) ?: null,
            ];

            switch ($kind) {
                case 'single_choice':
                case 'multiple_choice':
                    $opts = collect($q['options'] ?? $q['answers'] ?? [])->filter(fn ($o) => is_array($o))
                        ->map(fn ($o) => ['content' => $str($o['text'] ?? $o['content'] ?? '', 1000), 'is_correct' => (bool) ($o['correct'] ?? $o['is_correct'] ?? false)])
                        ->filter(fn ($o) => $o['content'] !== '')->take(8)->values();
                    $correct = $opts->where('is_correct', true)->count();
                    if ($opts->count() < 2 || $correct < 1) {
                        $rejected[] = "Câu {$n}: trắc nghiệm cần ít nhất 2 phương án và 1 đáp án đúng.";
                        continue 2;
                    }
                    $out[] = [...$base, 'type' => $correct > 1 ? 'MULTIPLE_CHOICE' : 'SINGLE_CHOICE', 'answers' => $opts->all()];
                    break;
                case 'true_false':
                    if (!array_key_exists('is_true', $q)) {
                        $rejected[] = "Câu {$n}: câu Đúng/Sai thiếu đáp án.";
                        continue 2;
                    }
                    $out[] = [...$base, 'type' => 'TRUE_FALSE', 'is_true' => filter_var($q['is_true'], FILTER_VALIDATE_BOOLEAN)];
                    break;
                case 'fill_blank':
                    preg_match_all('/\[(\d+)\]/', $content, $m);
                    $used = count(array_unique($m[1]));
                    $blanks = collect($q['blanks'] ?? [])->map(fn ($b) => ['answers' => collect(is_array($b) ? $b : explode('|', (string) $b))->map(fn ($x) => $str($x, 200))->filter()->values()->all()])->values()->all();
                    if ($used < 1 || count($blanks) < $used) {
                        $rejected[] = "Câu {$n}: điền khuyết cần ô [1], [2]… và đáp án cho từng ô.";
                        continue 2;
                    }
                    $out[] = [...$base, 'type' => 'MULTIPLE_FILL_IN_BLANK', 'settings' => ['blanks' => $blanks]];
                    break;
                case 'short_answer':
                    $out[] = [...$base, 'type' => 'SHORT_ANSWER', 'settings' => ['reference' => $str($q['reference'] ?? '', 300)]];
                    break;
                case 'essay':
                    $guide = $str($q['reference'] ?? '', 2000);
                    $out[] = [...$base, 'type' => 'ESSAY', 'explanation' => $base['explanation'] ?? ($guide ?: null), 'settings' => ['mode' => 'write', 'min_words' => 0, 'max_words' => 0]];
                    break;
                default:
                    $rejected[] = "Câu {$n}: dạng câu \"{$kind}\" không được hỗ trợ.";
            }
        }

        $set = is_array($data['set'] ?? null) ? [
            'name' => $str($data['set']['name'] ?? '', 255),
            'code' => mb_substr(trim(preg_replace('/[^A-Z0-9_\-]+/', '-', strtoupper(\Illuminate\Support\Str::ascii($str($data['set']['code'] ?? '', 60)))) ?? '', '-'), 0, 50),
            'subject' => $str($data['set']['subject'] ?? '', 120),
        ] : null;

        return ['questions' => $out, 'rejected' => $rejected, 'set' => $set];
    }
}

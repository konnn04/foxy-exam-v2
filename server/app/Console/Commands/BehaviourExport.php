<?php

namespace App\Console\Commands;

use App\Models\AttemptBehaviourSample;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\Storage;

/**
 * Writes the behaviour samples as CSV for model training. Students and attempts are pseudonymised with a keyed hash
 * (same person = same code inside this installation, no way back to the name without the app key); no name, email,
 * code or content is exported.
 */
class BehaviourExport extends Command
{
    protected $signature = 'behaviour:export {--exam=* : only these exams} {--since= : attempts started on or after this date} {--labelled : only minutes the proctors reviewed}';

    protected $description = 'Export the behaviour samples (pseudonymised CSV) for anomaly model training';

    private const COLUMNS = ['keys', 'injected_keys', 'pastes', 'clicks', 'ikd_ms', 'ikd_sd', 'attention', 'faces_max', 'no_face_s', 'away_s', 'blur_n', 'blur_s', 'cpu_max', 'ram_max', 'violations', 'violations_high'];

    public static function pseudonym(string $kind, int $id): string
    {
        return substr(hash_hmac('sha256', "{$kind}:{$id}", (string) config('app.key')), 0, 16);
    }

    public function handle(): int
    {
        $q = AttemptBehaviourSample::query()
            ->join('exam_attempts', 'exam_attempts.id', '=', 'attempt_behaviour_samples.exam_attempt_id')
            ->select('attempt_behaviour_samples.*', 'exam_attempts.user_id', 'exam_attempts.status as attempt_status', 'exam_attempts.is_flagged', 'exam_attempts.risk_score')
            ->orderBy('attempt_behaviour_samples.exam_attempt_id')->orderBy('minute');
        if ($exams = array_filter(array_map('intval', (array) $this->option('exam')))) {
            $q->whereIn('attempt_behaviour_samples.exam_id', $exams);
        }
        if ($since = $this->option('since')) {
            $q->where('exam_attempts.started_at', '>=', $since);
        }
        if ($this->option('labelled')) {
            $q->whereNotNull('label');
        }

        $path = 'exports/behaviour-' . now()->format('Ymd-His') . '.csv';
        $tmp = fopen('php://temp', 'w+');
        fputcsv($tmp, ['subject', 'attempt', 'exam_id', 'minute', ...self::COLUMNS, 'violation_types', 'label', 'attempt_status', 'attempt_flagged', 'attempt_risk']);
        $n = 0;
        foreach ($q->lazy(1000) as $r) {
            fputcsv($tmp, [
                self::pseudonym('user', (int) $r->user_id),
                self::pseudonym('attempt', (int) $r->exam_attempt_id),
                $r->exam_id,
                $r->minute,
                ...array_map(fn ($c) => $r->{$c}, self::COLUMNS),
                $r->violation_types ? json_encode($r->violation_types) : '',
                $r->label,
                $r->attempt_status,
                (int) $r->is_flagged,
                (int) $r->risk_score,
            ]);
            $n++;
        }
        rewind($tmp);
        Storage::disk('local')->put($path, stream_get_contents($tmp));
        fclose($tmp);
        $this->info("Đã xuất {$n} dòng: " . Storage::disk('local')->path($path));

        return self::SUCCESS;
    }
}

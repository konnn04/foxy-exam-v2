<?php

namespace App\Console\Commands;

use App\Models\ExamAttempt;
use App\Services\BehaviourSamples;
use Illuminate\Console\Command;
use Throwable;

/**
 * Hourly (routes/console.php). Rebuilds the per-minute behaviour samples of the attempts that ended recently: events
 * that arrive late and the proctors' later decisions on violations end up in the data set too.
 */
class BehaviourCollect extends Command
{
    protected $signature = 'behaviour:collect {--attempt= : one attempt} {--hours=48 : attempts that ended or changed within this many hours}';

    protected $description = 'Build the per-minute behaviour samples of finished attempts (anomaly analysis data set)';

    public function handle(): int
    {
        $q = ExamAttempt::query()->where('status', '!=', 'IN_PROGRESS')->whereNotNull('started_at');
        if ($id = $this->option('attempt')) {
            $q->whereKey((int) $id);
        } else {
            $since = now()->subHours(max(1, (int) $this->option('hours')));
            // a proctor's decision on a violation changes the labels of an attempt that ended long ago
            $q->where(fn ($w) => $w->where('updated_at', '>=', $since)->orWhereHas('violations', fn ($v) => $v->where('updated_at', '>=', $since)));
        }
        $attempts = $rows = $failed = 0;
        $q->chunkById(100, function ($list) use (&$attempts, &$rows, &$failed) {
            foreach ($list as $a) {
                try {
                    $rows += BehaviourSamples::build($a);
                    $attempts++;
                } catch (Throwable $e) {
                    $failed++;
                    report($e);
                }
            }
        });
        $this->info("Lượt thi: {$attempts}, số dòng: {$rows}" . ($failed ? ", lỗi: {$failed}" : ''));

        return self::SUCCESS;
    }
}

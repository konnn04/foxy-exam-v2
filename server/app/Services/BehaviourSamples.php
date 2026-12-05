<?php

namespace App\Services;

use App\Models\AttemptBehaviourSample;
use App\Models\EditOpLog;
use App\Models\ExamAttempt;
use App\Models\Violation;
use Illuminate\Support\Facades\DB;

/**
 * Turns what an attempt left behind (keystroke batches with their behaviour figures, violations and the proctors'
 * decisions) into one row per minute. Rebuilding is safe: the rows of the attempt are replaced.
 */
class BehaviourSamples
{
    private const MAX_MINUTES = 600;

    public static function build(ExamAttempt $attempt): int
    {
        if (!$attempt->started_at) {
            return 0;
        }
        $start = $attempt->started_at->getTimestamp();
        $end = ($attempt->submitted_at ?? $attempt->updated_at ?? now())->getTimestamp();
        $span = min(self::MAX_MINUTES, max(1, (int) ceil(($end - $start) / 60)));
        $minuteOf = fn ($t) => $t ? max(0, min($span - 1, intdiv($t->getTimestamp() - $start, 60))) : null;

        $rows = [];
        $row = function (int $m) use (&$rows) {
            return $rows[$m] ??= [
                'keys' => 0, 'injected_keys' => 0, 'pastes' => 0, 'clicks' => 0,
                'ikd' => [], 'att' => [], 'faces_max' => null, 'no_face_s' => null, 'away_s' => null,
                'blur_n' => 0, 'blur_s' => 0, 'cpu_max' => null, 'ram_max' => null,
                'violations' => 0, 'violations_high' => 0, 'types' => [], 'reviews' => [],
            ];
        };

        EditOpLog::where('exam_attempt_id', $attempt->id)
            ->orderBy('id')
            ->select(['created_at', 'keystroke_count', 'paste_event_count', 'synthetic_flags'])
            ->chunk(500, function ($logs) use ($row, &$rows, $minuteOf) {
                foreach ($logs as $l) {
                    $m = $minuteOf($l->created_at);
                    if ($m === null) {
                        continue;
                    }
                    $row($m);
                    $r = &$rows[$m];
                    $f = is_array($l->synthetic_flags) ? $l->synthetic_flags : [];
                    $r['keys'] += (int) $l->keystroke_count;
                    $r['pastes'] += (int) $l->paste_event_count;
                    $r['injected_keys'] += !empty($f['bulk_insert']) ? (int) ($f['chars_count'] ?? 0) : 0;
                    $r['clicks'] += (int) ($f['mouse_count'] ?? 0);
                    if (isset($f['ikd_ms'])) {
                        $r['ikd'][] = [(int) $f['ikd_ms'], (int) ($f['ikd_sd'] ?? 0)];
                    }
                    if (isset($f['att'])) {
                        $r['att'][] = (int) $f['att'];
                    }
                    foreach (['faces_max', 'cpu_max' => 'cpu', 'ram_max' => 'ram'] as $to => $from) {
                        $to = is_int($to) ? $from : $to;
                        if (isset($f[$from]) && is_numeric($f[$from])) {
                            $r[$to] = max((int) $r[$to], (int) $f[$from]);
                        }
                    }
                    foreach (['no_face_s', 'away_s', 'blur_s'] as $k) {
                        if (isset($f[$k]) && is_numeric($f[$k])) {
                            $r[$k] = min(60, (int) $r[$k] + (int) $f[$k]);
                        }
                    }
                    $r['blur_n'] += (int) ($f['blur_n'] ?? 0);
                    unset($r);
                }
            });

        Violation::where('exam_attempt_id', $attempt->id)
            ->get(['violation_type', 'severity', 'timestamp', 'is_reviewed', 'is_false_positive'])
            ->each(function ($v) use ($row, &$rows, $minuteOf) {
                $m = $minuteOf($v->timestamp);
                if ($m === null) {
                    return;
                }
                $row($m);
                $rows[$m]['violations']++;
                $rows[$m]['violations_high'] += in_array($v->severity, ['HIGH', 'CRITICAL'], true) ? 1 : 0;
                $rows[$m]['types'][$v->violation_type] = ($rows[$m]['types'][$v->violation_type] ?? 0) + 1;
                $rows[$m]['reviews'][] = !$v->is_reviewed ? null : ($v->is_false_positive ? 'false_positive' : 'confirmed');
            });

        $now = now();
        $insert = [];
        for ($m = 0; $m < $span; $m++) {
            $r = $rows[$m] ?? $row($m);
            $ikd = $r['ikd'];
            $insert[] = [
                'exam_attempt_id' => $attempt->id,
                'exam_id' => $attempt->exam_id,
                'minute' => $m,
                'keys' => $r['keys'],
                'injected_keys' => $r['injected_keys'],
                'pastes' => $r['pastes'],
                'clicks' => $r['clicks'],
                'ikd_ms' => $ikd ? min(65535, (int) round(array_sum(array_column($ikd, 0)) / count($ikd))) : null,
                'ikd_sd' => $ikd ? min(65535, (int) round(array_sum(array_column($ikd, 1)) / count($ikd))) : null,
                'attention' => $r['att'] ? (int) round(array_sum($r['att']) / count($r['att'])) : null,
                'faces_max' => $r['faces_max'],
                'no_face_s' => $r['no_face_s'],
                'away_s' => $r['away_s'],
                'blur_n' => min(65535, $r['blur_n']),
                'blur_s' => $r['blur_s'] ?? 0,
                'cpu_max' => $r['cpu_max'],
                'ram_max' => $r['ram_max'],
                'violations' => $r['violations'],
                'violations_high' => $r['violations_high'],
                'violation_types' => $r['types'] ? json_encode($r['types']) : null,
                'label' => self::label($r['reviews']),
                'created_at' => $now,
            ];
        }

        DB::transaction(function () use ($attempt, $insert) {
            AttemptBehaviourSample::where('exam_attempt_id', $attempt->id)->delete();
            foreach (array_chunk($insert, 200) as $chunk) {
                AttemptBehaviourSample::insert($chunk);
            }
        });

        return count($insert);
    }

    /** Any confirmed violation makes the minute "confirmed"; only false alarms make it "false_positive"; anything unreviewed leaves it open. */
    private static function label(array $reviews): ?string
    {
        if ($reviews === []) {
            return null;
        }
        if (in_array('confirmed', $reviews, true)) {
            return 'confirmed';
        }

        return in_array(null, $reviews, true) ? null : 'false_positive';
    }
}

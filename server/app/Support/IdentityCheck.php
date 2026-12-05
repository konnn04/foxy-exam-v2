<?php

namespace App\Support;

use App\Models\Exam;
use App\Models\User;
use App\Services\AiService;
use Illuminate\Support\Facades\Cache;

/**
 * Is the person in front of the camera the student who enrolled? Asked from the lobby's presence step: the live face is
 * compared with every enrolled angle (the closest counts), like the agent does during the exam. A match is remembered
 * for a while per (exam, student) and the precheck of an exam that checks identity requires it.
 */
final class IdentityCheck
{
    private const TTL_MINUTES = 30;

    private static function key(Exam $exam, User $user): string
    {
        return "identity-check:{$exam->id}:{$user->id}";
    }

    /** The face service is set up: without it nothing can be compared (the exam then cannot require it either). */
    public static function available(): bool
    {
        return trim((string) config('services.ai_face.url')) !== '';
    }

    private static function lockKey(int $attemptId): string
    {
        return "identity-lock:{$attemptId}";
    }

    /** The agent saw another face: answers are refused (423) until the candidate's face matches again. */
    public static function lock(\App\Models\ExamAttempt $attempt): void
    {
        Cache::put(self::lockKey($attempt->id), now()->toIso8601String(), now()->addHours(6));
    }

    public static function locked(\App\Models\ExamAttempt $attempt): bool
    {
        return Cache::has(self::lockKey($attempt->id));
    }

    public static function unlock(int $attemptId): void
    {
        Cache::forget(self::lockKey($attemptId));
    }

    /** The agent saw another face during the exam: a re-entry must match again. */
    public static function forget(?Exam $exam, ?User $user): void
    {
        if ($exam && $user) {
            Cache::forget(self::key($exam, $user));
        }
    }

    public static function passed(Exam $exam, User $user): bool
    {
        return (bool) (Cache::get(self::key($exam, $user))['match'] ?? false);
    }

    /** @return array{match: bool, problem: ?string, similarity: ?float, threshold: float, skipped?: bool} */
    public static function verify(Exam $exam, User $user, string $frame): array
    {
        $threshold = (float) (AiTuning::agent()['face_match_threshold'] ?? 0.35);
        if (!self::available()) {
            return ['match' => true, 'problem' => null, 'similarity' => null, 'threshold' => $threshold, 'skipped' => true];
        }
        if (!FaceReference::has($user)) {
            return self::result($exam, $user, false, 'not_enrolled', null, $threshold);
        }

        $live = AiService::embed($frame);
        if ($live === null) {
            return self::result($exam, $user, false, 'service', null, $threshold);
        }
        $count = (int) ($live['count'] ?? 0);
        if ($count === 0 || empty($live['embedding'])) {
            return self::result($exam, $user, false, 'no_face', null, $threshold);
        }
        if ($count > 1) {
            return self::result($exam, $user, false, 'many_faces', null, $threshold);
        }

        $refs = FaceReference::embeddings($user);
        if ($refs !== []) {
            $best = max(array_map(fn ($r) => self::cosine($r, $live['embedding']), $refs));
        } else {
            // a single photo uploaded by staff: no stored embeddings, let the service compare the two pictures
            $v = AiService::verify((string) FaceReference::bytes($user), $frame);
            if ($v === null || !isset($v['similarity'])) {
                return self::result($exam, $user, false, 'service', null, $threshold);
            }
            $best = (float) $v['similarity'];
        }

        $match = $best >= $threshold;
        if ($match) {
            \App\Models\ExamAttempt::where('exam_id', $exam->id)->where('user_id', $user->id)->where('status', 'IN_PROGRESS')
                ->pluck('id')->each(fn ($id) => self::unlock((int) $id));
        }

        return self::result($exam, $user, $match, $match ? null : 'mismatch', round($best, 4), $threshold);
    }

    private static function result(Exam $exam, User $user, bool $match, ?string $problem, ?float $similarity, float $threshold): array
    {
        $r = ['match' => $match, 'problem' => $problem, 'similarity' => $similarity, 'threshold' => $threshold];
        // the latest try counts: someone else sitting down after a match loses it
        Cache::put(self::key($exam, $user), $r + ['at' => now()->toIso8601String()], now()->addMinutes(self::TTL_MINUTES));

        return $r;
    }

    /** @param list<float> $a @param list<float> $b */
    private static function cosine(array $a, array $b): float
    {
        if (count($a) !== count($b) || $a === []) {
            return 0.0;
        }
        $dot = $na = $nb = 0.0;
        foreach ($a as $i => $x) {
            $y = (float) $b[$i];
            $dot += $x * $y;
            $na += $x * $x;
            $nb += $y * $y;
        }

        return $na > 0 && $nb > 0 ? $dot / (sqrt($na) * sqrt($nb)) : 0.0;
    }
}

<?php

namespace App\Support;

use App\Services\AiService;
use Illuminate\Support\Facades\Cache;

/**
 * Is the phone camera placed right: landscape, lit, the candidate on one side of the picture and the laptop screen on
 * the other? The phone checks its own picture every few seconds while it waits in the lobby; the computer's lobby reads
 * the latest result (and can check a frame of its own). The last result is kept for a short while per (exam, student).
 */
final class PhoneLayout
{
    private const TTL_SECONDS = 120;

    /** Centres closer than this share of the picture width count as "on the same side". */
    private const MIN_SPLIT = 0.12;

    private static function key(int $examId, int $userId): string
    {
        return "phone-layout:{$examId}:{$userId}";
    }

    public static function remember(int $examId, int $userId, array $result): array
    {
        $result['checked_at'] = now()->toIso8601String();
        Cache::put(self::key($examId, $userId), $result, self::TTL_SECONDS);

        return $result;
    }

    public static function latest(int $examId, int $userId): ?array
    {
        $r = Cache::get(self::key($examId, $userId));

        return is_array($r) ? $r : null;
    }

    /** @return array{ok: bool, problem: ?string, message: string, objects?: list<string>, boxes?: list<array>, skipped?: bool} */
    public static function check(string $bytes): array
    {
        $w = $h = 0;
        $img = function_exists('imagecreatefromstring') ? @imagecreatefromstring($bytes) : false;
        if ($img !== false) {
            $w = imagesx($img);
            $h = imagesy($img);
            if ($h > $w) {
                imagedestroy($img);

                return self::bad('portrait', __('api.mobile.portrait'));
            }
            [$mean, $std] = self::light($img, $w, $h);
            imagedestroy($img);
            if ($mean < 16 || $std < 7) {
                return self::bad('camera_covered_or_dark', $mean < 16 ? __('api.mobile.dark') : __('api.mobile.flat'));
            }
        }

        if (AiService::endpoints() === [] || !AiService::serviceOnline('objects')) {
            return ['ok' => true, 'problem' => null, 'skipped' => true, 'message' => __('api.mobile.ok_local')];
        }
        $result = AiService::detectObjects($bytes, 0.30);
        if (!$result) {
            return ['ok' => true, 'problem' => null, 'skipped' => true, 'message' => __('api.mobile.ok_skip_ai')];
        }
        $objects = collect($result['objects'] ?? []);
        $person = $objects->where('label', 'person')->sortByDesc('score')->first();
        $laptop = $objects->filter(fn ($o) => in_array($o['label'] ?? '', ['laptop', 'tv', 'monitor'], true))->sortByDesc('score')->first();
        $problem = !$person && !$laptop ? 'no_person_no_laptop' : (!$person ? 'no_person' : (!$laptop ? 'no_laptop' : null));
        if ($problem === null && $w > 0 && self::sameSide($person, $laptop, $w)) {
            $problem = 'same_side';
        }

        return [
            'ok' => $problem === null,
            'problem' => $problem,
            'objects' => $objects->pluck('label')->values()->all(),
            // where the candidate and the laptop were found, 0..1 of the picture, for the phone to draw
            'boxes' => array_values(array_filter([
                self::box('person', $person, $w, $h),
                self::box('laptop', $laptop, $w, $h),
            ])),
            'message' => match ($problem) {
                'no_person_no_laptop' => __('api.mobile.no_person_no_laptop'),
                'no_person' => __('api.mobile.no_person'),
                'no_laptop' => __('api.mobile.no_laptop'),
                'same_side' => __('api.mobile.same_side'),
                default => __('api.mobile.ok'),
            },
        ];
    }

    private static function bad(string $problem, string $message): array
    {
        return ['ok' => false, 'problem' => $problem, 'message' => $message];
    }

    /** Mean and spread of the luminance on an 8x6 grid: a covered lens is dark, a lens on the desk is flat. */
    private static function light(\GdImage $img, int $w, int $h): array
    {
        $sum = $sq = 0.0;
        $n = 0;
        for ($y = 0; $y < 6; $y++) {
            for ($x = 0; $x < 8; $x++) {
                $rgb = imagecolorat($img, (int) (($x + 0.5) * $w / 8), (int) (($y + 0.5) * $h / 6));
                $lum = 0.299 * (($rgb >> 16) & 0xFF) + 0.587 * (($rgb >> 8) & 0xFF) + 0.114 * ($rgb & 0xFF);
                $sum += $lum;
                $sq += $lum * $lum;
                $n++;
            }
        }
        $mean = $sum / max(1, $n);

        return [$mean, sqrt(max(0.0, $sq / max(1, $n) - $mean * $mean))];
    }

    private static function centreX(?array $o): ?float
    {
        $b = $o['bbox'] ?? null;

        return is_array($b) && count($b) === 4 ? ($b[0] + $b[2]) / 2 : null;
    }

    private static function sameSide(?array $person, ?array $laptop, int $w): bool
    {
        $p = self::centreX($person);
        $l = self::centreX($laptop);

        return $p !== null && $l !== null && abs($p - $l) < self::MIN_SPLIT * $w;
    }

    private static function box(string $label, ?array $o, int $w, int $h): ?array
    {
        $b = $o['bbox'] ?? null;
        if (!is_array($b) || count($b) !== 4 || $w <= 0 || $h <= 0) {
            return null;
        }

        return ['label' => $label, 'x' => round($b[0] / $w, 3), 'y' => round($b[1] / $h, 3), 'w' => round(($b[2] - $b[0]) / $w, 3), 'h' => round(($b[3] - $b[1]) / $h, 3)];
    }
}

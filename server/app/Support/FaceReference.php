<?php

namespace App\Support;

use App\Models\User;
use App\Services\AiService;
use Illuminate\Support\Facades\Storage;

/**
 * The enrolled face of a student, stored privately and checked by the face service before it is accepted.
 * faces/{id}.jpg is the reference every reader uses; a phone enrolment also keeps the whole multi-angle set in
 * faces/{id}/{n}.jpg with faces/{id}/set.json (poses, which image became the reference, per-image embeddings).
 */
final class FaceReference
{
    public const MIN_SCORE = 0.7;
    public const SET_MIN = 5;
    public const SET_MAX = 12;
    public const POSES = ['front', 'left', 'right', 'up', 'down', 'tilt'];

    public static function disk()
    {
        return Storage::disk('local');
    }

    public static function path(User $user): string
    {
        return "faces/{$user->id}.jpg";
    }

    public static function setDir(User $user): string
    {
        return "faces/{$user->id}";
    }

    public static function has(User $user): bool
    {
        return $user->face_enrolled_at !== null && self::disk()->exists(self::path($user));
    }

    public static function bytes(User $user): ?string
    {
        return self::has($user) ? (string) self::disk()->get(self::path($user)) : null;
    }

    /** @return array{images?:list<array{n:int,pose:string,yaw:?float,pitch:?float,score:?float}>,best?:int,embeddings?:list<list<float>>,created_at?:string} */
    public static function set(User $user): array
    {
        $path = self::setDir($user) . '/set.json';
        $data = self::disk()->exists($path) ? json_decode((string) self::disk()->get($path), true) : null;

        return is_array($data) ? $data : [];
    }

    /** @return list<array{n:int,pose:string,best:bool}> */
    public static function images(User $user): array
    {
        $set = self::set($user);

        return array_map(fn ($i) => ['n' => (int) $i['n'], 'pose' => (string) $i['pose'], 'best' => (int) $i['n'] === (int) ($set['best'] ?? 0)], $set['images'] ?? []);
    }

    public static function imageBytes(User $user, int $n): ?string
    {
        $path = self::setDir($user) . "/{$n}.jpg";

        return $n >= 1 && $n <= self::SET_MAX && self::disk()->exists($path) ? (string) self::disk()->get($path) : null;
    }

    /** @return list<list<float>> */
    public static function embeddings(User $user): array
    {
        return array_values(array_filter(self::set($user)['embeddings'] ?? [], fn ($e) => is_array($e) && $e !== []));
    }

    private static function validationRequired(): bool
    {
        return AiService::endpoints() !== [] || !app()->environment('testing');
    }

    /**
     * A single photo (staff upload): stored when the face service sees exactly one face in it. Replaces any phone set.
     * @return array{ok:bool,message:string}
     */
    public static function enroll(User $user, string $jpeg): array
    {
        if (self::validationRequired()) {
            $faces = AiService::faces($jpeg);
            if ($faces === null) {
                return ['ok' => false, 'message' => __('api.face.service_down')];
            }
            if (($faces['count'] ?? 0) !== 1) {
                return ['ok' => false, 'message' => ($faces['count'] ?? 0) === 0 ? __('api.face.no_face') : __('api.face.many_faces')];
            }
            if (($faces['faces'][0]['score'] ?? 1) < self::MIN_SCORE) {
                return ['ok' => false, 'message' => __('api.face.unclear')];
            }
        }
        self::disk()->deleteDirectory(self::setDir($user));
        self::disk()->put(self::path($user), $jpeg);
        $user->forceFill(['face_photo' => self::path($user), 'face_enrolled_at' => now()])->save();

        return ['ok' => true, 'message' => __('api.face.saved')];
    }

    /**
     * The multi-angle set from the phone. Each image goes through the face service (exactly one face, score >= MIN_SCORE);
     * unusable ones are dropped, at least SET_MIN must remain and one of them must be frontal.
     * The most frontal good image becomes faces/{id}.jpg.
     *
     * @param list<array{jpeg:string,pose:string,yaw:?float,pitch:?float}> $frames
     * @return array{ok:bool,message:string,status?:int,rejected?:list<int>,best?:int}
     */
    public static function enrollSet(User $user, array $frames): array
    {
        $check = self::validationRequired();
        $good = [];
        $rejected = [];
        foreach (array_values($frames) as $i => $f) {
            $score = null;
            $embedding = null;
            if ($check) {
                $r = AiService::embed($f['jpeg']);
                if ($r === null) {
                    return ['ok' => false, 'status' => 503, 'message' => __('api.face.service_down')];
                }
                $score = isset($r['score']) ? (float) $r['score'] : null;
                if ((int) ($r['count'] ?? 0) !== 1 || $score === null || $score < self::MIN_SCORE) {
                    $rejected[] = $i + 1;
                    continue;
                }
                $embedding = self::normalize($r['embedding'] ?? null);
            }
            $good[] = $f + ['score' => $score, 'embedding' => $embedding];
        }

        if (count($good) < self::SET_MIN) {
            return ['ok' => false, 'status' => 422, 'rejected' => $rejected, 'message' => __('api.face.set_too_few', ['good' => count($good), 'min' => self::SET_MIN])];
        }
        $best = null;
        foreach ($good as $k => $f) {
            if ($f['pose'] !== 'front') {
                continue;
            }
            if ($best === null || [self::offAxis($f), -($f['score'] ?? 0)] < [self::offAxis($good[$best]), -($good[$best]['score'] ?? 0)]) {
                $best = $k;
            }
        }
        if ($best === null) {
            return ['ok' => false, 'status' => 422, 'rejected' => $rejected, 'message' => __('api.face.set_no_front')];
        }

        $disk = self::disk();
        $dir = self::setDir($user);
        $disk->deleteDirectory($dir);
        $meta = ['images' => [], 'best' => $best + 1, 'embeddings' => [], 'created_at' => now()->toIso8601String()];
        foreach ($good as $k => $f) {
            $n = $k + 1;
            $disk->put("{$dir}/{$n}.jpg", $f['jpeg']);
            $meta['images'][] = ['n' => $n, 'pose' => $f['pose'], 'yaw' => $f['yaw'], 'pitch' => $f['pitch'], 'score' => $f['score']];
            if ($f['embedding'] !== null) {
                $meta['embeddings'][] = $f['embedding'];
            }
        }
        $disk->put("{$dir}/set.json", json_encode($meta));
        $disk->put(self::path($user), $good[$best]['jpeg']);
        $user->forceFill(['face_photo' => self::path($user), 'face_enrolled_at' => now()])->save();

        return ['ok' => true, 'message' => __('api.face.saved_phone'), 'rejected' => $rejected, 'best' => $best + 1];
    }

    private static function offAxis(array $f): float
    {
        return abs((float) ($f['yaw'] ?? 0)) + abs((float) ($f['pitch'] ?? 0));
    }

    /** @return list<float>|null unit length, so a dot product is the cosine similarity */
    private static function normalize(mixed $v): ?array
    {
        if (!is_array($v) || $v === []) {
            return null;
        }
        $v = array_map('floatval', array_values($v));
        $norm = sqrt(array_sum(array_map(fn ($x) => $x * $x, $v)));

        return $norm > 0 ? array_map(fn ($x) => round($x / $norm, 6), $v) : null;
    }

    public static function delete(User $user): void
    {
        self::disk()->delete(self::path($user));
        self::disk()->deleteDirectory(self::setDir($user));
        $user->forceFill(['face_photo' => null, 'face_enrolled_at' => null, 'face_locked_at' => null])->save();
    }
}

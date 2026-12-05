<?php

namespace App\Support;

use App\Services\AiService;
use Illuminate\Validation\ValidationException;

/**
 * Rules between monitoring options: a sub-option never stays on when its main option is off, so the stored
 * config (and every client reading it) can rely on that.
 *
 *   ai_face_check  (camera + on-device MediaPipe)   -> ai_identity (face service), ai_objects (object service)
 *   extra_camera   (phone: off | optional | required) -> extra_camera_objects, extra_camera_spot_check
 *   ai_objects or extra_camera_objects -> ai_object_lock (the paper is locked while the agent sees a prohibited object; on unless turned off)
 *   violation_clips (client records ~10 s of camera + screen around a violation) -> needs the camera check or the screen share
 *   require_mic -> record_audio (the microphone is published and recorded next to the camera; on unless turned off)
 *   seal_after_exam (encrypt the attempt's recordings / evidence once it ends) -> independent; needs RECORD_SEAL_KEY on the record service
 */
final class MonitoringConfig
{
    public const REQUEST_RULES = [
        'ai_identity' => ['nullable', 'boolean'],
        'ai_objects' => ['nullable', 'boolean'],
        'extra_camera_objects' => ['nullable', 'boolean'],
        'extra_camera_spot_check' => ['nullable', 'boolean'],
        'ai_object_lock' => ['nullable', 'boolean'],
        'violation_clips' => ['nullable', 'boolean'],
        'seal_after_exam' => ['nullable', 'boolean'],
        'prohibited_labels' => ['nullable', 'array', 'max:20'],
        'prohibited_labels.*' => ['string', 'in:cell phone,laptop,book,remote,tv,keyboard,mouse,backpack,handbag,scissors'],
        'banned_apps' => ['nullable', 'array', 'max:50'],
        'banned_apps.*' => ['string', 'max:60', 'regex:/^[A-Za-z0-9._*-]+$/'],
        'lock_device' => ['nullable', 'boolean'],
        'banned_apps_off' => ['nullable', 'boolean'],
        'offline_minutes' => ['nullable', 'integer', 'min:0', 'max:60'],
        'block_vm' => ['nullable', 'boolean'],
        'block_virtual_camera' => ['nullable', 'boolean'],
        'allow_multi_monitor' => ['nullable', 'boolean'],
        'always_on_top' => ['nullable', 'boolean'],
        'record_audio' => ['nullable', 'boolean'],
        'allowed_os' => ['nullable', 'array', 'max:3'],
        'allowed_os.*' => ['string', 'in:windows,macos,linux'],
    ];

    /** Minutes without a sign of life before an attempt is closed as absent; 0 = never. */
    public const OFFLINE_MINUTES_DEFAULT = 5;

    public static function offlineMinutes(?array $config): int
    {
        $v = $config['offline_minutes'] ?? null;

        return $v === null ? self::OFFLINE_MINUTES_DEFAULT : max(0, min(60, (int) $v));
    }

    /** Whether the agent may lock the paper of this exam while a prohibited object is in view (exams saved before the option count as on). */
    public static function objectLockOn(?array $config): bool
    {
        return self::normalize((array) $config)['ai_object_lock'];
    }

    /** Copies the AI / extra-camera / banned_apps / lock_device options of a validated request into the config and applies the dependencies. */
    public static function fromRequest(array $config, array $validated): array
    {
        foreach (['ai_identity', 'ai_objects', 'extra_camera_objects', 'extra_camera_spot_check', 'violation_clips', 'lock_device', 'seal_after_exam', 'banned_apps_off'] as $k) {
            $config[$k] = (bool) ($validated[$k] ?? false);
        }

        $config['ai_object_lock'] = (bool) ($validated['ai_object_lock'] ?? true);

        foreach (['block_vm', 'block_virtual_camera', 'allow_multi_monitor', 'always_on_top', 'record_audio'] as $k) {
            if (array_key_exists($k, $validated) && $validated[$k] !== null) {
                $config[$k] = (bool) $validated[$k];
            }
        }
        if (array_key_exists('allowed_os', $validated)) {
            $config['allowed_os'] = (array) ($validated['allowed_os'] ?? []);
        }
        if (array_key_exists('offline_minutes', $validated) && $validated['offline_minutes'] !== null) {
            $config['offline_minutes'] = (int) $validated['offline_minutes'];
        }
        $config['prohibited_labels'] = (array) ($validated['prohibited_labels'] ?? []);
        $config['banned_apps'] = array_values(array_unique(array_filter(array_map(
            fn ($v) => strtolower(trim(preg_replace('/\.exe$/i', '', (string) $v))),
            (array) ($validated['banned_apps'] ?? [])
        ))));

        return self::normalize($config);
    }

    public static function normalize(array $c): array
    {
        $camera = !empty($c['ai_face_check']);
        $c['ai_identity'] = $camera && !empty($c['ai_identity']);
        $c['ai_objects'] = $camera && !empty($c['ai_objects']);

        $extra = in_array($c['extra_camera'] ?? 'off', ['off', 'optional', 'required'], true) ? ($c['extra_camera'] ?? 'off') : 'off';
        $c['extra_camera'] = $extra;
        $c['extra_camera_objects'] = $extra !== 'off' && !empty($c['extra_camera_objects']);
        $c['extra_camera_spot_check'] = $extra !== 'off' && !empty($c['extra_camera_spot_check']);

        // which objects count as prohibited: only meaningful when an object check is on
        $c['prohibited_labels'] = $c['ai_objects'] || $c['extra_camera_objects'] ? ProhibitedObjects::clean($c['prohibited_labels'] ?? []) : [];
        $c['ai_object_lock'] = ($c['ai_objects'] || $c['extra_camera_objects']) && (bool) ($c['ai_object_lock'] ?? true);
        $c['violation_clips'] = ($camera || !empty($c['require_screen'])) && !empty($c['violation_clips']);
        $c['lock_device'] = !empty($c['lock_device']);
        $c['seal_after_exam'] = !empty($c['seal_after_exam']);
        $c['offline_minutes'] = self::offlineMinutes($c);
        // machine policy: VM and virtual cameras are refused unless an exam turns that off; [] = any OS
        $c['block_vm'] = (bool) ($c['block_vm'] ?? true);
        $c['block_virtual_camera'] = (bool) ($c['block_virtual_camera'] ?? true);
        // a second screen is allowed and the exam window is kept on top unless an exam turns that off
        $c['allow_multi_monitor'] = (bool) ($c['allow_multi_monitor'] ?? true);
        $c['always_on_top'] = (bool) ($c['always_on_top'] ?? true);
        $c['record_audio'] = !empty($c['require_mic']) && (bool) ($c['record_audio'] ?? true);
        $os = array_values(array_unique(array_intersect((array) ($c['allowed_os'] ?? []), ['windows', 'macos', 'linux'])));
        $c['allowed_os'] = count($os) === 3 ? [] : $os;
        $c['banned_apps'] = array_values(array_unique(array_filter(array_map(
            fn ($v) => strtolower(trim(preg_replace('/\.exe$/i', '', (string) $v))),
            (array) ($c['banned_apps'] ?? [])
        ))));

        return $c;
    }

    /**
     * An AI feature may only be switched ON while its service answers a ping (features that were already on stay on:
     * a temporary outage must not make an existing exam impossible to edit).
     */
    public static function assertServicesReachable(array $new, array $old = []): void
    {
        $errors = [];
        if (!empty($new['ai_identity']) && empty($old['ai_identity']) && !AiService::serviceOnline('face')) {
            $errors['ai_identity'] = 'Dịch vụ AI khuôn mặt chưa phản hồi (ping thất bại) nên chưa thể bật xác thực sinh viên.';
        }
        $objects = !empty($new['ai_objects']) && empty($old['ai_objects']) || !empty($new['extra_camera_objects']) && empty($old['extra_camera_objects']);
        if ($objects && !AiService::serviceOnline('objects')) {
            $errors['ai_objects'] = 'Dịch vụ AI vật cấm chưa phản hồi (ping thất bại) nên chưa thể bật giám sát vật cấm.';
        }
        if ($errors) {
            throw ValidationException::withMessages($errors);
        }
    }
}

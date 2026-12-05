<?php

namespace App\Support;

use App\Models\Exam;
use App\Models\ExamAttempt;
use App\Models\ExamPrecheck;
use App\Models\User;
use App\Models\Violation;
use Illuminate\Http\Request;
use Illuminate\Support\Str;

/**
 * The lobby check, decided by the server. FoxyClient sends what it measured; the server applies the exam's policy
 * (OS, virtual machine, virtual camera, remote desktop, required checks) and, when everything passes, hands out a
 * single-use token bound to the candidate, the exam and the machine. `start` (new attempt or resume) needs it.
 *
 * Each start also rotates the attempt's session key: a window or machine still holding the old key can no longer
 * load the paper or save answers, so a restarted machine has to pass the precheck again before it continues.
 */
final class Precheck
{
    public const OS = ['windows', 'macos', 'linux'];

    /** Camera names of known virtual camera drivers (OBS, ManyCam, phone-as-webcam apps, v4l2loopback...). */
    public const VIRTUAL_CAMERAS = [
        'obs virtual', 'obs-camera', 'manycam', 'xsplit', 'snap camera', 'splitcam', 'droidcam', 'iriun', 'epoccam',
        'ivcam', 'e2esoft', 'vcam', 'youcam', 'camtwist', 'nvidia broadcast', 'logi capture', 'mmhmm', 'camo',
        'dummy video device', 'v4l2loopback', 'virtual camera', 'virtual webcam', 'unity video capture', 'newtek ndi',
        'ndi webcam', 'chromacam', 'vtuber', 'animaze', 'facerig', 'webcamoid', 'altercam', 'fake webcam',
    ];

    public static function isVirtualCamera(?string $label): bool
    {
        $l = strtolower(trim((string) $label));
        if ($l === '') {
            return false;
        }
        foreach (self::VIRTUAL_CAMERAS as $w) {
            if ($w === 'camo' ? preg_match('/\bcamo\b/', $l) : str_contains($l, $w)) {
                return true;
            }
        }

        return false;
    }

    /** @return string[] what blocks this candidate from starting, in $locale (default: the request's); empty = passed */
    public static function evaluate(Exam $exam, array $checks, array $env, ?string $locale = null, ?User $user = null): array
    {
        $cfg = MonitoringConfig::normalize(array_merge(['ai_face_check' => true], (array) $exam->monitoring_config));
        $reasons = [];
        $dev = config('foxy.precheck.allow_dev') && !empty($env['dev']);
        $t = fn (string $key, array $params = []) => __('api.' . $key, $params, $locale);

        if (empty($env['os_family'])) {
            return [$t('precheck.client_outdated')];
        }

        $allowed = (array) ($cfg['allowed_os'] ?? []);
        if ($allowed && !in_array($env['os_family'], $allowed, true)) {
            $names = ['windows' => 'Windows', 'macos' => 'macOS', 'linux' => 'Linux'];
            $reasons[] = $t('precheck.os', ['list' => implode(', ', array_map(fn ($o) => $names[$o] ?? $o, $allowed))]);
        }
        if (!empty($cfg['block_vm']) && !empty($env['vm']['detected']) && !$dev) {
            $reasons[] = !empty($env['vm']['vendor']) ? $t('precheck.vm_vendor', ['vendor' => Str::limit((string) $env['vm']['vendor'], 40)]) : $t('precheck.vm');
        }
        if (!empty($env['remote_session'])) {
            $reasons[] = $t('precheck.remote');
        }
        // only the camera in use matters; other virtual cameras on the machine are kept in env for the proctor
        $label = is_string($env['camera_label'] ?? null) ? $env['camera_label'] : null;
        if (!empty($cfg['block_virtual_camera']) && !$dev && self::isVirtualCamera($label)) {
            $reasons[] = $t('precheck.virtual_camera', ['name' => Str::limit($label, 120)]);
        }
        if (!$dev && !empty($env['capture_devices'])) {
            $reasons[] = $t('precheck.capture', ['names' => Str::limit(implode(', ', (array) $env['capture_devices']), 120)]);
        }
        if (!$dev && ($cfg['allow_multi_monitor'] ?? true) === false && (int) ($env['displays'] ?? 1) > 1) {
            $reasons[] = $t('precheck.displays', ['n' => (int) $env['displays']]);
        }

        $missing = [];
        foreach (self::requiredChecks($cfg) as $id) {
            $level = $checks[$id] ?? null;
            $ok = $level === 'ok' || ($level === 'warn' && ($id === 'network' || $dev));
            if (!$ok) {
                $missing[] = $t('precheck.check.' . $id);
            }
        }
        if ($missing) {
            $reasons[] = $t('precheck.missing', ['list' => implode(', ', $missing)]);
        }
        // the face in front of the camera must have matched the enrolled one at the lobby's presence step
        if ($user && !empty($cfg['ai_identity']) && !$dev && IdentityCheck::available() && !IdentityCheck::passed($exam, $user)) {
            $reasons[] = $t('precheck.identity');
        }

        return $reasons;
    }

    /** Lobby checks that must be "ok" under this (normalized) monitoring config. */
    public static function requiredChecks(array $cfg): array
    {
        $required = ['network', 'exam', 'display', 'apps'];
        if (!empty($cfg['ai_face_check'])) {
            array_push($required, 'camera', 'face');
        }
        if (!empty($cfg['ai_identity'])) {
            array_push($required, 'liveness', 'enroll');
        }
        if (($cfg['extra_camera'] ?? 'off') === 'required') {
            $required[] = 'phone';
        }
        if (!empty($cfg['require_mic'])) {
            $required[] = 'mic';
        }
        if (!empty($cfg['require_screen'])) {
            $required[] = 'screen';
        }

        return $required;
    }

    /**
     * Records the check; a passed one gets a token. Returns [row, token|null, reasons in the request's language].
     * The stored reasons are in Vietnamese, for the proctor.
     */
    public static function record(Request $request, User $user, Exam $exam, array $checks, array $env, array $device): array
    {
        $reasons = self::evaluate($exam, $checks, $env, 'vi', $user);
        $token = $reasons ? null : Str::random(48);
        $row = ExamPrecheck::create([
            'user_id' => $user->id,
            'exam_id' => $exam->id,
            'token_hash' => $token ? hash('sha256', $token) : null,
            'passed' => !$reasons,
            'reasons' => $reasons ?: null,
            'checks' => array_intersect_key($checks, array_flip(['network', 'exam', 'display', 'apps', 'camera', 'face', 'liveness', 'flash', 'identity', 'enroll', 'phone', 'mic', 'screen'])),
            'env' => self::cleanEnv($env),
            'fingerprint' => isset($device['fingerprint']) ? Str::limit((string) $device['fingerprint'], 80, '') : null,
            'boot_time' => isset($env['boot_time']) ? (int) $env['boot_time'] : null,
            'os_family' => in_array($env['os_family'] ?? null, self::OS, true) ? $env['os_family'] : null,
            'ip' => $request->ip(),
            'expires_at' => $token ? now()->addMinutes(max(1, (int) config('foxy.precheck.ttl'))) : null,
        ]);

        return [$row, $token, $reasons && app()->getLocale() !== 'vi' ? self::evaluate($exam, $checks, $env, null, $user) : $reasons];
    }

    /** The passed, unused, unexpired precheck behind $token for this candidate, exam and machine. */
    public static function find(?string $token, User $user, Exam $exam, array $device): ?ExamPrecheck
    {
        if (!$token) {
            return null;
        }
        $row = ExamPrecheck::where('token_hash', hash('sha256', $token))
            ->where('user_id', $user->id)->where('exam_id', $exam->id)
            ->where('passed', true)->whereNull('used_at')->where('expires_at', '>', now())
            ->first();
        $fp = $device['fingerprint'] ?? null;
        if ($row && $row->fingerprint && $fp && !hash_equals($row->fingerprint, (string) $fp)) {
            return null; // checked on one machine, started on another
        }

        return $row;
    }

    /**
     * Ties a precheck to the attempt it opened, records a restart or a network change on a resume, and rotates the
     * session key. Returns the new key (only the client that just started holds it).
     */
    public static function enter(ExamAttempt $attempt, ?ExamPrecheck $check, Request $request, bool $resumed): string
    {
        $device = is_array($attempt->device_info) ? $attempt->device_info : [];
        if ($check) {
            $check->update(['used_at' => now(), 'exam_attempt_id' => $attempt->id]);
            if ($resumed && !empty($device['boot_time']) && $check->boot_time && abs($check->boot_time - (int) $device['boot_time']) > 120) {
                self::flag($attempt, 'DEVICE_RESTARTED', 'MEDIUM', ['previous_boot' => (int) $device['boot_time'], 'boot' => $check->boot_time]);
            }
            $device['boot_time'] = $check->boot_time ?? ($device['boot_time'] ?? null);
            $device['env'] = $check->env;
            $device['precheck_id'] = $check->id;
        }
        if ($resumed && !empty($device['ip']) && $device['ip'] !== $request->ip()) {
            self::flag($attempt, 'IP_CHANGED', 'LOW', ['from' => $device['ip'], 'to' => $request->ip(), 'when' => 'resume']);
        }
        $device['ip'] = $request->ip();

        $key = Str::random(48);
        $attempt->forceFill(['device_info' => $device, 'session_token' => hash('sha256', $key)])->save();

        return $key;
    }

    /**
     * For take / save-answer / submit / realtime session: refuses a stale session (another window, or the same
     * machine after a restart that skipped the precheck) and notes a network change once per new address.
     */
    public static function guard(Request $request, ExamAttempt $attempt): ?\Illuminate\Http\JsonResponse
    {
        // attempts opened before this mechanism (or by the legacy /auth flow) carry a plain random token: not enforced
        if (config('foxy.precheck.required') && is_string($attempt->session_token) && strlen($attempt->session_token) === 64 && ctype_xdigit($attempt->session_token)) {
            $sent = (string) $request->header('X-Foxy-Session', '');
            if ($sent === '' || !hash_equals($attempt->session_token, hash('sha256', $sent))) {
                return response()->json([
                    'success' => false,
                    'error_code' => 'PRECHECK_REQUIRED',
                    'message' => __('api.exam.session_stale'),
                ], 428);
            }
        }

        $device = is_array($attempt->device_info) ? $attempt->device_info : [];
        if (!empty($device['ip']) && $device['ip'] !== $request->ip()) {
            self::flag($attempt, 'IP_CHANGED', 'LOW', ['from' => $device['ip'], 'to' => $request->ip()]);
            $device['ip'] = $request->ip();
            $attempt->forceFill(['device_info' => $device])->saveQuietly();
        }

        return null;
    }

    private static function flag(ExamAttempt $attempt, string $type, string $severity, array $details): void
    {
        Violation::create([
            'exam_attempt_id' => $attempt->id,
            'violation_type' => $type,
            'severity' => $severity,
            'details' => $details + ['message' => ViolationCatalog::label($type), 'source' => 'server'],
            'timestamp' => now(),
        ]);
    }

    private static function cleanEnv(array $env): array
    {
        $s = fn ($v, $n = 120) => is_scalar($v) ? Str::limit((string) $v, $n, '') : null;

        return [
            'os_family' => $s($env['os_family'] ?? null, 16),
            'vm' => [
                'detected' => !empty($env['vm']['detected']),
                'vendor' => $s($env['vm']['vendor'] ?? null, 60),
                'evidence' => array_slice(array_map(fn ($e) => $s($e), (array) ($env['vm']['evidence'] ?? [])), 0, 10),
            ],
            'remote_session' => !empty($env['remote_session']),
            'virtual_cameras' => array_slice(array_map(fn ($e) => $s($e), (array) ($env['virtual_cameras'] ?? [])), 0, 10),
            'camera_label' => $s($env['camera_label'] ?? null),
            'capture_devices' => array_slice(array_map(fn ($e) => $s($e), (array) ($env['capture_devices'] ?? [])), 0, 10),
            'displays' => (int) ($env['displays'] ?? 0),
            'dev' => !empty($env['dev']),
        ];
    }
}

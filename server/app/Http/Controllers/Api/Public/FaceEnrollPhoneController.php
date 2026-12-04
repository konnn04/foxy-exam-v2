<?php

namespace App\Http\Controllers\Api\Public;

use App\Http\Controllers\Controller;
use App\Models\FaceEnrollToken;
use App\Support\BiometricPolicy;
use App\Support\FaceReference;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;

/** The phone page behind the QR code of the face enrolment: the single-use token is the credential. */
class FaceEnrollPhoneController extends Controller
{
    private function gone(): JsonResponse
    {
        return response()->json(['message' => __('api.face.link_gone'), 'code' => 'token_invalid'], 410);
    }

    private function locked(): JsonResponse
    {
        return response()->json(['message' => __('api.face.already_locked'), 'code' => 'locked'], 423);
    }

    /** ab***@domain: enough for the student to recognise their account, not enough to harvest the address. */
    public static function maskEmail(?string $email): ?string
    {
        if (!$email || !str_contains($email, '@')) {
            return null;
        }
        [$local, $domain] = explode('@', $email, 2);

        return mb_substr($local, 0, min(2, max(1, mb_strlen($local) - 1))) . '***@' . $domain;
    }

    public function info(string $token): JsonResponse
    {
        $row = FaceEnrollToken::findValid($token)?->load('user');
        if (!$row) {
            return $this->gone();
        }
        if ($row->user->face_locked_at !== null) {
            return $this->locked();
        }

        return response()->json([
            'name' => $row->user->name,
            'email' => self::maskEmail($row->user->email),
            'expires_at' => $row->expires_at->toIso8601String(),
            'policy_version' => BiometricPolicy::VERSION,
            'min' => FaceReference::SET_MIN,
            'max' => FaceReference::SET_MAX,
        ]);
    }

    public function submit(Request $request, string $token): JsonResponse
    {
        $row = FaceEnrollToken::findValid($token)?->load('user');
        if (!$row) {
            return $this->gone();
        }
        $user = $row->user;
        if ($user->face_locked_at !== null) {
            return $this->locked();
        }
        $request->validate([
            'agree' => ['required', 'accepted'],
            'consent_version' => ['required', 'string', 'max:32'],
            'frames' => ['required', 'array', 'min:' . FaceReference::SET_MIN, 'max:' . FaceReference::SET_MAX],
            'frames.*' => ['required', 'file', 'mimetypes:image/jpeg,image/png', 'max:3072'],
            'meta' => ['required', 'string', 'max:4000'],
        ]);
        if ($request->input('consent_version') !== BiometricPolicy::VERSION) {
            return response()->json(['message' => __('api.face.policy_changed'), 'code' => 'policy_changed', 'version' => BiometricPolicy::VERSION], 409);
        }
        $files = array_values($request->file('frames'));
        $meta = json_decode((string) $request->input('meta'), true);
        if (!is_array($meta) || count($meta) !== count($files)) {
            return response()->json(['message' => __('api.face.bad_meta')], 422);
        }
        $frames = [];
        foreach ($files as $i => $file) {
            $m = is_array($meta[$i] ?? null) ? $meta[$i] : [];
            $pose = in_array($m['pose'] ?? null, FaceReference::POSES, true) ? $m['pose'] : 'front';
            $num = fn ($v) => is_numeric($v) ? round(max(-90, min(90, (float) $v)), 1) : null;
            $frames[] = ['jpeg' => (string) file_get_contents($file->getRealPath()), 'pose' => $pose, 'yaw' => $num($m['yaw'] ?? null), 'pitch' => $num($m['pitch'] ?? null)];
        }

        $lock = Cache::lock("face-enroll:{$user->id}", 120);
        if (!$lock->get()) {
            return response()->json(['message' => __('api.face.busy')], 409);
        }
        try {
            BiometricPolicy::record($request, $user, 'phone-enroll');
            $result = FaceReference::enrollSet($user, $frames);
            if (!$result['ok']) {
                return response()->json(['message' => $result['message'], 'rejected' => $result['rejected'] ?? []], $result['status'] ?? 422);
            }
            $user->forceFill(['face_locked_at' => now()])->save();
            $row->update(['used_at' => now()]);
            FaceEnrollToken::where('user_id', $user->id)->whereNull('used_at')->delete();
        } finally {
            $lock->release();
        }

        return response()->json(['message' => $result['message'], 'rejected' => $result['rejected'] ?? [], 'count' => count($frames) - count($result['rejected'] ?? [])]);
    }
}

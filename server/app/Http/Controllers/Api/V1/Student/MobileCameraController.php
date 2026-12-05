<?php

namespace App\Http\Controllers\Api\V1\Student;

use App\Http\Controllers\Controller;
use App\Models\Exam;
use App\Models\ExamAttempt;
use App\Models\MobileCameraToken;
use App\Models\User;
use App\Services\Realtime;
use App\Support\PhoneLayout;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * The phone as an extra camera. The candidate's computer asks for a link (shown as a QR code) in the lobby; the phone
 * opens it, exchanges the token for LiveKit credentials and publishes its camera. The token belongs to (student, exam)
 * until the attempt starts and is then bound to that attempt.
 */
class MobileCameraController extends Controller
{
    public const TTL_HOURS = 8;

    public function __construct(private Realtime $realtime)
    {
    }

    /** The phone of this lobby (no attempt yet) has opened the camera page and is publishing. */
    public static function linked(User $user, Exam $exam): bool
    {
        return MobileCameraToken::where('user_id', $user->id)
            ->where('exam_id', $exam->id)
            ->whereNull('attempt_id')
            ->whereNotNull('relay_ack_at')
            ->where('expires_at', '>', now())
            ->exists();
    }

    /** Called when an attempt is created or resumed: the lobby's phone link now belongs to this attempt. */
    public static function bind(User $user, Exam $exam, ExamAttempt $attempt): bool
    {
        $row = MobileCameraToken::where('user_id', $user->id)
            ->where('exam_id', $exam->id)
            ->where(fn ($q) => $q->whereNull('attempt_id')->orWhere('attempt_id', $attempt->id))
            ->where('expires_at', '>', now())
            ->latest('id')
            ->first();
        if (!$row) {
            return false;
        }
        if ($row->attempt_id !== $attempt->id) {
            $row->update(['attempt_id' => $attempt->id]);
        }
        // Retire older tokens for this student + exam so viewer() always picks the active bound token
        MobileCameraToken::where('user_id', $user->id)
            ->where('exam_id', $exam->id)
            ->where('id', '!=', $row->id)
            ->delete();
        if ($row->relay_ack_at) {
            app(Realtime::class)->startPhoneRecording($attempt); // the phone is already publishing: record from the start
        }

        return true;
    }

    /** POST /student/exams/{exam}/mobile-camera: a fresh link (any earlier unused one stops working). */
    public function issue(Request $request, Exam $exam): JsonResponse
    {
        $user = $request->user();
        if (($exam->monitoring_config['extra_camera'] ?? 'off') === 'off') {
            return response()->json(['success' => false, 'message' => __('api.mobile.disabled')], 422);
        }
        MobileCameraToken::where('user_id', $user->id)->where('exam_id', $exam->id)->whereNull('attempt_id')->delete();

        $raw = MobileCameraToken::generate();
        $row = MobileCameraToken::create([
            'user_id' => $user->id,
            'exam_id' => $exam->id,
            'token_hash' => MobileCameraToken::hash($raw),
            'expires_at' => now()->addHours(self::TTL_HOURS),
        ]);

        return response()->json([
            'success' => true,
            'data' => [
                'url' => url("/m/camera/{$raw}"),
                'expires_at' => $row->expires_at->toIso8601String(),
                // the computer watches the phone through this room (lobby preview now, the exam window later)
                'viewer' => $this->realtime->phoneViewerCredentials($user, $exam),
            ],
        ]);
    }

    /** GET /student/exams/{exam}/mobile-camera: credentials to watch an already linked phone (the exam window uses it). */
    public function viewer(Request $request, Exam $exam): JsonResponse
    {
        $row = MobileCameraToken::where('user_id', $request->user()->id)->where('exam_id', $exam->id)->where('expires_at', '>', now())->latest('id')->first();
        if (!$row || !$row->isValid()) {
            return response()->json(['success' => true, 'data' => null]);
        }

        return response()->json(['success' => true, 'data' => [
            'viewer' => $this->realtime->phoneViewerCredentials($request->user(), $exam),
            'connected' => $row->relay_ack_at !== null,
            // the latest placement check, made by the phone itself or by this computer
            'layout' => PhoneLayout::latest($exam->id, $request->user()->id),
        ]]);
    }

    /** POST /student/exams/{exam}/mobile-camera/verify (multipart frame): is the candidate and the laptop in the phone's picture? */
    public function verify(Request $request, Exam $exam): JsonResponse
    {
        $request->validate(['frame' => ['required', 'file', 'mimetypes:image/jpeg,image/png', 'max:4096']]);
        $result = PhoneLayout::check((string) file_get_contents($request->file('frame')->getRealPath()));

        return response()->json(['success' => true] + PhoneLayout::remember($exam->id, $request->user()->id, $result));
    }
}

<?php

namespace App\Http\Controllers\Api\V1\Student;

use App\Http\Controllers\Controller;
use App\Support\FaceReference;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/** The enrolment state of the student. Students enrol from the phone only (multi-angle, with consent: FaceEnrollPhoneController). */
class FaceEnrollmentController extends Controller
{
    public function status(Request $request): JsonResponse
    {
        $u = $request->user();

        return response()->json(['success' => true, 'data' => ['enrolled' => FaceReference::has($u), 'locked' => $u->face_locked_at !== null, 'enrolled_at' => $u->face_enrolled_at?->toIso8601String()]]);
    }

    public function enroll(Request $request): JsonResponse
    {
        if ($request->user()->role === 'STUDENT') {
            return response()->json(['success' => false, 'code' => 'phone_only', 'message' => __('api.face.phone_only')], 403);
        }
        $request->validate(['frame' => ['required', 'file', 'mimetypes:image/jpeg,image/png', 'max:4096']]);
        $user = $request->user();
        if ($user->face_locked_at !== null) {
            return response()->json(['success' => false, 'message' => __('api.face.locked_contact')], 423);
        }
        $result = FaceReference::enroll($user, (string) file_get_contents($request->file('frame')->getRealPath()));
        if (!$result['ok']) {
            return response()->json(['success' => false, 'message' => $result['message']], 422);
        }
        $user->forceFill(['face_locked_at' => now()])->save();

        return response()->json(['success' => true, 'message' => $result['message']]);
    }
}

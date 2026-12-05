<?php

namespace App\Http\Controllers\Api\V1\Student;

use App\Http\Controllers\Controller;
use App\Models\Exam;
use App\Support\IdentityCheck;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/** The lobby's presence step: the face in front of the camera against the student's enrolled face. */
class IdentityController extends Controller
{
    public function verify(Request $request, Exam $exam): JsonResponse
    {
        $request->validate(['frame' => ['required', 'file', 'mimetypes:image/jpeg,image/png', 'max:4096']]);
        $r = IdentityCheck::verify($exam, $request->user(), (string) file_get_contents($request->file('frame')->getRealPath()));

        return response()->json(['success' => true] + $r + [
            'message' => match ($r['problem']) {
                null => __('api.identity.ok'),
                'not_enrolled' => __('api.identity.not_enrolled'),
                'no_face' => __('api.identity.no_face'),
                'many_faces' => __('api.identity.many_faces'),
                'service' => __('api.identity.service'),
                default => __('api.identity.mismatch'),
            },
        ]);
    }
}

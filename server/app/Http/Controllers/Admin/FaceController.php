<?php

namespace App\Http\Controllers\Admin;

use App\Http\Controllers\Controller;
use App\Models\User;
use App\Services\TenantContext;
use App\Support\FaceReference;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;

/** Staff side of the biometric reference photo: upload, delete, lock / unlock, and view. */
class FaceController extends Controller
{
    public function __construct(private TenantContext $tenant)
    {
    }

    private function student(int $id): User
    {
        abort_unless(in_array(Auth::user()?->role, ['SUPER_ADMIN', 'ORG_ADMIN', 'TEACHER'], true), 403);
        $user = User::findOrFail($id);
        $this->tenant->enforceOwnership($user);
        abort_unless($user->role === 'STUDENT', 404);

        return $user;
    }

    public function photo(int $id)
    {
        $user = $this->student($id);
        abort_unless(FaceReference::has($user), 404);

        return response(FaceReference::bytes($user), 200, ['Content-Type' => 'image/jpeg', 'Cache-Control' => 'private, max-age=60']);
    }

    /** GET /admin/users/{id}/face-images — the multi-angle set of a phone enrolment (empty for a single photo). */
    public function images(int $id)
    {
        $user = $this->student($id);

        return response()->json(['images' => FaceReference::has($user) ? FaceReference::images($user) : []]);
    }

    public function image(int $id, int $n)
    {
        $user = $this->student($id);
        $bytes = FaceReference::has($user) ? FaceReference::imageBytes($user, $n) : null;
        abort_if($bytes === null, 404);

        return response($bytes, 200, ['Content-Type' => 'image/jpeg', 'Cache-Control' => 'private, max-age=60']);
    }

    public function upload(Request $request, int $id)
    {
        $request->validate(['photo' => ['required', 'file', 'mimetypes:image/jpeg,image/png', 'max:5120']]);
        $user = $this->student($id);
        app()->setLocale('vi');
        $result = FaceReference::enroll($user, (string) file_get_contents($request->file('photo')->getRealPath()));
        if (!$result['ok']) {
            return back()->with('error', $result['message']);
        }
        $user->forceFill(['face_locked_at' => now()])->save();

        return back()->with('success', 'Đã lưu khuôn mặt của sinh viên.');
    }

    public function destroy(int $id)
    {
        $student = $this->student($id);
        FaceReference::delete($student);
        \App\Support\Audit::record('face.delete', "Xóa khuôn mặt {$student->username}", 'user', $student->id);

        return back()->with('success', 'Đã xoá dữ liệu khuôn mặt.');
    }

    public function lock(Request $request, int $id)
    {
        $request->validate(['locked' => ['required', 'boolean']]);
        $user = $this->student($id);
        $user->forceFill(['face_locked_at' => $request->boolean('locked') ? now() : null])->save();
        \App\Support\Audit::record('face.' . ($request->boolean('locked') ? 'lock' : 'unlock'), "{$user->username}", 'user', $user->id);

        return back()->with('success', $request->boolean('locked') ? 'Đã khoá đăng ký khuôn mặt.' : 'Đã mở khoá, sinh viên có thể đăng ký lại.');
    }
}

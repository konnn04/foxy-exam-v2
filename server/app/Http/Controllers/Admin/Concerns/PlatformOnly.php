<?php

namespace App\Http\Controllers\Admin\Concerns;

use App\Services\TenantContext;
use Illuminate\Support\Facades\Auth;

/** Website content is platform-wide: only a Super Admin in the ROOT context edits it. */
trait PlatformOnly
{
    protected function authorizePlatform(): void
    {
        abort_unless(
            Auth::user()?->role === 'SUPER_ADMIN' && app(TenantContext::class)->isRoot(),
            403,
            'Chỉ Super Admin ở ngữ cảnh nền tảng mới được chỉnh nội dung website.',
        );
    }
}

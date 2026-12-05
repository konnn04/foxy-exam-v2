<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * A successful Inertia write in the admin/lecturer portal that redirects without its own message gets a generic one
 * (`flash.saved`), so every save shows a confirmation. The page shows it only when it did not toast something itself.
 */
class FlashAdminSaved
{
    public function handle(Request $request, Closure $next): Response
    {
        $response = $next($request);

        if ($request->isMethod('GET') || !$request->header('X-Inertia') || !$response->isRedirection() || !$request->hasSession()) {
            return $response;
        }
        if (!preg_match('#^(?:admin|lecturer)/#', $request->path())) {
            return $response;
        }
        $session = $request->session();
        if ($session->has('success') || $session->has('error') || $session->get('errors')?->any()) {
            return $response;
        }
        $session->flash('saved', preg_match('#/(delete|destroy)$#', $request->path()) || $request->isMethod('DELETE') ? 'Đã xóa' : 'Đã lưu thay đổi');

        return $response;
    }
}

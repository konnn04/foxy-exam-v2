<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Refuses FoxyClient builds older than foxy.client.min_version (X-Foxy-Client header). Not a security boundary:
 * the header can be forged, it only gets honest students off builds with known bugs (docs/CLIENT_SECURITY.md).
 */
class RequireClientVersion
{
    public const HEADER = 'X-Foxy-Client';

    public function handle(Request $request, Closure $next): Response
    {
        $min = self::normalize((string) config('foxy.client.min_version'));
        if ($min === null) {
            return $next($request);
        }

        $version = self::normalize((string) $request->header(self::HEADER));
        if ($version === null || version_compare($version, $min, '<')) {
            return response()->json([
                'success' => false,
                'error_code' => 'CLIENT_OUTDATED',
                'message' => "Phiên bản FoxyExam Client này đã cũ. Vui lòng cập nhật lên bản {$min} trở lên để tiếp tục.",
                'min_version' => $min,
                'client_version' => $version,
            ], 426);
        }

        return $next($request);
    }

    /** "v1.2.3", "1.2.3-beta" -> "1.2.3"; anything else -> null. */
    public static function normalize(string $version): ?string
    {
        return preg_match('/^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/', trim($version), $m)
            ? "{$m[1]}.{$m[2]}.{$m[3]}"
            : null;
    }
}

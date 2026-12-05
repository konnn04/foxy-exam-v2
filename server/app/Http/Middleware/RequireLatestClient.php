<?php

namespace App\Http\Middleware;

use App\Services\ClientReleaseService;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Entering an exam (precheck, start) needs the newest published FoxyClient, so every candidate sits the exam with the
 * same detectors. An attempt already running is never interrupted. When GitHub cannot be reached nobody is held back.
 */
class RequireLatestClient
{
    public function handle(Request $request, Closure $next): Response
    {
        if (!config('foxy.client.require_latest')) {
            return $next($request);
        }
        $release = ClientReleaseService::getLatest();
        $latest = empty($release['from_github']) ? null : RequireClientVersion::normalize((string) ($release['version'] ?? ''));
        if ($latest === null) {
            return $next($request);
        }

        $version = RequireClientVersion::normalize((string) $request->header(RequireClientVersion::HEADER));
        if ($version === null || version_compare($version, $latest, '<')) {
            return response()->json([
                'success' => false,
                'error_code' => 'CLIENT_OUTDATED',
                'message' => __('api.client.outdated_exam', ['latest' => $latest]),
                'min_version' => $latest,
                'client_version' => $version,
            ], 426);
        }

        return $next($request);
    }
}

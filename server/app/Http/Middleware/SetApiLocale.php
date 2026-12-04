<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/** API messages follow the client's Accept-Language (vi | en, default vi); see docs/I18N.md. */
class SetApiLocale
{
    public const LOCALES = ['vi', 'en'];

    public function handle(Request $request, Closure $next): Response
    {
        app()->setLocale(self::pick((string) $request->header('Accept-Language', '')));

        return $next($request);
    }

    public static function pick(string $header): string
    {
        foreach (explode(',', $header) as $part) {
            $tag = strtolower(substr(trim(explode(';', $part)[0]), 0, 2));
            if (in_array($tag, self::LOCALES, true)) {
                return $tag;
            }
        }

        return 'vi';
    }
}

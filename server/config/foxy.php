<?php

return [
    'precheck' => [
        // POST /student/exams/{exam}/start needs a token from a passed precheck (new attempt and every resume)
        'required' => (bool) env('PRECHECK_REQUIRED', true),
        // accept "warn" on required checks (the DEV bypass of a development client); never on in production
        'allow_dev' => (bool) env('PRECHECK_ALLOW_DEV', env('APP_ENV') === 'local'),
        // minutes between passing the precheck and pressing "Bắt đầu"
        'ttl' => (int) env('PRECHECK_TTL_MINUTES', 15),
    ],
    'client' => [
        // oldest FoxyClient (X-Foxy-Client header) the student API accepts; null = no check
        'min_version' => env('FOXY_MIN_CLIENT_VERSION') ?: null,
        // precheck and start need the newest published release (GitHub); off for local development builds
        'require_latest' => (bool) env('FOXY_REQUIRE_LATEST_CLIENT', env('APP_ENV') === 'production'),
    ],
];

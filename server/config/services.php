<?php

return [

    /*
    |--------------------------------------------------------------------------
    | Third Party Services
    |--------------------------------------------------------------------------
    |
    | This file is for storing the credentials for third party services such
    | as Resend, Postmark, AWS, and more. This file provides the de facto
    | location for this type of information, allowing packages to have
    | a conventional file to locate the various service credentials.
    |
    */

    'postmark' => [
        'key' => env('POSTMARK_API_KEY'),
    ],

    'resend' => [
        'key' => env('RESEND_API_KEY'),
    ],

    'ses' => [
        'key' => env('AWS_ACCESS_KEY_ID'),
        'secret' => env('AWS_SECRET_ACCESS_KEY'),
        'region' => env('AWS_DEFAULT_REGION', 'us-east-1'),
    ],

    'slack' => [
        'notifications' => [
            'bot_user_oauth_token' => env('SLACK_BOT_USER_OAUTH_TOKEN'),
            'channel' => env('SLACK_BOT_USER_DEFAULT_CHANNEL'),
        ],
    ],

    // The two AI services (face verification, prohibited objects) run outside the compose file, e.g. on a GPU box.
    'ai_face' => ['url' => env('AI_FACE_URL'), 'token' => env('AI_TOKEN')],
    'ai_objects' => ['url' => env('AI_OBJECT_URL'), 'token' => env('AI_TOKEN')],
    // the supervisor agent watches the cameras in LiveKit and runs both services on every second's frame
    'ai_agent' => ['url' => env('AI_AGENT_URL'), 'token' => env('AI_TOKEN')],

    // landing-page assistant (the platform's own DeepSeek key, separate from each school's AI settings)
    'landing_chat' => [
        'key' => env('CHAT_DEEPSEEK_KEY', ''),
        'model' => env('CHAT_MODEL', 'deepseek-v4-flash'),
        'daily_limit' => (int) env('CHAT_DAILY_LIMIT', 3000),
    ],

    'ai_worker' => [
        'url' => env('AI_WORKER_URL'),
        'timeout' => (float) env('AI_WORKER_TIMEOUT', 2.0),
        // false = candidates may start exams that ask for face monitoring even when the AI worker is offline / absent
        'enforce' => (bool) env('AI_ENFORCE', true),
    ],

    // Realtime plane (Go services in /realtime). Leave RT_JWT_SECRET empty to run without it.
    // the candidate must agree to biometric processing in every login (tests switch it off except their own)
    'biometric_consent' => (bool) env('BIOMETRIC_CONSENT_REQUIRED', true),

    'realtime' => [
        'jwt_secret' => env('RT_JWT_SECRET'),
        'internal_secret' => env('RT_INTERNAL_SECRET'),
        'ingest_url' => env('RT_INGEST_URL', 'http://localhost:8081'),                    // what FoxyClient calls
        'ingest_internal_url' => env('RT_INGEST_INTERNAL_URL', 'http://localhost:8081'),  // what the core calls
        'hub_url' => env('RT_HUB_URL', 'ws://localhost:8082'),                            // what the proctor UI connects to
        'record_url' => env('RT_RECORD_URL', 'http://localhost:8083'),
        'record_internal_url' => env('RT_RECORD_INTERNAL_URL', 'http://localhost:8083'),
        'livekit' => [
            'url' => env('LIVEKIT_PUBLIC_URL'),       // wss://... reachable by the client
            'api_key' => env('LIVEKIT_API_KEY'),
            'api_secret' => env('LIVEKIT_API_SECRET'),
        ],
    ],

];

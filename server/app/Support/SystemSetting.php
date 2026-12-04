<?php

namespace App\Support;

use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/** Key/value rows of system_settings that are not service addresses (those live in ServiceEndpoints). */
final class SystemSetting
{
    private static function cacheKey(string $key): string
    {
        return 'system_settings.v1.' . $key;
    }

    public static function get(string $key, mixed $default = null): mixed
    {
        try {
            $raw = Cache::rememberForever(self::cacheKey($key), function () use ($key) {
                if (!Schema::hasTable('system_settings')) {
                    return null;
                }

                return DB::table('system_settings')->where('key', $key)->value('value');
            });
        } catch (\Throwable) {
            return $default;
        }
        if ($raw === null) {
            return $default;
        }
        $decoded = json_decode((string) $raw, true);

        return json_last_error() === JSON_ERROR_NONE ? $decoded : $raw;
    }

    public static function put(string $key, mixed $value): void
    {
        DB::table('system_settings')->upsert(
            [['key' => $key, 'value' => json_encode($value, JSON_UNESCAPED_UNICODE), 'created_at' => now(), 'updated_at' => now()]],
            ['key'],
            ['value', 'updated_at'],
        );
        Cache::forget(self::cacheKey($key));
    }
}

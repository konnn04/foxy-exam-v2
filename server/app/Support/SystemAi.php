<?php

namespace App\Support;

use App\Services\QuestionGenerator;
use Illuminate\Support\Facades\Crypt;

/**
 * The platform's own AI provider, used by schools that have no key of their own (each generated set costs AI credits).
 * The key is stored encrypted in system_settings and never sent to a browser.
 */
final class SystemAi
{
    private const KEY = 'ai.system';

    private static function raw(): array
    {
        $v = SystemSetting::get(self::KEY, []);

        return is_array($v) ? $v : [];
    }

    /** @return array{provider:string,model:string,enabled:bool,has_key:bool,key_hint:?string} */
    public static function settings(): array
    {
        $ai = self::raw();
        $provider = isset(QuestionGenerator::PROVIDERS[$ai['provider'] ?? '']) ? $ai['provider'] : 'gemini';
        $key = QuestionGenerator::decryptKey($ai['api_key'] ?? null);

        return [
            'provider' => $provider,
            'model' => (string) ($ai['model'] ?? ''),
            'enabled' => (bool) ($ai['enabled'] ?? false),
            'has_key' => $key !== null,
            'key_hint' => $key ? '••••' . substr($key, -4) : null,
        ];
    }

    /** @return array{provider:string,model:string,key:string}|null  null when off or without a key */
    public static function config(): ?array
    {
        $s = self::settings();
        $key = QuestionGenerator::decryptKey(self::raw()['api_key'] ?? null);
        if (!$s['enabled'] || !$key) {
            return null;
        }

        return ['provider' => $s['provider'], 'model' => $s['model'] ?: QuestionGenerator::PROVIDERS[$s['provider']]['model'], 'key' => $key];
    }

    public static function save(string $provider, string $model, bool $enabled, ?string $apiKey, bool $removeKey): void
    {
        $ai = self::raw();
        $ai['provider'] = $provider;
        $ai['model'] = $model;
        $ai['enabled'] = $enabled;
        if ($removeKey) {
            unset($ai['api_key']);
        } elseif ($apiKey !== null && trim($apiKey) !== '') {
            $ai['api_key'] = Crypt::encryptString(trim($apiKey));
        }
        SystemSetting::put(self::KEY, $ai);
    }

    public static function examCost(): int
    {
        return max(0, (int) SystemSetting::get('credits.exam_cost', 1));
    }

    public static function aiCost(): int
    {
        return max(0, (int) SystemSetting::get('credits.ai_cost', 1));
    }
}

<?php

namespace App\Support;

use App\Models\Plan;
use App\Models\Post;
use App\Services\ClientReleaseService;
use Illuminate\Support\Facades\Cache;

/**
 * Facts about the product that change without a deploy (plans, prices, contact, latest FoxyClient).
 * One source for `GET /api/v1/public/facts` (readable by any bot or crawler) and for the landing assistant's tools,
 * so the assistant always answers with what the admin set a minute ago, never with numbers frozen in a prompt.
 */
final class PublicFacts
{
    private const TTL = 60;

    public static function all(): array
    {
        return [
            'product' => self::product(),
            'plans' => self::plans(),
            'contact' => self::contact(),
            'download' => self::download(),
            'news' => self::news(),
            'updated_at' => now()->toIso8601String(),
        ];
    }

    public static function product(): array
    {
        $site = SiteSettings::all();

        return [
            'name' => $site['brand.name'] ?? 'FoxyExam',
            'site' => rtrim((string) config('app.url'), '/'),
            'pages' => ['news' => '/news', 'features' => '/features', 'pricing' => '/pricing', 'download' => '/download', 'contact' => '/#tu-van', 'biometric_policy' => '/biometric-policy'],
        ];
    }

    /** Active plans, cheapest first. Prices are list prices in VND; a quote for a school is made by the sales team. */
    public static function plans(): array
    {
        return Cache::remember('public_facts.plans', self::TTL, fn () => Plan::where('is_active', true)->orderBy('sort_order')->orderBy('price')->get()
            ->map(fn (Plan $p) => [
                'code' => $p->name,
                'name' => $p->display_name ?: $p->name,
                'price_vnd' => (int) $p->price,
                'kind' => ['pilot' => 'dùng thử', 'class' => 'theo lớp (mua một lần)', 'semester' => 'theo học kỳ', 'onprem' => 'cài đặt tại chỗ'][$p->tier] ?? $p->tier,
                'price_per' => $p->periodLabel(),
                'attempts' => $p->exam_credits_per_cycle >= 1_000_000 ? 'không giới hạn' : (int) $p->exam_credits_per_cycle,
                'price_per_attempt_vnd' => $p->price > 0 && $p->exam_credits_per_cycle && $p->exam_credits_per_cycle < 1_000_000 ? (int) round($p->price / $p->exam_credits_per_cycle) : null,
                'overage_per_attempt_vnd' => $p->overage_price !== null ? (int) $p->overage_price : null,
                'setup_fee_vnd' => $p->setup_fee !== null ? (int) $p->setup_fee : null,
                'ai_question_credits' => (int) $p->ai_credits_per_cycle,
                'students_per_exam' => $p->max_students_per_exam,
                'storage_gb' => $p->storage_limit_gb,
                'ai_proctoring' => (bool) $p->has_ai_proctoring,
                'code_replay' => (bool) $p->has_code_replay,
            ])->values()->all());
    }

    public static function contact(): array
    {
        $site = SiteSettings::all();
        $phone = (string) ($site['contact.phone'] ?? '');
        $digits = preg_replace('/\D+/', '', $phone);

        return [
            'email' => $site['contact.email'] ?? null,
            'phone' => $phone ?: null,
            'zalo' => ($site['contact.zalo'] ?? '') ?: ($digits ? "https://zalo.me/{$digits}" : null),
            'address' => $site['contact.address.vi'] ?? null,
            'form' => '/#tu-van',
        ];
    }

    public static function download(): array
    {
        return Cache::remember('public_facts.download', 600, function () {
            $r = ClientReleaseService::getLatest();

            return [
                'version' => $r['version'] ?? null,
                'published_at' => $r['published_at'] ?? null,
                'windows_installer' => $r['exe_url'] ?? null,
                'windows_msi' => $r['msi_url'] ?? null,
                'page' => '/download',
            ];
        });
    }

    /** Latest published posts (news, release notes, announcements), newest first. */
    public static function news(int $limit = 3, string $locale = 'vi'): array
    {
        return Post::published()->orderByDesc('published_at')->orderByDesc('id')->limit($limit)->get()
            ->map(fn (Post $p) => $p->toSummary($locale))->values()->all();
    }
}

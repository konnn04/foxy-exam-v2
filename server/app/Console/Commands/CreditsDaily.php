<?php

namespace App\Console\Commands;

use App\Models\Organization;
use App\Models\User;
use App\Services\CreditService;
use App\Support\Notify;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\Log;

/**
 * Daily (routes/console.php). Renews credits of organizations whose cycle rolled over, re-checks the low / empty
 * warnings, reminds staff 3 and 1 days before the subscription ends and tells platform admins who ran out.
 * Safe to run any number of times a day: every effect is keyed (cycle, subscription, day).
 */
class CreditsDaily extends Command
{
    protected $signature = 'credits:daily';

    protected $description = 'Renew organization credits, send low-balance and expiry reminders';

    public function handle(CreditService $credits): int
    {
        $renewed = 0;
        $emptied = [];
        $today = now()->toDateString();

        Organization::where('code', '!=', 'ROOT')->where('id', '!=', 1)->with('activeSubscription')
            ->chunkById(200, function ($orgs) use ($credits, &$renewed, &$emptied, $today) {
                foreach ($orgs as $org) {
                    try {
                        if ($credits->renewIfDue($org)) {
                            $renewed++;
                        }
                        $credits->checkAlerts($org);
                        $row = $credits->account($org)->fresh();

                        $sub = $org->activeSubscription;
                        if ($sub?->ends_at) {
                            $days = (int) now()->startOfDay()->diffInDays($sub->ends_at->copy()->startOfDay(), false);
                            if (in_array($days, [3, 1], true) && $credits->markNotice($org, "expiry.{$sub->id}.{$days}", $today)) {
                                Notify::staff($org->id, 'credits', "Gói dịch vụ hết hạn sau {$days} ngày",
                                    'Gói hiện tại hết hạn ngày ' . $sub->ends_at->format('d/m/Y') . '. Liên hệ quản trị nền tảng để gia hạn.', '/admin/saas-plans');
                            }
                        }

                        foreach (CreditService::KINDS as $kind) {
                            if ((int) $row->{$kind . '_credits'} === 0 && $credits->markNotice($org, "platform.empty.{$kind}", (string) $row->cycle_key)) {
                                $emptied[] = $org->code . ' (' . ($kind === 'exam' ? 'thi' : 'AI') . ')';
                            }
                        }
                    } catch (\Throwable $e) {
                        report($e);
                    }
                }
            });

        if ($emptied) {
            $list = implode(', ', array_slice($emptied, 0, 20)) . (count($emptied) > 20 ? '…' : '');
            User::where('role', 'SUPER_ADMIN')->pluck('id')->each(fn ($id) => Notify::to($id, 'credits',
                count($emptied) . ' đơn vị đã hết credit', $list, '/admin/platform/credits'));
        }

        Log::info('credits.daily', ['renewed' => $renewed, 'emptied' => count($emptied)]);
        $this->info("Renewed {$renewed}, newly empty " . count($emptied));

        return self::SUCCESS;
    }
}

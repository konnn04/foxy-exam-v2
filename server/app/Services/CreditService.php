<?php

namespace App\Services;

use App\Exceptions\InsufficientCredits;
use App\Models\CreditTransaction;
use App\Models\Organization;
use App\Models\OrganizationCredit;
use App\Models\Plan;
use App\Support\Notify;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use InvalidArgumentException;

/**
 * The only writer of organization_credits / credit_transactions. Every change locks the balance row, writes one ledger
 * line with the balance after it, and never lets a balance go below zero. Rules: docs/SYSTEM_GUIDE.md, "Tín dụng".
 */
class CreditService
{
    public const KINDS = ['exam', 'ai'];

    private const LEVELS = ['ok' => 0, 'low' => 1, 'empty' => 2];

    public function __construct(private QuotaService $quota)
    {
    }

    /**
     * Credit cycle: the plan's period (1 month, a 6-month semester, a year) counted from the start of the active
     * subscription (or from the creation of the organization when it has none and falls back to FREE). A one-off plan
     * (period 0: a class pack, the pilot) grants its allowance once for the whole subscription. A new subscription
     * starts a new cycle at once.
     *
     * @return array{key:string,renews_at:?Carbon,plan:Plan}
     */
    public function cycle(Organization $org): array
    {
        $sub = $org->activeSubscription()->with('plan')->first();
        $plan = $sub?->plan ?? $this->quota->getActivePlan($org);
        $anchor = Carbon::parse($sub?->starts_at ?? $org->created_at ?? now());
        $period = $plan->periodMonths();
        if ($period === 0) {
            $n = 0;
            $renews = null;
        } else {
            $n = intdiv(max(0, (int) floor($anchor->diffInMonths(now()))), $period);
            $renews = $anchor->copy()->addMonthsNoOverflow(($n + 1) * $period);
            if ($sub?->ends_at && $sub->ends_at->lt($renews)) {
                $renews = $sub->ends_at->copy();
            }
        }

        return ['key' => ($sub ? 's' . $sub->id : 'free') . ':' . ($period === 1 ? '' : "p{$period}:") . $n, 'renews_at' => $renews, 'plan' => $plan];
    }

    /** The balance row, created with the plan's allowance the first time an organization is seen. */
    public function account(Organization $org): OrganizationCredit
    {
        $row = OrganizationCredit::where('organization_id', $org->id)->first();
        if ($row) {
            return $row;
        }

        try {
            return DB::transaction(function () use ($org) {
                $c = $this->cycle($org);
                $row = OrganizationCredit::create([
                    'organization_id' => $org->id,
                    'exam_credits' => 0,
                    'ai_credits' => 0,
                    'allow_system_ai' => true,
                    'cycle_key' => $c['key'],
                    'renews_at' => $c['renews_at'],
                    'notices' => [],
                ]);
                $this->grantCycle($row, $c, 'grant');

                return $row;
            });
        } catch (UniqueConstraintViolationException) {
            return OrganizationCredit::where('organization_id', $org->id)->firstOrFail();
        }
    }

    /** Runs $fn with the balance row locked, after bringing the row to the current cycle. */
    private function locked(Organization $org, callable $fn): mixed
    {
        $this->account($org);

        return DB::transaction(function () use ($org, $fn) {
            $row = OrganizationCredit::where('organization_id', $org->id)->lockForUpdate()->firstOrFail();
            $this->renewLocked($org, $row);

            return $fn($row);
        });
    }

    /** Resets the balances to the plan's allowance when a new cycle started. True when it renewed. */
    public function renewIfDue(Organization $org): bool
    {
        $before = $this->account($org)->cycle_key;

        return $this->locked($org, fn (OrganizationCredit $row) => $row->cycle_key !== $before);
    }

    private function renewLocked(Organization $org, OrganizationCredit $row): void
    {
        $c = $this->cycle($org);
        if ($row->cycle_key === $c['key']) {
            return;
        }
        $row->cycle_key = $c['key'];
        $row->renews_at = $c['renews_at'];
        $notices = $row->notices ?? [];
        unset($notices['level.exam'], $notices['level.ai']);
        $row->notices = $notices;
        $row->exam_overage = 0;
        $this->grantCycle($row, $c, 'renewal');
    }

    /** Reset (not add): unused allowance and top-ups of the previous cycle expire. */
    private function grantCycle(OrganizationCredit $row, array $c, string $reason): void
    {
        /** @var Plan $plan */
        $plan = $c['plan'];
        $allow = ['exam' => $plan->examAllowance(), 'ai' => $plan->aiAllowance()];
        foreach (self::KINDS as $kind) {
            $row->{$kind . '_allowance'} = $allow[$kind];
            $this->write($row, $kind, $allow[$kind] - (int) $row->{$kind . '_credits'}, $reason, 'plan:' . $plan->name, null, null,
                "{$reason}:{$row->organization_id}:{$c['key']}:{$kind}");
        }
    }

    private function write(OrganizationCredit $row, string $kind, int $delta, string $reason, ?string $ref, ?string $note, ?int $actorId, ?string $idem = null): CreditTransaction
    {
        $col = $kind . '_credits';
        $after = (int) $row->{$col} + $delta;
        if ($after < 0) {
            throw new InsufficientCredits($kind, (int) $row->{$col}, -$delta);
        }
        $row->{$col} = $after;
        $row->save();

        return CreditTransaction::create([
            'organization_id' => $row->organization_id,
            'kind' => $kind,
            'delta' => $delta,
            'balance_after' => $after,
            'reason' => $reason,
            'ref' => $ref ? mb_substr($ref, 0, 80) : null,
            'note' => $note ? mb_substr($note, 0, 255) : null,
            'actor_id' => $actorId,
            'idempotency_key' => $idem,
        ]);
    }

    public function balance(Organization $org, string $kind): int
    {
        return (int) $this->account($org)->{$kind . '_credits'};
    }

    /** Takes $amount credits or throws InsufficientCredits; nothing is written when it throws. */
    public function consume(Organization $org, string $kind, int $amount, string $ref, ?string $note = null): ?CreditTransaction
    {
        $this->assertKind($kind);
        if ($amount <= 0) {
            return null;
        }

        return $this->locked($org, function (OrganizationCredit $row) use ($kind, $amount, $ref, $note) {
            if ((int) $row->{$kind . '_credits'} < $amount) {
                throw new InsufficientCredits($kind, (int) $row->{$kind . '_credits'}, $amount);
            }
            $txn = $this->write($row, $kind, -$amount, 'usage', $ref, $note, Auth::id());
            $this->alertLocked($row);

            return $txn;
        });
    }

    /**
     * One candidate starts one attempt: one exam credit. With the balance at 0 a plan that has an overage price lets
     * the attempt go on and counts it as overage (billed at the end of the cycle); any other plan refuses it.
     *
     * @return array{overage:bool}
     */
    public function takeAttempt(Organization $org, string $ref, ?string $note = null): array
    {
        return $this->locked($org, function (OrganizationCredit $row) use ($org, $ref, $note) {
            if ((int) $row->exam_credits >= 1) {
                $this->write($row, 'exam', -1, 'usage', $ref, $note, Auth::id());
                $this->alertLocked($row);

                return ['overage' => false];
            }
            if (!$this->cycle($org)['plan']->allowsOverage()) {
                throw new InsufficientCredits('exam', 0, 1);
            }
            $row->exam_overage = (int) $row->exam_overage + 1;
            $this->write($row, 'exam', 0, 'overage', $ref, $note, Auth::id());

            return ['overage' => true];
        });
    }

    /** Can a new attempt start now (a credit left, or the plan bills overage)? */
    public function canStartAttempt(Organization $org): bool
    {
        return $this->balance($org, 'exam') > 0 || $this->cycle($org)['plan']->allowsOverage();
    }

    /** Gives back a usage line once (a second call is a no-op). */
    public function refund(CreditTransaction $usage, string $note): void
    {
        if ($usage->delta >= 0) {
            return;
        }
        $org = Organization::findOrFail($usage->organization_id);
        try {
            $this->locked($org, fn (OrganizationCredit $row) => $this->write($row, $usage->kind, -$usage->delta, 'refund', 'txn:' . $usage->id, $note, Auth::id(), 'refund:' . $usage->id));
        } catch (UniqueConstraintViolationException) {
            // already refunded
        }
    }

    /** Platform top-up (positive) or correction (either sign). */
    public function adjust(Organization $org, string $kind, int $delta, string $reason, string $note, ?int $actorId): CreditTransaction
    {
        $this->assertKind($kind);
        if (!in_array($reason, ['topup', 'adjust'], true) || $delta === 0 || ($reason === 'topup' && $delta < 0)) {
            throw new InvalidArgumentException('Số credit không hợp lệ.');
        }

        return $this->locked($org, function (OrganizationCredit $row) use ($kind, $delta, $reason, $note, $actorId) {
            $txn = $this->write($row, $kind, $delta, $reason, null, $note, $actorId);
            if ($delta > 0) {
                $row->last_topup_at = now();
                $row->save();
            }
            $this->alertLocked($row);

            return $txn;
        });
    }

    /**
     * A plan's allowances were edited: every organization in a cycle of that plan gets the new allowance now, and its
     * balance moves by the same difference (never below zero), instead of waiting for the next renewal.
     * Returns how many organizations changed.
     */
    public function applyPlan(Plan $plan, ?int $actorId = null): int
    {
        $changed = 0;
        foreach (OrganizationCredit::pluck('organization_id') as $orgId) {
            $org = Organization::find($orgId);
            if (!$org || $this->cycle($org)['plan']->id !== $plan->id) {
                continue;
            }
            $this->locked($org, function (OrganizationCredit $row) use ($plan, $actorId, &$changed) {
                $allow = ['exam' => $plan->examAllowance(), 'ai' => $plan->aiAllowance()];
                $touched = false;
                foreach (self::KINDS as $kind) {
                    $old = (int) $row->{$kind . '_allowance'};
                    if ($old === $allow[$kind]) {
                        continue;
                    }
                    $touched = true;
                    $row->{$kind . '_allowance'} = $allow[$kind];
                    $delta = max(-(int) $row->{$kind . '_credits'}, $allow[$kind] - $old);
                    $delta !== 0
                        ? $this->write($row, $kind, $delta, 'plan_change', 'plan:' . $plan->name, "Hạn mức {$old} → {$allow[$kind]}", $actorId)
                        : $row->save();
                }
                if ($touched) {
                    $changed++;
                    $this->alertLocked($row);
                }
            });
        }

        return $changed;
    }

    public function setAllowSystemAi(Organization $org, bool $allow): void
    {
        $this->locked($org, function (OrganizationCredit $row) use ($allow) {
            $row->allow_system_ai = $allow;
            $row->save();
        });
    }

    public function allowsSystemAi(Organization $org): bool
    {
        return (bool) $this->account($org)->allow_system_ai;
    }

    public static function level(int $balance, int $allowance): string
    {
        if ($balance <= 0) {
            return 'empty';
        }

        return $allowance > 0 && $balance < $allowance * 0.2 ? 'low' : 'ok';
    }

    /** Re-evaluates the low / empty warnings (the daily command and every change call it). */
    public function checkAlerts(Organization $org): void
    {
        $this->locked($org, fn (OrganizationCredit $row) => $this->alertLocked($row));
    }

    /**
     * Staff are told once when a balance falls below 20% of the cycle's allowance and once when it reaches 0.
     * Going back up (renewal, top-up) re-arms the warning.
     */
    private function alertLocked(OrganizationCredit $row): void
    {
        $notices = $row->notices ?? [];
        $changed = false;
        foreach (self::KINDS as $kind) {
            $level = self::level((int) $row->{$kind . '_credits'}, (int) $row->{$kind . '_allowance'});
            $prev = $notices["level.{$kind}"] ?? 'ok';
            if (self::LEVELS[$level] > self::LEVELS[$prev]) {
                $label = $kind === 'exam' ? 'credit thi' : 'credit AI';
                $balance = (int) $row->{$kind . '_credits'};
                Notify::staff(
                    $row->organization_id,
                    'credits',
                    $level === 'empty' ? "Đã hết {$label}" : "Sắp hết {$label}",
                    $level === 'empty'
                        ? ($kind === 'exam' ? 'Thí sinh không thể bắt đầu lượt thi mới cho tới khi được nạp thêm hoặc gia hạn gói (gói có giá vượt gói vẫn cho thi và tính phí vượt).' : 'Không thể tạo câu hỏi bằng AI hệ thống cho tới khi được nạp thêm hoặc gia hạn gói.')
                        : "Còn {$balance} {$label}, dưới 20% hạn mức của chu kỳ.",
                    '/admin/saas-plans',
                );
            }
            if ($level !== $prev) {
                $notices["level.{$kind}"] = $level;
                $changed = true;
            }
        }
        if ($changed) {
            $row->notices = $notices;
            $row->save();
        }
    }

    /** Marks a one-off notice (expiry reminders, platform summaries). False when it was already marked. */
    public function markNotice(Organization $org, string $key, string $value): bool
    {
        return $this->locked($org, function (OrganizationCredit $row) use ($key, $value) {
            $notices = $row->notices ?? [];
            if (($notices[$key] ?? null) === $value) {
                return false;
            }
            $notices[$key] = $value;
            $row->notices = $notices;
            $row->save();

            return true;
        });
    }

    private function assertKind(string $kind): void
    {
        if (!in_array($kind, self::KINDS, true)) {
            throw new InvalidArgumentException("Unknown credit kind {$kind}");
        }
    }
}

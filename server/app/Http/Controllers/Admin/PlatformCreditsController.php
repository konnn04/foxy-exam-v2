<?php

namespace App\Http\Controllers\Admin;

use App\Exceptions\InsufficientCredits;
use App\Http\Controllers\Controller;
use App\Models\CreditTransaction;
use App\Models\Organization;
use App\Models\Plan;
use App\Models\Subscription;
use App\Services\CreditService;
use App\Support\Audit;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Inertia\Inertia;

/** /admin/platform/credits ("Tài khoản & tín dụng"): balances, top-ups, plan changes and ledgers of every organization. */
class PlatformCreditsController extends Controller
{
    public function __construct(private CreditService $credits)
    {
    }

    private function org(int $id): Organization
    {
        $org = Organization::findOrFail($id);
        abort_if($org->code === 'ROOT' || $org->id === 1, 422, 'Tổ chức nền tảng không dùng credit.');

        return $org;
    }

    public function index(Request $request)
    {
        $user = PlatformAiController::authorizePlatform();
        $q = trim((string) $request->query('q', ''));
        $like = '%' . addcslashes($q, '%_' . chr(92)) . '%';
        $plan = strtoupper((string) $request->query('plan', ''));
        $balance = (string) $request->query('balance', '');
        $per = min(50, max(5, (int) $request->query('per', 20)));

        $page = Organization::where('code', '!=', 'ROOT')->where('id', '!=', 1)
            ->with(['activeSubscription.plan', 'credit'])
            ->when($q !== '', fn ($w) => $w->where(fn ($x) => $x->where('name', 'like', $like)->orWhere('code', 'like', $like)))
            ->when($plan !== '', fn ($w) => $plan === 'FREE'
                ? $w->where(fn ($x) => $x->whereDoesntHave('activeSubscription')->orWhereHas('activeSubscription.plan', fn ($p) => $p->where('name', 'FREE')))
                : $w->whereHas('activeSubscription.plan', fn ($p) => $p->where('name', $plan)))
            ->when($balance === 'empty', fn ($w) => $w->whereHas('credit', fn ($c) => $c->where('exam_credits', 0)->orWhere('ai_credits', 0)))
            ->when($balance === 'low', fn ($w) => $w->whereHas('credit', fn ($c) => $c->whereRaw('exam_credits * 5 < exam_allowance')->orWhereRaw('ai_credits * 5 < ai_allowance')))
            ->orderBy('name')
            ->paginate($per)
            ->withQueryString();

        return Inertia::render('Admin/Platform/Credits', [
            'user' => $user,
            'teams' => [],
            'plans' => Plan::orderBy('price')->get()->map(fn ($p) => ['id' => $p->id, 'name' => $p->name, 'display_name' => $p->display_name, 'exam' => $p->examAllowance(), 'ai' => $p->aiAllowance()]),
            'organizations' => $page->getCollection()->map(fn ($o) => $this->row($o))->values(),
            'listMeta' => [
                'total' => $page->total(), 'page' => $page->currentPage(), 'last_page' => $page->lastPage(), 'per_page' => $page->perPage(),
                'filters' => ['q' => $q, 'plan' => $plan, 'balance' => $balance],
            ],
        ]);
    }

    private function row(Organization $o): array
    {
        $c = $o->credit ?? $this->credits->account($o);
        $sub = $o->activeSubscription;

        return [
            'id' => $o->id,
            'name' => $o->name,
            'code' => $o->code,
            'status' => $o->status,
            'plan' => $sub?->plan?->name ?? 'FREE',
            'plan_name' => $sub?->plan?->display_name ?? 'FREE',
            'subscription_status' => $sub?->status ?? 'NONE',
            'ends_at' => $sub?->ends_at?->toIso8601String(),
            'exam_credits' => $c->exam_credits,
            'exam_overage' => (int) $c->exam_overage,
            'ai_credits' => $c->ai_credits,
            'exam_allowance' => $c->exam_allowance,
            'ai_allowance' => $c->ai_allowance,
            'renews_at' => $c->renews_at?->toIso8601String(),
            'last_topup_at' => $c->last_topup_at?->toIso8601String(),
            'allow_system_ai' => (bool) $c->allow_system_ai,
        ];
    }

    /** Ledger of one organization, newest first, paged. */
    public static function ledger(int $orgId, int $per = 20, string $pageName = 'page'): array
    {
        $page = CreditTransaction::where('organization_id', $orgId)->with('actor:id,name,username')->orderByDesc('id')->paginate($per, ['*'], $pageName);

        return [
            'data' => $page->getCollection()->map(fn (CreditTransaction $t) => [
                'id' => $t->id,
                'kind' => $t->kind,
                'delta' => $t->delta,
                'balance_after' => $t->balance_after,
                'reason' => $t->reason,
                'ref' => $t->ref,
                'note' => $t->note,
                'actor' => $t->actor?->name ?? $t->actor?->username,
                'created_at' => $t->created_at?->toIso8601String(),
            ])->values(),
            'current_page' => $page->currentPage(),
            'last_page' => $page->lastPage(),
            'total' => $page->total(),
        ];
    }

    public function show(int $id)
    {
        PlatformAiController::authorizePlatform();
        $org = $this->org($id)->load(['activeSubscription.plan', 'credit']);

        return response()->json(['organization' => $this->row($org), 'ledger' => self::ledger($org->id)]);
    }

    public function adjust(Request $request, int $id)
    {
        PlatformAiController::authorizePlatform();
        $org = $this->org($id);
        $v = $request->validate([
            'kind' => ['required', 'in:exam,ai'],
            'reason' => ['required', 'in:topup,adjust'],
            'amount' => ['required', 'integer', 'not_in:0', 'min:-100000', 'max:100000'],
            'note' => ['required', 'string', 'max:255'],
        ], ['amount.not_in' => 'Số credit phải khác 0.']);
        if ($v['reason'] === 'topup' && $v['amount'] < 0) {
            return response()->json(['message' => 'Nạp thêm phải là số dương. Dùng "Điều chỉnh" để trừ.', 'errors' => ['amount' => ['Nạp thêm phải là số dương.']]], 422);
        }

        try {
            $txn = $this->credits->adjust($org, $v['kind'], (int) $v['amount'], $v['reason'], $v['note'], Auth::id());
        } catch (InsufficientCredits $e) {
            return response()->json(['message' => "Không thể trừ quá số dư hiện có ({$e->balance}).", 'errors' => ['amount' => ["Số dư hiện có: {$e->balance}."]]], 422);
        }
        Audit::record('credits.' . $v['reason'], ($v['reason'] === 'topup' ? 'Nạp ' : 'Điều chỉnh ') . sprintf('%+d', $v['amount']) . ' credit ' . ($v['kind'] === 'exam' ? 'thi' : 'AI') . " cho {$org->code}", 'organization', $org->id,
            ['kind' => $v['kind'], 'delta' => (int) $v['amount'], 'balance_after' => $txn->balance_after, 'note' => $v['note']]);

        return $this->show($org->id);
    }

    public function systemAi(Request $request, int $id)
    {
        PlatformAiController::authorizePlatform();
        $org = $this->org($id);
        $v = $request->validate(['allow' => ['required', 'boolean']]);
        $this->credits->setAllowSystemAi($org, (bool) $v['allow']);
        Audit::record('credits.system_ai', ($v['allow'] ? 'Mở' : 'Khoá') . " AI hệ thống cho {$org->code}", 'organization', $org->id);

        return $this->show($org->id);
    }

    /** Change plan and/or start a new period: the old subscription is closed and the new one grants a fresh allowance. */
    public function plan(Request $request, int $id)
    {
        PlatformAiController::authorizePlatform();
        $org = $this->org($id);
        $v = $request->validate([
            'plan_id' => ['required', 'integer', 'exists:plans,id'],
            'months' => ['required', 'integer', 'in:0,1,3,6,12,24'],
        ]);
        $plan = Plan::findOrFail($v['plan_id']);

        DB::transaction(function () use ($org, $plan, $v) {
            Subscription::where('organization_id', $org->id)->whereIn('status', ['ACTIVE', 'TRIAL'])
                ->update(['status' => 'CANCELLED', 'ends_at' => now(), 'updated_at' => now()]);
            Subscription::create([
                'organization_id' => $org->id,
                'plan_id' => $plan->id,
                'starts_at' => now(),
                'ends_at' => $v['months'] > 0 ? now()->addMonthsNoOverflow((int) $v['months']) : null,
                'status' => 'ACTIVE',
            ]);
        });
        $this->credits->renewIfDue($org->fresh());
        Audit::record('credits.plan', "Gói {$plan->name} cho {$org->code}" . ($v['months'] ? " ({$v['months']} tháng)" : ' (không thời hạn)'), 'organization', $org->id, ['plan' => $plan->name, 'months' => (int) $v['months']]);

        return $this->show($org->id);
    }
}

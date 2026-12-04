import React, { useState } from 'react';
import { router } from '@inertiajs/react';
import { Coins, Loader2, Settings2 } from 'lucide-react';
import AdminLayout from '@/layouts/AdminLayout';
import { type TeamItem } from '@/components/team-switcher';
import { Field, FxButton, FxInput, FxSelect, IconButton, Meter, Modal, PageHeader, Panel, PanelTitle, Pill, Segmented, Switch } from '@/components/foxy/ui';
import { FxList, NameCell, useServerQuery } from '@/components/foxy/fx-list';
import { CreditLedger } from '@/components/foxy/credit-ledger';
import { useDialog } from '@/components/foxy/dialogs';
import { PLAN_TONE } from '@/components/foxy/domain';
import { headers, readJson } from '@/components/foxy/ai-shared';
import { formatDate } from '@/lib/datetime';
import type { LedgerPage } from '@/types/admin';
import type { ListMeta } from '@/components/admin/tabs/organizations-tab';
import { cn } from '@/lib/utils';

interface OrgRow {
  id: number;
  name: string;
  code: string;
  status: string;
  plan: string;
  plan_name: string;
  subscription_status: string;
  ends_at: string | null;
  exam_credits: number;
  ai_credits: number;
  exam_allowance: number;
  ai_allowance: number;
  renews_at: string | null;
  last_topup_at: string | null;
  allow_system_ai: boolean;
}
interface PlanOption {
  id: number;
  name: string;
  display_name: string;
  exam: number;
  ai: number;
}

function Balance({ value, allowance }: { value: number; allowance: number }) {
  const low = value === 0 || (allowance > 0 && value < allowance * 0.2);
  return (
    <div className="flex flex-col gap-1 pr-3">
      <span className={cn('font-mono text-[13px] tabular-nums', low && 'text-danger-fg')}>
        {value.toLocaleString('vi-VN')} <span className="text-muted-foreground">/ {allowance.toLocaleString('vi-VN')}</span>
      </span>
      <Meter value={allowance ? Math.min(100, (value / allowance) * 100) : 0} />
    </div>
  );
}

const SUB_STATUS: Record<string, string> = { ACTIVE: 'Đang hoạt động', TRIAL: 'Dùng thử', NONE: 'Không có gói (FREE)' };

/** "Tài khoản & tín dụng": every organization's plan, subscription and credit balances, with top-ups and ledgers. */
export default function PlatformCredits({ user, teams, organizations, plans, listMeta }: { user: any; teams: TeamItem[]; organizations: OrgRow[]; plans: PlanOption[]; listMeta: ListMeta }) {
  const onQuery = useServerQuery(['organizations', 'listMeta']);
  const [managing, setManaging] = useState<OrgRow | null>(null);

  return (
    <AdminLayout user={user} teams={teams} currentTab="credits" title="Tài khoản & tín dụng" breadcrumbs={[{ label: 'Quản trị nền tảng' }, { label: 'Tài khoản & tín dụng' }]}>
      <div className="flex flex-col gap-5">
        <PageHeader
          title="Tài khoản & tín dụng"
          desc="Gói, hạn dùng và số dư credit thi / credit AI của từng đơn vị. Credit được cấp lại theo gói mỗi chu kỳ một tháng; nạp thêm và điều chỉnh đều được ghi sổ và lịch sử thao tác."
        />
        <FxList
          rows={organizations}
          minWidth={980}
          searchText={(o) => `${o.name} ${o.code}`}
          searchPlaceholder="Tìm theo tên hoặc mã đơn vị…"
          server={{ total: listMeta.total, page: listMeta.page, lastPage: listMeta.last_page, perPage: listMeta.per_page, values: listMeta.filters, onQuery }}
          filters={[
            { key: 'plan', label: 'Gói dịch vụ', options: plans.map((p) => ({ value: p.name, label: p.display_name })) },
            {
              key: 'balance',
              label: 'Số dư',
              options: [
                { value: 'low', label: 'Dưới 20%' },
                { value: 'empty', label: 'Đã hết' },
              ],
            },
          ]}
          onRowClick={setManaging}
          empty={{ icon: Coins, title: 'Không có đơn vị phù hợp' }}
          columns={[
            { key: 'org', label: 'Đơn vị', width: 'minmax(200px,2fr)', render: (o) => <NameCell code={o.code} name={o.name} sub={o.code} /> },
            {
              key: 'plan',
              label: 'Gói & hạn dùng',
              width: 'minmax(150px,1.2fr)',
              render: (o) => (
                <div className="flex min-w-0 flex-col gap-0.5">
                  <Pill tone={PLAN_TONE[o.plan] ?? 'neutral'}>{o.plan}</Pill>
                  <span className="truncate text-xs text-muted-foreground">{o.ends_at ? `Hết hạn ${formatDate(o.ends_at)}` : SUB_STATUS[o.subscription_status] ?? o.subscription_status}</span>
                </div>
              ),
            },
            { key: 'exam', label: 'Credit thi', width: 'minmax(120px,1fr)', render: (o) => <Balance value={o.exam_credits} allowance={o.exam_allowance} /> },
            { key: 'ai', label: 'Credit AI', width: 'minmax(120px,1fr)', render: (o) => <Balance value={o.ai_credits} allowance={o.ai_allowance} /> },
            { key: 'sys', label: 'AI hệ thống', width: '96px', render: (o) => <Pill tone={o.allow_system_ai ? 'success' : 'outline'}>{o.allow_system_ai ? 'Cho phép' : 'Khoá'}</Pill> },
            { key: 'topup', label: 'Nạp gần nhất', width: '104px', hideOnMobile: true, render: (o) => <span className="font-mono text-xs text-muted-foreground">{o.last_topup_at ? formatDate(o.last_topup_at) : '—'}</span> },
          ]}
          actionsWidth="48px"
          actions={(o) => <IconButton icon={Settings2} label="Quản lý" onClick={() => setManaging(o)} />}
        />
      </div>
      {managing && <ManageOrg org={managing} plans={plans} onClose={() => setManaging(null)} />}
    </AdminLayout>
  );
}

function ManageOrg({ org: initial, plans, onClose }: { org: OrgRow; plans: PlanOption[]; onClose: () => void }) {
  const dialog = useDialog();
  const [org, setOrg] = useState<OrgRow>(initial);
  const [ledger, setLedger] = useState<LedgerPage | null>(null);
  const [kind, setKind] = useState<'exam' | 'ai'>('ai');
  const [reason, setReason] = useState<'topup' | 'adjust'>('topup');
  const [amount, setAmount] = useState(10);
  const [note, setNote] = useState('');
  const [planId, setPlanId] = useState<number>(plans.find((p) => p.name === initial.plan)?.id ?? plans[0]?.id);
  const [months, setMonths] = useState(1);
  const [busy, setBusy] = useState<null | 'adjust' | 'plan' | 'ai' | 'ledger'>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [changed, setChanged] = useState(false);

  const apply = (d: { organization: OrgRow; ledger: LedgerPage }) => {
    setOrg(d.organization);
    setLedger(d.ledger);
  };

  const load = async (page = 1) => {
    setBusy('ledger');
    try {
      apply(await readJson(await fetch(`/admin/platform/credits/${org.id}?page=${page}`, { credentials: 'same-origin', headers: headers(false) })));
    } finally {
      setBusy(null);
    }
  };
  React.useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const post = async (what: 'adjust' | 'plan' | 'ai', url: string, body: object, ok: string) => {
    setBusy(what);
    setErrors({});
    try {
      const res = await fetch(url, { method: 'POST', credentials: 'same-origin', headers: headers(), body: JSON.stringify(body) });
      if (res.status === 422) {
        const b = await res.json().catch(() => ({}));
        setErrors(Object.fromEntries(Object.entries((b.errors ?? {}) as Record<string, string[]>).map(([k, v]) => [k, v[0]])));
        dialog.toast.error(b.message || 'Dữ liệu chưa hợp lệ');
        return;
      }
      apply(await readJson(res));
      setChanged(true);
      dialog.toast.success(ok);
    } catch (e) {
      dialog.toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const close = () => {
    if (changed) router.reload({ only: ['organizations', 'listMeta'] });
    onClose();
  };

  const changePlan = async () => {
    const plan = plans.find((p) => p.id === planId);
    const ok = await dialog.confirm({
      title: `Đổi sang gói ${plan?.display_name} cho ${org.name}?`,
      text: `Gói hiện tại kết thúc ngay. Số dư được đặt lại theo gói mới: ${plan?.exam} credit thi, ${plan?.ai} credit AI.`,
      confirmLabel: 'Áp dụng',
    });
    if (ok) post('plan', `/admin/platform/credits/${org.id}/plan`, { plan_id: planId, months }, 'Đã đổi gói và cấp credit mới');
  };

  return (
    <Modal open onClose={close} width={900} title={org.name} desc={`${org.code} · Gói ${org.plan_name}${org.ends_at ? ` · hết hạn ${formatDate(org.ends_at)}` : ''}${org.renews_at ? ` · cấp lại credit ${formatDate(org.renews_at)}` : ''}`}>
      <div className="grid gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-3">
        <div className="flex flex-col gap-2 bg-card px-4 py-3">
          <span className="text-xs text-muted-foreground">Credit thi</span>
          <Balance value={org.exam_credits} allowance={org.exam_allowance} />
        </div>
        <div className="flex flex-col gap-2 bg-card px-4 py-3">
          <span className="text-xs text-muted-foreground">Credit AI</span>
          <Balance value={org.ai_credits} allowance={org.ai_allowance} />
        </div>
        <div className="flex items-center gap-3 bg-card px-4 py-3">
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-medium">Cho dùng AI hệ thống</div>
            <div className="text-xs text-muted-foreground">Khi đơn vị chưa có khoá riêng</div>
          </div>
          {busy === 'ai' ? <Loader2 className="size-4 animate-spin" /> : <Switch checked={org.allow_system_ai} onChange={(v) => post('ai', `/admin/platform/credits/${org.id}/system-ai`, { allow: v }, v ? 'Đã mở AI hệ thống' : 'Đã khoá AI hệ thống')} label="Cho dùng AI hệ thống" />}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel className="flex flex-col gap-3">
          <PanelTitle title="Nạp / điều chỉnh credit" desc="Điều chỉnh có thể âm nhưng không làm số dư dưới 0. Mọi thay đổi được ghi sổ." />
          <div className="grid grid-cols-2 gap-3">
            <Segmented stretch value={kind} onChange={setKind} options={[{ value: 'exam', label: 'Credit thi' }, { value: 'ai', label: 'Credit AI' }]} />
            <Segmented stretch value={reason} onChange={setReason} options={[{ value: 'topup', label: 'Nạp thêm' }, { value: 'adjust', label: 'Điều chỉnh' }]} />
          </div>
          <Field label="Số credit" error={errors.amount} hint={reason === 'adjust' ? 'Nhập số âm để trừ.' : undefined}>
            <FxInput type="number" value={amount} onChange={(e) => setAmount(Math.trunc(Number(e.target.value) || 0))} />
          </Field>
          <Field label="Ghi chú" error={errors.note} hint="Ví dụ: số hợp đồng, hoá đơn, lý do bù.">
            <FxInput value={note} maxLength={255} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <FxButton variant="primary" icon={busy === 'adjust' ? Loader2 : Coins} disabled={!!busy || !amount || !note.trim()} onClick={() => post('adjust', `/admin/platform/credits/${org.id}/adjust`, { kind, reason, amount, note }, 'Đã ghi nhận credit')}>
            {reason === 'topup' ? 'Nạp credit' : 'Điều chỉnh'}
          </FxButton>
        </Panel>

        <Panel className="flex flex-col gap-3">
          <PanelTitle title="Đổi gói / gia hạn" desc="Tạo kỳ đăng ký mới từ hôm nay; số dư được đặt lại theo hạn mức của gói." />
          <Field label="Gói" error={errors.plan_id}>
            <FxSelect value={planId} onChange={(e) => setPlanId(Number(e.target.value))}>
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.display_name} · {p.exam} credit thi · {p.ai} credit AI
                </option>
              ))}
            </FxSelect>
          </Field>
          <Field label="Thời hạn" error={errors.months}>
            <FxSelect value={months} onChange={(e) => setMonths(Number(e.target.value))}>
              {[1, 3, 6, 12, 24].map((m) => (
                <option key={m} value={m}>
                  {m} tháng
                </option>
              ))}
              <option value={0}>Không thời hạn</option>
            </FxSelect>
          </Field>
          <FxButton icon={busy === 'plan' ? Loader2 : undefined} disabled={!!busy} onClick={changePlan}>
            Áp dụng gói
          </FxButton>
        </Panel>
      </div>

      <div className="flex flex-col gap-2">
        <div className="text-[13px] font-medium">Sổ giao dịch credit</div>
        {ledger ? <CreditLedger ledger={ledger} onPage={load} /> : <Loader2 className="size-4 animate-spin text-muted-foreground" />}
      </div>
    </Modal>
  );
}

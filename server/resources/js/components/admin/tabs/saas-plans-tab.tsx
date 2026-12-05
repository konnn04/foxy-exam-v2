import React, { useState } from 'react';
import { router } from '@inertiajs/react';
import { Check, CreditCard, Pencil, Plus, Trash2, X } from 'lucide-react';
import type { PlanItem } from '@/types/admin';
import { Field, FxButton, FxInput, FxSelect, IconButton, Meter, Modal, PageHeader, Panel, PanelTitle, Pill, Segmented, ToggleList } from '@/components/foxy/ui';
import { useDialog } from '@/components/foxy/dialogs';
import { BillingTab } from './billing-tab';
import type { InvoiceItem, InvoiceOrg, OrgCredits } from '@/types/admin';
import { Combobox } from '@/components/foxy/combobox';
import { CreditLedger, CreditUsage } from '@/components/foxy/credit-ledger';
import { formatDate } from '@/lib/datetime';
import { cn } from '@/lib/utils';

interface Quota {
  plan_name: string;
  exams_used: number;
  exams_limit: number;
  students_limit: number;
  has_ai: boolean;
  has_code_replay?: boolean;
}

interface SaasPlansTabProps {
  plans: PlanItem[];
  /** Platform context only (server capability `managePlans`). Everyone else gets a read-only quota view. */
  canManage: boolean;
  myOrgQuota?: Quota;
  currentOrgPlan?: string;
  invoices?: InvoiceItem[];
  invoiceOrgs?: InvoiceOrg[];
  isSuperAdmin?: boolean;
  credits?: OrgCredits;
}

const money = (n: number) => (Number(n) === 0 ? '0 đ' : `${Number(n).toLocaleString('vi-VN')} đ`);
const PERIODS = [
  { value: 0, label: 'Một lần (theo lớp, thí điểm)' },
  { value: 1, label: '1 tháng' },
  { value: 6, label: 'Học kỳ (6 tháng)' },
  { value: 12, label: '12 tháng' },
];
const TIERS = [
  { value: 'pilot', label: 'Thí điểm' },
  { value: 'class', label: 'Theo lớp' },
  { value: 'semester', label: 'Học kỳ' },
  { value: 'onprem', label: 'Tại chỗ' },
];
const periodLabel = (p: Pick<PlanItem, 'tier' | 'period_months'>) =>
  p.tier === 'class' ? 'lớp' : p.period_months === 0 ? 'gói' : p.period_months === 6 ? 'học kỳ' : p.period_months === 12 ? 'năm' : p.period_months === 1 ? 'tháng' : `${p.period_months} tháng`;
type PlanForm = {
  name: string;
  display_name: string;
  price: number;
  max_exams_per_month: number;
  period_months: number;
  tier: PlanItem['tier'];
  overage_price: number | null;
  setup_fee: number | null;
  exam_credits_per_cycle: number | null;
  ai_credits_per_cycle: number | null;
  max_students_per_exam: number;
  storage_limit_gb: number;
  has_ai_proctoring: boolean;
  has_code_replay: boolean;
  is_active: boolean;
};
const EMPTY: PlanForm = { name: '', display_name: '', price: 18000000, max_exams_per_month: 9999, period_months: 6, tier: 'semester', overage_price: 9000, setup_fee: null, exam_credits_per_cycle: 2000, ai_credits_per_cycle: 100, max_students_per_exam: 100, storage_limit_gb: 25, has_ai_proctoring: true, has_code_replay: true, is_active: true };
const optionalInt = (v: string) => (v.trim() === '' ? null : Math.max(0, Math.floor(Number(v) || 0)));
const examAllowance = (p: Pick<PlanItem, 'exam_credits_per_cycle' | 'max_exams_per_month'>) => p.exam_credits_per_cycle ?? p.max_exams_per_month;
const aiAllowance = (p: Pick<PlanItem, 'ai_credits_per_cycle' | 'name'>) => p.ai_credits_per_cycle ?? (p.name === 'FREE' ? 5 : 30);

export function SaasPlansTab(props: SaasPlansTabProps) {
  return props.canManage ? <PlatformPlans {...props} /> : <OrganizationQuota {...props} />;
}

/* ------------------------------------------------------------ platform: manage plans + invoices */

function PlatformPlans({ plans, invoices = [], invoiceOrgs = [], isSuperAdmin }: SaasPlansTabProps) {
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  const dialog = useDialog();
  const [view, setView] = useState<'plans' | 'invoices'>('plans');
  const [editing, setEditing] = useState<PlanItem | 'new' | null>(null);
  const [form, setForm] = useState<PlanForm>(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [processing, setProcessing] = useState(false);

  const open = (plan: PlanItem | 'new') => {
    setErrors({});
    setForm(
      plan === 'new'
        ? EMPTY
        : {
            name: plan.name,
            display_name: plan.display_name,
            price: plan.price,
            max_exams_per_month: plan.max_exams_per_month,
            period_months: plan.period_months ?? 1,
            tier: plan.tier ?? 'semester',
            overage_price: plan.overage_price ?? null,
            setup_fee: plan.setup_fee ?? null,
            exam_credits_per_cycle: plan.exam_credits_per_cycle ?? null,
            ai_credits_per_cycle: plan.ai_credits_per_cycle ?? null,
            max_students_per_exam: plan.max_students_per_exam,
            storage_limit_gb: plan.storage_limit_gb,
            has_ai_proctoring: plan.has_ai_proctoring,
            has_code_replay: plan.has_code_replay,
            is_active: plan.is_active !== false,
          },
    );
    setEditing(plan);
  };

  const save = () => {
    setProcessing(true);
    const url = editing === 'new' ? '/admin/plans' : `/admin/plans/${(editing as PlanItem).id}/update`;
    router.post(url, form, {
      preserveScroll: true,
      onError: setErrors,
      onSuccess: () => {
        setEditing(null);
        dialog.toast.success(editing === 'new' ? 'Đã tạo gói cước' : 'Đã cập nhật gói cước');
      },
      onFinish: () => setProcessing(false),
    });
  };

  const remove = async (plan: PlanItem) => {
    const ok = await dialog.confirm({
      title: `Xóa gói “${plan.display_name}”?`,
      text: 'Tổ chức đang dùng gói phải được chuyển sang gói khác trước. Gói từng có người thuê sẽ được chuyển sang ngừng bán thay vì xóa.',
      tone: 'danger',
      confirmLabel: 'Xóa gói',
    });
    if (ok) router.post(`/admin/plans/${plan.id}/delete`, {}, { preserveScroll: true });
  };

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Gói dịch vụ"
        desc="Cấu hình gói SaaS cho các tổ chức thuê nền tảng và theo dõi hóa đơn."
        actions={
          <>
            <Segmented
              value={view}
              onChange={setView}
              options={[
                { value: 'plans', label: `Gói dịch vụ (${plans.length})` },
                { value: 'invoices', label: `Hóa đơn (${invoices.length})` },
              ]}
            />
            {view === 'plans' ? (
              <FxButton variant="primary" icon={Plus} onClick={() => open('new')}>
                Thêm gói
              </FxButton>
            ) : (
              <FxButton variant="primary" icon={Plus} onClick={() => setInvoiceOpen(true)}>
                Tạo hóa đơn
              </FxButton>
            )}
          </>
        }
      />

      {view === 'invoices' ? (
        <BillingTab invoices={invoices} isSuperAdmin={!!isSuperAdmin} />
      ) : (
        <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(300px,1fr))' }}>
          {plans.map((p) => (
            <Panel key={p.id} className="flex flex-col gap-4">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <div className="font-mono text-xs text-muted-foreground">{p.name}</div>
                  <div className="mt-0.5 font-semibold">{p.display_name}</div>
                  {p.is_active === false && (
                    <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                      <span className="rounded border px-1.5 py-0.5">Ngừng bán</span>
                      <button type="button" className="text-primary underline-offset-2 hover:underline" onClick={() => router.post(`/admin/plans/${p.id}/activate`, {}, { preserveScroll: true })}>
                        Mở bán lại
                      </button>
                    </div>
                  )}
                </div>
                <IconButton icon={Pencil} label="Sửa" onClick={() => open(p)} />
                {p.name !== 'FREE' && <IconButton icon={Trash2} label="Xóa" danger onClick={() => remove(p)} />}
              </div>
              <div className="flex items-baseline gap-1.5">
                <span className="text-2xl font-bold tabular-nums">{money(p.price)}</span>
                <span className="text-xs text-muted-foreground">/ {periodLabel(p)}</span>
              </div>
              <PlanFacts plan={p} />
            </Panel>
          ))}
        </div>
      )}

      <Modal
        open={editing !== null}
        onClose={() => setEditing(null)}
        width={640}
        title={editing === 'new' ? 'Thêm gói cước' : 'Sửa gói cước'}
        desc="Thay đổi áp dụng cho các tổ chức dùng gói từ chu kỳ kế tiếp."
        footer={
          <>
            <FxButton onClick={() => setEditing(null)}>Hủy</FxButton>
            <FxButton variant="primary" disabled={processing} onClick={save}>
              {editing === 'new' ? 'Tạo gói' : 'Lưu thay đổi'}
            </FxButton>
          </>
        }
      >
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-3">
          <Field label="Mã gói" error={errors.name}>
            <FxInput mono value={form.name} disabled={editing !== 'new'} placeholder="SEM_S" onChange={(e) => setForm({ ...form, name: e.target.value.toUpperCase() })} />
          </Field>
          <Field label="Tên hiển thị" error={errors.display_name}>
            <FxInput value={form.display_name} onChange={(e) => setForm({ ...form, display_name: e.target.value })} />
          </Field>
        </div>
        <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(160px,1fr))' }}>
          <Field label={`Giá / ${periodLabel(form)}`} error={errors.price}>
            <FxInput type="number" min={0} suffix="đ" value={form.price} onChange={(e) => setForm({ ...form, price: Number(e.target.value) })} />
          </Field>
          <Field label="Kỳ hạn" error={errors.period_months}>
            <FxSelect value={form.period_months} onChange={(e) => setForm({ ...form, period_months: Number(e.target.value) })}>
              {PERIODS.map((x) => (
                <option key={x.value} value={x.value}>
                  {x.label}
                </option>
              ))}
            </FxSelect>
          </Field>
          <Field label="Nhóm trên trang Bảng giá" error={errors.tier}>
            <FxSelect value={form.tier} onChange={(e) => setForm({ ...form, tier: e.target.value as PlanItem['tier'] })}>
              {TIERS.map((x) => (
                <option key={x.value} value={x.value}>
                  {x.label}
                </option>
              ))}
            </FxSelect>
          </Field>
          <Field label="Thí sinh tối đa / kỳ" error={errors.max_students_per_exam}>
            <FxInput type="number" min={1} value={form.max_students_per_exam} onChange={(e) => setForm({ ...form, max_students_per_exam: Number(e.target.value) })} />
          </Field>
          <Field label="Dung lượng lưu trữ" error={errors.storage_limit_gb}>
            <FxInput type="number" min={1} suffix="GB" value={form.storage_limit_gb} onChange={(e) => setForm({ ...form, storage_limit_gb: Number(e.target.value) })} />
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Lượt thi / chu kỳ" error={errors.exam_credits_per_cycle} hint={form.period_months === 0 ? 'Cấp một lần cho cả gói. Một lượt = một thí sinh làm một bài thi.' : 'Cấp lại đầu mỗi chu kỳ. Một lượt = một thí sinh làm một bài thi.'}>
            <FxInput type="number" min={0} value={form.exam_credits_per_cycle ?? ''} onChange={(e) => setForm({ ...form, exam_credits_per_cycle: optionalInt(e.target.value) })} />
          </Field>
          <Field label="Credit AI / chu kỳ" optional error={errors.ai_credits_per_cycle} hint={`Để trống: ${form.name === 'FREE' ? 5 : 30} credit. Mỗi bộ đề tạo bằng AI hệ thống trừ credit AI.`}>
            <FxInput type="number" min={0} value={form.ai_credits_per_cycle ?? ''} onChange={(e) => setForm({ ...form, ai_credits_per_cycle: optionalInt(e.target.value) })} />
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Giá vượt gói / lượt" optional error={errors.overage_price} hint="Để trống: hết lượt thì thí sinh không bắt đầu được lượt thi mới.">
            <FxInput type="number" min={0} suffix="đ" value={form.overage_price ?? ''} onChange={(e) => setForm({ ...form, overage_price: e.target.value.trim() === '' ? null : Math.max(0, Number(e.target.value) || 0) })} />
          </Field>
          <Field label="Phí triển khai" optional error={errors.setup_fee} hint="Thu một lần, ví dụ gói tại chỗ.">
            <FxInput type="number" min={0} suffix="đ" value={form.setup_fee ?? ''} onChange={(e) => setForm({ ...form, setup_fee: e.target.value.trim() === '' ? null : Math.max(0, Number(e.target.value) || 0) })} />
          </Field>
        </div>
        <ToggleList
          items={[
            { key: 'ai', label: 'Giám sát AI', desc: 'Xác thực khuôn mặt, phát hiện vật cấm', checked: form.has_ai_proctoring, onChange: (v) => setForm({ ...form, has_ai_proctoring: v }) },
            { key: 'replay', label: 'Xem lại quá trình gõ code', desc: 'Phát lại quá trình gõ code của thí sinh', checked: form.has_code_replay, onChange: (v) => setForm({ ...form, has_code_replay: v }) },
            ...(form.name === 'FREE' ? [] : [{ key: 'active', label: 'Đang mở bán', desc: 'Tắt để ẩn gói khỏi trang bảng giá và trợ lý AI. Tổ chức đang dùng gói không bị ảnh hưởng.', checked: form.is_active, onChange: (v: boolean) => setForm({ ...form, is_active: v }) }]),
          ]}
        />
      </Modal>
      <InvoiceModal open={invoiceOpen} onClose={() => setInvoiceOpen(false)} plans={plans} orgs={invoiceOrgs} />
    </div>
  );
}

const PAY_METHODS = [
  { value: 'BANK_TRANSFER', label: 'Chuyển khoản' },
  { value: 'VNPAY', label: 'VNPAY' },
  { value: 'MOMO', label: 'MoMo' },
  { value: 'CREDIT_CARD', label: 'Thẻ tín dụng' },
];

function InvoiceModal({ open, onClose, plans, orgs }: { open: boolean; onClose: () => void; plans: PlanItem[]; orgs: InvoiceOrg[] }) {
  const dialog = useDialog();
  const blank = { organization_id: null as number | null, plan_id: null as number | null, months: 1, amount: 0, status: 'PENDING', payment_method: 'BANK_TRANSFER', transaction_id: '', notes: '' };
  const [f, setF] = useState(blank);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const priceOf = (planId: number | null) => Number(plans.find((p) => p.id === planId)?.price ?? 0);

  React.useEffect(() => {
    if (open) {
      setF(blank);
      setErrors({});
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const pickOrg = (id: number) => {
    const planId = orgs.find((o) => o.id === id)?.plan_id ?? f.plan_id;
    setF({ ...f, organization_id: id, plan_id: planId, amount: priceOf(planId) * f.months });
  };

  const save = () => {
    setBusy(true);
    const { months: _m, ...body } = f;
    void _m;
    router.post('/admin/invoices', body, {
      preserveScroll: true,
      onError: setErrors,
      onSuccess: () => {
        onClose();
        dialog.toast.success('Đã tạo hóa đơn');
      },
      onFinish: () => setBusy(false),
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      width={600}
      title="Tạo hóa đơn"
      desc="Ghi nhận khoản thu của một tổ chức. Hóa đơn chờ thanh toán có thể xác nhận đã thu sau."
      footer={
        <>
          <FxButton onClick={onClose}>Hủy</FxButton>
          <FxButton variant="primary" disabled={busy || !f.organization_id || !f.plan_id} onClick={save}>
            Tạo hóa đơn
          </FxButton>
        </>
      }
    >
      <Field label="Tổ chức" error={errors.organization_id}>
        <Combobox
          items={orgs.map((o) => ({ value: o.id, label: o.name, hint: o.code }))}
          value={f.organization_id}
          onChange={(it) => pickOrg(Number(it.value))}
          placeholder="Tìm tổ chức…"
          invalid={!!errors.organization_id}
        />
      </Field>
      <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Field label="Gói cước" error={errors.plan_id}>
          <FxSelect value={f.plan_id ?? ''} onChange={(e) => { const id = Number(e.target.value) || null; setF({ ...f, plan_id: id, amount: priceOf(id) * f.months }); }}>
            <option value="">Chọn gói…</option>
            {plans.map((p) => (
              <option key={p.id} value={p.id}>
                {p.display_name} ({money(p.price)} / tháng)
              </option>
            ))}
          </FxSelect>
        </Field>
        <Field label="Số tháng">
          <FxInput type="number" min={1} max={36} value={f.months} onChange={(e) => { const m = Math.max(1, Math.floor(Number(e.target.value) || 1)); setF({ ...f, months: m, amount: priceOf(f.plan_id) * m }); }} />
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Số tiền" error={errors.amount} hint="Tự tính theo giá gói × số tháng, có thể sửa.">
          <FxInput type="number" min={0} suffix="đ" value={f.amount} onChange={(e) => setF({ ...f, amount: Math.max(0, Number(e.target.value) || 0) })} />
        </Field>
        <Field label="Phương thức" error={errors.payment_method}>
          <FxSelect value={f.payment_method} onChange={(e) => setF({ ...f, payment_method: e.target.value })}>
            {PAY_METHODS.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </FxSelect>
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Trạng thái" error={errors.status}>
          <Segmented
            value={f.status}
            onChange={(v) => setF({ ...f, status: v })}
            options={[
              { value: 'PENDING', label: 'Chờ thanh toán' },
              { value: 'PAID', label: 'Đã thu' },
            ]}
          />
        </Field>
        <Field label="Mã giao dịch" optional error={errors.transaction_id}>
          <FxInput mono value={f.transaction_id} onChange={(e) => setF({ ...f, transaction_id: e.target.value })} />
        </Field>
      </div>
      <Field label="Ghi chú" optional error={errors.notes}>
        <FxInput value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder={f.months > 1 ? `Thanh toán ${f.months} tháng` : undefined} />
      </Field>
    </Modal>
  );
}

function PlanFacts({ plan }: { plan: Pick<PlanItem, 'name' | 'price' | 'tier' | 'period_months' | 'overage_price' | 'setup_fee' | 'max_exams_per_month' | 'exam_credits_per_cycle' | 'ai_credits_per_cycle' | 'max_students_per_exam' | 'storage_limit_gb' | 'has_ai_proctoring' | 'has_code_replay'> }) {
  const rows: [string, React.ReactNode][] = [
    [plan.period_months === 0 ? 'Lượt thi (cấp một lần)' : `Lượt thi / ${periodLabel(plan)}`, examAllowance(plan) >= 1_000_000 ? 'Không giới hạn' : examAllowance(plan).toLocaleString('en')],
    ...(Number(plan.price) > 0 && examAllowance(plan) < 1_000_000 ? [['Quy ra / lượt', money(Math.round(Number(plan.price) / examAllowance(plan)))] as [string, React.ReactNode]] : []),
    ['Vượt gói', plan.overage_price ? `${money(plan.overage_price)} / lượt` : 'Dừng khi hết lượt'],
    ...(plan.setup_fee ? [['Phí triển khai', money(plan.setup_fee)] as [string, React.ReactNode]] : []),
    ['Credit AI / chu kỳ', aiAllowance(plan).toLocaleString('en')],
    ['Thí sinh / kỳ', plan.max_students_per_exam.toLocaleString('en')],
    ['Lưu trữ', `${plan.storage_limit_gb} GB`],
    ['Giám sát AI', <Flag on={plan.has_ai_proctoring} />],
    ['Xem lại quá trình gõ code', <Flag on={plan.has_code_replay} />],
  ];
  return (
    <div className="flex flex-col">
      {rows.map(([k, v]) => (
        <div key={k} className="flex items-center justify-between border-t border-border py-2 text-[13px]">
          <span className="text-muted-foreground">{k}</span>
          <span className="font-medium tabular-nums">{v}</span>
        </div>
      ))}
    </div>
  );
}

function Flag({ on }: { on: boolean }) {
  return on ? (
    <span className="inline-flex items-center gap-1 text-success-fg">
      <Check className="size-3.5" /> Có
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 text-muted-foreground">
      <X className="size-3.5" /> Không
    </span>
  );
}

/* ------------------------------------------------------------ organization: read-only quota */

/** Balances and the organization's own ledger (read-only; top-ups are done by the platform). */
function CreditsPanel({ credits }: { credits: OrgCredits }) {
  const tile = (label: string, value: number, allowance: number, sub: string) => (
    <div className="flex flex-col gap-2 bg-card px-4 py-3.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <CreditUsage left={value} allowance={allowance} />
      <span className="text-xs text-muted-foreground">{sub}</span>
    </div>
  );
  return (
    <Panel className="flex flex-col gap-4">
      <PanelTitle
        title="Tín dụng (credit)"
        desc={`Mỗi thí sinh bắt đầu một lượt thi trừ 1 lượt.${credits.overage_price ? ` Hết lượt vẫn thi được, tính vượt gói ${money(credits.overage_price)} / lượt.` : ''} Mỗi lần tạo câu hỏi bằng AI hệ thống trừ ${credits.ai_cost} credit AI; dùng khoá API riêng của trường thì không tốn credit.${credits.renews_at ? ` Cấp lại theo gói ngày ${formatDate(credits.renews_at)}.` : ''}`}
      />
      <div className="grid gap-px overflow-hidden rounded-lg border border-border bg-border" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))' }}>
        {tile('Lượt thi', credits.exam_credits, credits.exam_allowance, credits.exam_overage ? `Đã vượt gói ${credits.exam_overage.toLocaleString('vi-VN')} lượt trong chu kỳ này` : 'Hạn mức của chu kỳ')}
        {tile('Credit AI', credits.ai_credits, credits.ai_allowance, credits.allow_system_ai ? 'Dùng cho AI hệ thống' : 'AI hệ thống chưa được mở cho đơn vị')}
      </div>
      <CreditLedger ledger={credits.ledger} onPage={(page) => router.get(window.location.pathname, { ledger_page: page }, { only: ['credits'], preserveState: true, preserveScroll: true, replace: true })} />
    </Panel>
  );
}

function OrganizationQuota({ plans, myOrgQuota, currentOrgPlan, credits }: SaasPlansTabProps) {
  const q = myOrgQuota;
  const used = q ? (q.exams_limit ? (q.exams_used / q.exams_limit) * 100 : 0) : 0;
  const current = plans.find((p) => p.display_name === q?.plan_name || p.name === currentOrgPlan);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="Gói dịch vụ & hạn mức" desc="Gói dịch vụ và hạn mức sử dụng của tổ chức. Để nâng cấp gói, liên hệ quản trị nền tảng Foxy." />

      {q && (
        <Panel className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <PanelTitle title={q.plan_name} desc="Gói đang kích hoạt" />
            <Pill tone="success">Hoạt động</Pill>
          </div>
          <div className="grid gap-px overflow-hidden rounded-lg border border-border bg-border" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))' }}>
            <div className="flex flex-col gap-2 bg-card px-4 py-3.5">
              <span className="text-xs text-muted-foreground">Kỳ thi đã tạo tháng này</span>
              <span className="font-mono text-lg font-semibold">
                {q.exams_used} <span className="text-sm text-muted-foreground">/ {q.exams_limit}</span>
              </span>
              <Meter value={used} graded />
            </div>
            <div className="flex flex-col gap-1 bg-card px-4 py-3.5">
              <span className="text-xs text-muted-foreground">Thí sinh tối đa / kỳ</span>
              <span className="font-mono text-lg font-semibold">{q.students_limit}</span>
            </div>
            <div className="flex flex-col gap-1 bg-card px-4 py-3.5">
              <span className="text-xs text-muted-foreground">Giám sát AI</span>
              <span className="text-[15px] font-semibold">
                <Flag on={q.has_ai} />
              </span>
            </div>
            <div className="flex flex-col gap-1 bg-card px-4 py-3.5">
              <span className="text-xs text-muted-foreground">Xem lại quá trình gõ code</span>
              <span className="text-[15px] font-semibold">
                <Flag on={!!q.has_code_replay} />
              </span>
            </div>
          </div>
        </Panel>
      )}

      {credits && <CreditsPanel credits={credits} />}

      <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(280px,1fr))' }}>
        {plans.map((p) => {
          const on = current?.id === p.id;
          return (
            <Panel key={p.id} className={cn('flex flex-col gap-3', on && 'border-primary')}>
              <div className="flex items-center gap-2">
                <CreditCard className="size-4 opacity-70" />
                <span className="flex-1 font-semibold">{p.display_name}</span>
                {on && <Pill tone="brand">Gói hiện tại</Pill>}
              </div>
              <div className="flex items-baseline gap-1.5">
                <span className="text-xl font-bold tabular-nums">{money(p.price)}</span>
                <span className="text-xs text-muted-foreground">/ {periodLabel(p)}</span>
              </div>
              <PlanFacts plan={p} />
            </Panel>
          );
        })}
      </div>
    </div>
  );
}

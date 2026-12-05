import React from 'react';
import { ChevronLeft, ChevronRight, ReceiptText } from 'lucide-react';
import { EmptyState, FxButton, Pill, type Tone } from './ui';
import { formatDateTime } from '@/lib/datetime';
import type { LedgerPage } from '@/types/admin';
import { cn } from '@/lib/utils';

export const REASON: Record<string, { label: string; tone: Tone }> = {
  grant: { label: 'Cấp lần đầu', tone: 'info' },
  renewal: { label: 'Gia hạn chu kỳ', tone: 'info' },
  topup: { label: 'Nạp thêm', tone: 'success' },
  usage: { label: 'Sử dụng', tone: 'neutral' },
  refund: { label: 'Hoàn lại', tone: 'warning' },
  adjust: { label: 'Điều chỉnh', tone: 'violet' },
  plan_change: { label: 'Gói thay đổi', tone: 'warning' },
  overage: { label: 'Vượt gói', tone: 'danger' },
};

const refLabel = (ref: string | null) => {
  if (!ref) return null;
  if (ref.startsWith('exam:')) return `Kỳ thi #${ref.slice(5)}`;
  if (ref.startsWith('attempt:')) return `Lượt thi #${ref.slice(8)}`;
  if (ref.startsWith('ai:set:')) return `AI cho bộ đề #${ref.slice(7)}`;
  if (ref === 'ai:new-set') return 'AI tạo bộ đề từ file';
  if (ref.startsWith('plan:')) return `Gói ${ref.slice(5)}`;
  if (ref.startsWith('txn:')) return `Giao dịch #${ref.slice(4)}`;
  return ref;
};

/** Credits used this cycle out of the allowance: the bar fills as credits go, green -> orange (60%) -> red (85%). */
export function CreditUsage({ left, allowance, size = 'md' }: { left: number; allowance: number; size?: 'sm' | 'md' }) {
  const used = Math.max(0, allowance - left);
  const pct = allowance > 0 ? Math.min(100, (used / allowance) * 100) : left > 0 ? 0 : 100;
  const tone = pct >= 85 ? 'danger' : pct >= 60 ? 'warning' : 'success';
  return (
    <div className="flex flex-col gap-1.5">
      <span className={cn('font-mono font-semibold tabular-nums', size === 'md' ? 'text-lg' : 'text-[13px]', tone === 'danger' ? 'text-danger-fg' : tone === 'warning' ? 'text-warning-fg' : 'text-success-fg')}>
        {used.toLocaleString('vi-VN')} <span className={cn('text-muted-foreground', size === 'md' && 'text-sm')}>/ {allowance.toLocaleString('vi-VN')} đã dùng</span>
      </span>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted">
        <div className={cn('h-full rounded-full transition-[width]', tone === 'danger' ? 'bg-danger' : tone === 'warning' ? 'bg-warning' : 'bg-success')} style={{ width: `${pct}%` }} />
      </div>
      <span className="text-xs text-muted-foreground">Còn lại {left.toLocaleString('vi-VN')}</span>
    </div>
  );
}

/** Credit ledger, newest first. Paging is left to the caller (Inertia reload or fetch). */
export function CreditLedger({ ledger, onPage }: { ledger: LedgerPage; onPage: (page: number) => void }) {
  if (!ledger.total) return <EmptyState icon={ReceiptText} title="Chưa có giao dịch credit" />;
  return (
    <div className="flex flex-col gap-2">
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full min-w-[640px] text-[13px]">
          <thead className="bg-surface text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">Thời gian</th>
              <th className="px-3 py-2 font-medium">Loại</th>
              <th className="px-3 py-2 font-medium">Lý do</th>
              <th className="px-3 py-2 text-right font-medium">Thay đổi</th>
              <th className="px-3 py-2 text-right font-medium">Số dư</th>
              <th className="px-3 py-2 font-medium">Ghi chú</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {ledger.data.map((t) => {
              const r = REASON[t.reason] ?? { label: t.reason, tone: 'neutral' as Tone };
              return (
                <tr key={t.id}>
                  <td className="whitespace-nowrap px-3 py-2 font-mono text-xs text-muted-foreground">{formatDateTime(t.created_at)}</td>
                  <td className="px-3 py-2">{t.kind === 'exam' ? 'Credit thi' : 'Credit AI'}</td>
                  <td className="px-3 py-2">
                    <Pill size="sm" tone={r.tone}>
                      {r.label}
                    </Pill>
                  </td>
                  <td className={cn('px-3 py-2 text-right font-mono tabular-nums', t.delta > 0 ? 'text-success-fg' : t.delta < 0 ? 'text-danger-fg' : 'text-muted-foreground')}>
                    {t.delta > 0 ? `+${t.delta}` : t.delta}
                  </td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">{t.balance_after}</td>
                  <td className="max-w-[260px] px-3 py-2 text-muted-foreground">
                    <div className="truncate">{[refLabel(t.ref), t.note].filter(Boolean).join(' · ') || '—'}</div>
                    {t.actor && <div className="truncate text-xs">bởi {t.actor}</div>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {ledger.last_page > 1 && (
        <div className="flex items-center justify-between gap-3 px-1 text-xs text-muted-foreground">
          <span>{ledger.total} giao dịch</span>
          <div className="flex items-center gap-2">
            <FxButton size="sm" icon={ChevronLeft} disabled={ledger.current_page <= 1} onClick={() => onPage(ledger.current_page - 1)}>
              Trước
            </FxButton>
            <span className="tabular-nums">
              {ledger.current_page} / {ledger.last_page}
            </span>
            <FxButton size="sm" icon={ChevronRight} disabled={ledger.current_page >= ledger.last_page} onClick={() => onPage(ledger.current_page + 1)}>
              Sau
            </FxButton>
          </div>
        </div>
      )}
    </div>
  );
}

import { useEffect } from 'react';
import { ChevronDown, ChevronUp, Play, RotateCcw, ShieldAlert, ShieldCheck, X } from 'lucide-react';
import { clockOffset, detailLabel, NEEDS_REVIEW, reviewStatus, severityOf, violationDetail, violationLabel } from '@/components/foxy/domain';
import { FxButton, Hint, Pill } from '@/components/foxy/ui';
import { ViolationEvidence, type EvidenceProps } from '@/components/foxy/violation-evidence';

export interface DrawerViolation {
  id: number;
  type: string;
  severity: string;
  details: unknown;
  evidence_id: string | null;
  is_reviewed: boolean;
  is_false_positive: boolean;
  timestamp: string | null;
}

const HIDDEN = ['content', 'snippet', 'pasted_text', 'client_type', 'evidence', 'snapshots', 'clips', 'clip_range', 'message'];

/**
 * One violation (or a run of the same violation) in a panel on the right: what happened, the evidence, and the
 * decision. It does not cover the videos, which move to the moment of the violation; Esc closes, ↑ / ↓ move between violations.
 */
export function ViolationDrawer({
  rows,
  startedAt,
  busy,
  media,
  onClose,
  onPrev,
  onNext,
  onDecide,
  onSeek,
}: {
  rows: DrawerViolation[];
  startedAt: string | null;
  busy: boolean;
  media: Omit<EvidenceProps, 'at' | 'evidenceId' | 'evidence' | 'snapshots' | 'clips' | 'clipRange'>;
  onClose: () => void;
  onPrev?: () => void;
  onNext?: () => void;
  onDecide: (decision: 'confirmed' | 'false_positive' | 'pending') => void;
  onSeek: (iso: string) => void;
}) {
  const v = rows[0];
  const last = rows[rows.length - 1];
  const sev = severityOf(v.severity);
  const reviewed = rows.every((x) => x.is_reviewed);
  const rs = reviewStatus({ ...v, is_reviewed: reviewed, is_false_positive: reviewed && rows.every((x) => x.is_false_positive) });
  const details = v.details && typeof v.details === 'object' ? (v.details as Record<string, unknown>) : null;
  const snippet = details ? String(details.content ?? details.snippet ?? details.pasted_text ?? '') : '';
  const summary = violationDetail(v.details);
  const facts = Object.entries(details ?? {}).filter(([k, x]) => !HIDDEN.includes(k) && x !== null && typeof x !== 'object' && !summary.includes(String(x)));
  const d = (details ?? {}) as { evidence?: Record<string, string>; snapshots?: Record<string, string>; clips?: Record<string, string>; clip_range?: { from_ms: number; to_ms: number } };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input, textarea, select, video')) return;
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowDown' && onNext) {
        e.preventDefault();
        onNext();
      }
      if (e.key === 'ArrowUp' && onPrev) {
        e.preventDefault();
        onPrev();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, onNext, onPrev]);

  return (
    <aside
      aria-label={`Chi tiết vi phạm: ${violationLabel(v.type)}`}
      className="fixed inset-y-0 right-0 z-40 flex w-full max-w-[440px] flex-col border-l border-border bg-card shadow-2xl animate-in slide-in-from-right-8 duration-200"
    >
      <header className="flex items-start gap-2 border-b border-border px-4 py-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex items-center gap-2">
            <Pill tone={sev.tone} size="sm" className="font-semibold">
              {sev.long}
            </Pill>
            <Pill tone={rs.tone} size="sm">
              {rs.label}
            </Pill>
          </div>
          <h2 className="text-[15px] font-semibold leading-snug">
            {violationLabel(v.type)}
            {rows.length > 1 && <span className="ml-1.5 font-mono text-xs font-normal text-muted-foreground">×{rows.length}</span>}
          </h2>
          <span className="font-mono text-xs text-muted-foreground">
            {clockOffset(startedAt, v.timestamp)}
            {rows.length > 1 && ` → ${clockOffset(startedAt, last.timestamp)}`} kể từ lúc bắt đầu
          </span>
        </div>
        <div className="flex items-center gap-0.5">
          <Hint text="Vi phạm trước (↑)">
            <button type="button" aria-label="Vi phạm trước" disabled={!onPrev} onClick={onPrev} className="rounded p-1.5 text-muted-foreground hover:bg-muted disabled:opacity-30">
              <ChevronUp className="size-4" />
            </button>
          </Hint>
          <Hint text="Vi phạm sau (↓)">
            <button type="button" aria-label="Vi phạm sau" disabled={!onNext} onClick={onNext} className="rounded p-1.5 text-muted-foreground hover:bg-muted disabled:opacity-30">
              <ChevronDown className="size-4" />
            </button>
          </Hint>
          <Hint text="Đóng (Esc)">
            <button type="button" aria-label="Đóng" onClick={onClose} className="rounded p-1.5 text-muted-foreground hover:bg-muted">
              <X className="size-4" />
            </button>
          </Hint>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-4">
        {summary && <p className="text-sm leading-relaxed">{summary}</p>}

        <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 rounded-lg bg-surface p-3">
          <div className="flex flex-col gap-0.5">
            <dt className="text-[11px] text-muted-foreground">Cách phát hiện</dt>
            <dd className="text-[13px]">{v.type === 'MANUAL' ? 'Giám thị ghi nhận' : NEEDS_REVIEW.includes(v.type) ? 'AI phát hiện, cần xem lại' : 'Ứng dụng thi ghi nhận'}</dd>
          </div>
          <div className="flex flex-col gap-0.5">
            <dt className="text-[11px] text-muted-foreground">Mã vi phạm</dt>
            <dd className="font-mono text-[13px]">{v.type}</dd>
          </div>
          {facts.map(([k, x]) => (
            <div key={k} className="flex min-w-0 flex-col gap-0.5">
              <dt className="text-[11px] text-muted-foreground">{detailLabel(k)}</dt>
              <dd className="break-words text-[13px]">{String(x)}</dd>
            </div>
          ))}
        </dl>

        {snippet && (
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium">Nội dung được dán</span>
            <pre className="m-0 max-h-48 overflow-auto whitespace-pre-wrap rounded-lg border border-danger/30 bg-danger/5 p-3 font-mono text-xs leading-relaxed">{snippet}</pre>
          </div>
        )}

        <div className="flex flex-col gap-2">
          <span className="text-xs font-medium">Minh chứng</span>
          <ViolationEvidence
            {...media}
            at={v.timestamp}
            evidenceId={v.evidence_id}
            evidence={d.evidence ?? null}
            snapshots={d.snapshots ?? null}
            clips={d.clips ?? null}
            clipRange={d.clip_range ?? null}
          />
        </div>

        {rows.length > 1 && (
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium">Các lần ghi nhận ({rows.length})</span>
            <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
              {rows.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => r.timestamp && onSeek(r.timestamp)}
                    className="flex w-full cursor-pointer items-center gap-2 px-3 py-1.5 text-left text-xs hover:bg-surface"
                  >
                    <Play className="size-3 shrink-0 text-muted-foreground" />
                    <span className="font-mono text-muted-foreground">{clockOffset(startedAt, r.timestamp)}</span>
                    <span className="min-w-0 flex-1 truncate">{violationDetail(r.details) || violationLabel(r.type)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {details && (
          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer select-none">Dữ liệu kỹ thuật</summary>
            <pre className="mt-1.5 max-h-48 overflow-auto rounded-lg border border-border bg-surface p-2.5 font-mono text-[11px]">{JSON.stringify(details, null, 2)}</pre>
          </details>
        )}
      </div>

      <footer className="flex flex-wrap items-center gap-2 border-t border-border px-4 py-3">
        {rs.key !== 'pending' && (
          <FxButton icon={RotateCcw} disabled={busy} onClick={() => onDecide('pending')}>
            Đặt lại
          </FxButton>
        )}
        <div className="flex-1" />
        <FxButton icon={ShieldCheck} disabled={busy} onClick={() => onDecide('false_positive')}>
          Báo nhầm
        </FxButton>
        <FxButton variant="danger" icon={ShieldAlert} disabled={busy} onClick={() => onDecide('confirmed')}>
          Xác nhận vi phạm
        </FxButton>
      </footer>
    </aside>
  );
}

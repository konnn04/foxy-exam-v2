import { useMemo } from 'react';
import { CheckSquare, Code, Keyboard, ShieldAlert } from 'lucide-react';
import { clockOffset, severityOf, TONE_VAR, violationLabel } from '@/components/foxy/domain';
import { useMore } from '@/hooks/use-more';
import { cn } from '@/lib/utils';

export type LogMode = 'violations' | 'all' | 'actions' | 'keys';

export const LOG_MODES: { key: LogMode; label: string }[] = [
  { key: 'violations', label: 'Vi phạm' },
  { key: 'all', label: 'Tất cả hành vi' },
  { key: 'actions', label: 'Chỉ hành động' },
  { key: 'keys', label: 'Bàn phím đã gõ' },
];

export interface ActionRow {
  t: string;
  kind: 'answer' | 'draft' | string;
  question: number | null;
  problem: string | null;
  choices: string[];
  text: string | null;
  len: number | null;
  lang: string | null;
}

export interface KeyRow {
  t: string | null;
  text: string;
  injected: number;
}

interface Row {
  key: string;
  t: string;
  icon: typeof Keyboard;
  tone: string;
  title: string;
  body?: string;
  mono?: boolean;
}

function actionTitle(a: ActionRow): Row['title'] {
  if (a.kind === 'draft') return `Lưu nháp ${a.problem ?? 'bài lập trình'}`;
  const q = a.question ? `Câu ${a.question}` : 'Một câu';
  if (a.choices.length) return `${q} · chọn ${a.choices.join(', ')}`;
  if (a.len) return `${q} · viết ${a.len} ký tự`;
  return `${q} · bỏ chọn`;
}

export function ActivityLog({
  mode,
  startedAt,
  actions,
  keylog,
  submissions,
  violations,
  onSeek,
}: {
  mode: Exclude<LogMode, 'violations'>;
  startedAt: string | null;
  actions: ActionRow[];
  keylog: KeyRow[];
  submissions: { id: number; status: string; t: string | null }[];
  violations: { id: number; type: string; severity: string; timestamp: string | null }[];
  onSeek: (iso: string) => void;
}) {
  const rows = useMemo(() => {
    const out: Row[] = [];
    if (mode !== 'keys') {
      actions.forEach((a, i) =>
        out.push({
          key: `a${i}`,
          t: a.t,
          icon: a.kind === 'draft' ? Code : CheckSquare,
          tone: 'var(--primary)',
          title: actionTitle(a),
          body: a.kind === 'draft' ? [a.lang, a.len != null ? `${a.len} ký tự` : null].filter(Boolean).join(' · ') : (a.text ?? undefined),
        }),
      );
      submissions.forEach((s) => s.t && out.push({ key: `s${s.id}`, t: s.t, icon: Code, tone: 'var(--primary)', title: `Nộp bài lập trình · ${s.status}` }));
    }
    if (mode !== 'actions') {
      keylog.forEach((k, i) =>
        k.t &&
        out.push({
          key: `k${i}`,
          t: k.t,
          icon: Keyboard,
          tone: k.injected > 0 ? TONE_VAR.warning : 'var(--muted-foreground)',
          title: k.injected > 0 ? `Gõ phím · ${k.injected} phím do phần mềm tạo` : 'Gõ phím',
          body: k.text,
          mono: true,
        }),
      );
    }
    if (mode === 'all') {
      violations.forEach((v) => {
        if (!v.timestamp) return;
        const sev = severityOf(v.severity);
        out.push({ key: `v${v.id}`, t: v.timestamp, icon: ShieldAlert, tone: TONE_VAR[sev.tone], title: violationLabel(v.type), body: sev.long });
      });
    }
    return out.sort((x, y) => (x.t < y.t ? 1 : x.t > y.t ? -1 : 0));
  }, [mode, actions, keylog, submissions, violations]);

  const more = useMore(rows.length, 60, [mode]);

  if (rows.length === 0) {
    return (
      <p className="px-4 py-6 text-[13px] text-muted-foreground">
        {mode === 'keys' ? 'Chưa ghi nhận lần gõ phím nào.' : 'Chưa ghi nhận hành động nào. Bài thi cũ trước khi có nhật ký sẽ trống ở đây.'}
      </p>
    );
  }

  return (
    <>
      {mode === 'keys' && (
        <p className="border-b border-border px-4 py-2 text-[11px] text-muted-foreground">
          Phím được ghi theo mã phím: không phân biệt hoa thường, chữ có dấu gõ bằng bộ gõ tiếng Việt hiện là ·.
        </p>
      )}
      {rows.slice(0, more.count).map((r) => (
        <button
          key={r.key}
          type="button"
          onClick={() => onSeek(r.t)}
          className="flex w-full cursor-pointer gap-3 border-b border-border px-4 py-2.5 text-left last:border-b-0 hover:bg-surface"
          style={{ boxShadow: `inset 3px 0 0 ${r.tone}` }}
        >
          <r.icon className="mt-0.5 size-3.5 shrink-0" style={{ color: r.tone }} />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="flex items-center gap-2">
              <span className="flex-1 truncate text-[13px] font-medium">{r.title}</span>
              <span className="font-mono text-[11px] text-muted-foreground">{clockOffset(startedAt, r.t)}</span>
            </span>
            {r.body && <span className={cn('line-clamp-3 text-xs break-all whitespace-pre-wrap text-muted-foreground', r.mono && 'font-mono')}>{r.body}</span>}
          </span>
        </button>
      ))}
      {more.hasMore && (
        <div ref={more.sentinel} className="py-3 text-center text-xs text-muted-foreground">
          Đang tải thêm…
        </div>
      )}
    </>
  );
}

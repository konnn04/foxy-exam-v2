import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { router } from '@inertiajs/react';
import {
  BarChart3,
  Ban,
  Check,
  CircleCheck,
  Code,
  Copy,
  EllipsisVertical,
  ExternalLink,
  FileCheck2,
  Globe,
  Link2Off,
  ListChecks,
  Lock,
  PanelRightClose,
  PanelRightOpen,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Undo2,
} from 'lucide-react';
import AdminLayout from '@/layouts/AdminLayout';
import { type TeamItem } from '@/components/team-switcher';
import { FxButton, Hint, Modal, PageHeader, Pill } from '@/components/foxy/ui';
import { ATTEMPT_STATUS, clockOffset, hhmm, initials, reviewStatus, severityOf, TONE_VAR, violationDetail, violationLabel } from '@/components/foxy/domain';
import { SessionMedia } from '@/components/foxy/session-media';
import { AttemptTools, ManualViolationModal } from '@/components/foxy/attempt-tools';
import { AttemptTimeline } from '@/components/foxy/attempt-timeline';
import { AttemptProfile, type PrecheckRow, type ProfileUser } from '@/components/foxy/attempt-profile';
import { ViolationDrawer } from '@/components/foxy/violation-drawer';
import { aiLockText, type AiLock } from '@/components/foxy/exam-form';
import { useLiveRoom } from '@/hooks/use-live-room';
import { useMore } from '@/hooks/use-more';
import { ActivityLog, LOG_MODES, type ActionRow, type KeyRow, type LogMode } from '@/components/foxy/activity-log';
import { useDialog } from '@/components/foxy/dialogs';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';

export interface AttemptPayload {
  id: number;
  attempt_number: number;
  status: string;
  score: number | null;
  risk_score: number;
  is_flagged: boolean;
  voided_at: string | null;
  void_reason: string | null;
  started_at: string | null;
  submitted_at: string | null;
  device_info: Record<string, unknown> | null;
  pending_grading?: number;
  shared_device_with?: { attempt_id: number; name: string | null; username: string | null }[];
  prechecks?: PrecheckRow[];
  user: ProfileUser;
  exam: { id: number; title: string; code: string; type: string; duration_minutes: number; monitoring_config?: { ai_face_check?: boolean; require_screen?: boolean; extra_camera?: string } | null };
}

interface ViolationRow {
  id: number;
  type: string;
  severity: string;
  details: unknown;
  evidence_url: string | null;
  evidence_id: string | null;
  is_reviewed: boolean;
  is_false_positive: boolean;
  timestamp: string | null;
}

interface ViolationReportPayload {
  id: number;
  slug: string;
  public_url: string;
  is_published: boolean;
  status: 'no_violation' | 'warning' | 'suspended';
  suspension_reason: string | null;
  score_deduction_percent: number;
  original_score: number | null;
  attached_violation_ids: number[];
  link_expires_at: string | null;
  sent_at: string | null;
  updated_at: string | null;
}

interface Props {
  user: any;
  teams: TeamItem[];
  attempt: AttemptPayload;
  violations: ViolationRow[];
  typing: { t: string | null; keys: number; pastes: number; clicks?: number; cpu?: number | null; ram?: number | null }[];
  submissions: { id: number; status: string; t: string | null }[];
  actions?: ActionRow[];
  keylog?: KeyRow[];
  violationReport?: ViolationReportPayload | null;
  reportReasonTemplates?: Record<string, string>;
}

interface Group {
  key: number;
  head: ViolationRow;
  rows: ViolationRow[];
  last: ViolationRow;
}

/** Consecutive violations of one type collapse into a single entry until a different type shows up. */
function groupViolations(list: ViolationRow[]): Group[] {
  const out: Group[] = [];
  for (const v of list) {
    const g = out.at(-1);
    if (g && g.head.type === v.type) {
      g.rows.push(v);
      g.last = v;
    } else {
      out.push({ key: v.id, head: v, rows: [v], last: v });
    }
  }
  return out;
}

export function deviceLabel(d: Record<string, unknown> | null) {
  if (!d) return '';
  const app = d.client_version || d.app_version || d.version;
  const os = d.os || d.platform;
  return [app && `FoxyClient ${app}`, os && `(${os})`].filter(Boolean).join(' ');
}

type SevFilter = 'all' | 'danger' | 'warning' | 'info';
const SEV_FILTERS: { key: Exclude<SevFilter, 'all'>; label: string }[] = [
  { key: 'danger', label: 'Cao' },
  { key: 'warning', label: 'Trung bình' },
  { key: 'info', label: 'Thấp' },
];
const toneKey = (severity: string): Exclude<SevFilter, 'all'> => {
  const t = severityOf(severity).tone;
  return t === 'danger' ? 'danger' : t === 'warning' ? 'warning' : 'info';
};

const WIDTH_KEY = 'foxy.attempt.panel';
const W_MIN = 300;
const W_MAX = 720;

/** Width of the violation panel: dragged by its left edge, remembered between visits; 0 = folded away. */
function usePanelWidth() {
  const [width, setWidth] = useState(() => {
    const raw = typeof window !== 'undefined' ? window.localStorage.getItem(WIDTH_KEY) : null;
    const saved = raw === null ? NaN : Number(raw);
    return Number.isFinite(saved) && (saved === 0 || (saved >= W_MIN && saved <= W_MAX)) ? saved : 380;
  });
  useEffect(() => window.localStorage.setItem(WIDTH_KEY, String(width)), [width]);
  const last = useRef(width || 380);
  if (width) last.current = width;
  const drag = (e: React.PointerEvent) => {
    e.preventDefault();
    const x0 = e.clientX;
    const w0 = width;
    const onMove = (ev: PointerEvent) => setWidth(Math.min(W_MAX, Math.max(W_MIN, w0 + (x0 - ev.clientX))));
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      document.body.style.cursor = '';
    };
    document.body.style.cursor = 'col-resize';
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };
  return { width, setWidth, fold: () => setWidth(0), unfold: () => setWidth(last.current), drag };
}

export default function AttemptShow({ user, teams, attempt, violations, typing, submissions, actions = [], keylog = [], violationReport, reportReasonTemplates }: Props) {
  const initialId = useMemo(() => {
    // nothing is opened by default: the detail (and its pictures) shows only for a violation the reviewer picks
    const q = typeof window !== 'undefined' ? Number(new URLSearchParams(window.location.search).get('violation')) : 0;
    return violations.some((v) => v.id === q) ? q : 0;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const dialog = useDialog();
  const groups = useMemo(() => groupViolations(violations), [violations]);
  const [selId, setSelId] = useState(initialId);
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState<Set<number>>(() => new Set(violationReport?.attached_violation_ids?.length ? violationReport.attached_violation_ids : []));
  const [publishOpen, setPublishOpen] = useState(false);
  const [reportStatus, setReportStatus] = useState<'no_violation' | 'warning' | 'suspended'>(
    violationReport?.status ?? (violations.some((v) => !v.is_false_positive && v.severity === 'CRITICAL') ? 'suspended' : violations.some((v) => !v.is_false_positive) ? 'warning' : 'no_violation'),
  );
  const [reportDeduction, setReportDeduction] = useState<number>(violationReport?.score_deduction_percent ?? 25);
  const [reportReason, setReportReason] = useState<string>(violationReport?.suspension_reason ?? reportReasonTemplates?.[reportStatus] ?? '');
  const [reportExpiresDays, setReportExpiresDays] = useState<number>(30);
  const [reportNotifyStudent, setReportNotifyStudent] = useState<boolean>(true);
  const [copiedLink, setCopiedLink] = useState(false);
  const [metricsOpen, setMetricsOpen] = useState(false);
  const [sevFilter, setSevFilter] = useState<SevFilter>('all');
  const [logMode, setLogMode] = useState<LogMode>('violations');
  const [seek, setSeek] = useState<{ t: number; n: number } | null>(null);
  const [playhead, setPlayhead] = useState<number | null>(null);
  const [manual, setManual] = useState<{ open: boolean; at: number | null }>({ open: false, at: null });
  const panel = usePanelWidth();

  const running = attempt.status === 'IN_PROGRESS';
  const room = useLiveRoom(attempt.exam.id, running);
  const row = room.rows[attempt.id];
  const signature = row ? `${row.status}:${row.violations}:${row.ev_seq ?? 0}` : '';
  const lastSignature = useRef(signature);
  useEffect(() => {
    if (!signature || signature === lastSignature.current) {
      lastSignature.current = signature || lastSignature.current;
      return;
    }
    lastSignature.current = signature;
    router.reload({ only: ['attempt', 'violations', 'typing', 'submissions', 'actions', 'keylog'] });
  }, [signature]);
  const voided = attempt.voided_at !== null;

  // newest first: what just happened is what the proctor looks for
  const listed = useMemo(() => (sevFilter === 'all' ? groups : groups.filter((g) => toneKey(g.head.severity) === sevFilter)).slice().reverse(), [groups, sevFilter]);
  const more = useMore(listed.length, 40);
  const selGroup = groups.find((g) => g.rows.some((v) => v.id === selId));
  const sel = selGroup?.head;
  const selIndex = selGroup ? listed.indexOf(selGroup) : -1;

  const endIso = (attempt.submitted_at ?? [typing.at(-1)?.t, violations.at(-1)?.timestamp, submissions.at(-1)?.t].filter(Boolean).sort().at(-1) ?? new Date().toISOString()) as string;

  const counts = { danger: 0, warning: 0, info: 0 };
  violations.forEach((v) => counts[toneKey(v.severity)]++);
  const pendingCount = violations.filter((v) => reviewStatus(v).key === 'pending').length;

  const seekTo = useCallback((ms: number) => setSeek((s) => ({ t: ms, n: (s?.n ?? 0) + 1 })), []);

  const review = (ids: number[], decision: 'confirmed' | 'false_positive' | 'pending', after?: () => void) => {
    setBusy(true);
    router.post(
      '/admin/violations/bulk-review',
      { ids, decision },
      {
        preserveScroll: true,
        only: ['violations'],
        onSuccess: () => {
          setChecked(new Set());
          after?.();
        },
        onFinish: () => setBusy(false),
      },
    );
  };

  const decide = (decision: 'confirmed' | 'false_positive' | 'pending') => {
    if (!selGroup) return;
    const next = listed[selIndex + 1];
    review(
      selGroup.rows.map((v) => v.id),
      decision,
      () => decision !== 'pending' && next && setSelId(next.head.id),
    );
  };

  const toggle = (g: Group) =>
    setChecked((prev) => {
      const next = new Set(prev);
      const all = g.rows.every((v) => next.has(v.id));
      g.rows.forEach((v) => (all ? next.delete(v.id) : next.add(v.id)));
      return next;
    });
  const allChecked = violations.length > 0 && checked.size === violations.length;

  const toggleVoid = async () => {
    const ok = await dialog.confirm({
      title: voided ? 'Khôi phục phiên thi?' : 'Hủy phiên thi này?',
      text: voided ? 'Phiên thi được tính lại vào điểm trung bình và số vi phạm.' : 'Phiên thi được giữ lại nhưng không tính vào điểm trung bình và bộ đếm vi phạm. Đang làm bài sẽ bị dừng.',
      tone: voided ? 'default' : 'danger',
      confirmLabel: voided ? 'Khôi phục' : 'Hủy phiên thi',
    });
    if (ok) router.post(`/admin/attempts/${attempt.id}/void`, { void: !voided }, { preserveScroll: true });
  };

  const openPublishModal = () => {
    if (checked.size === 0 && violations.length > 0) {
      if (violationReport?.attached_violation_ids?.length) setChecked(new Set(violationReport.attached_violation_ids));
      else setChecked(new Set(violations.filter((v) => !v.is_false_positive).map((v) => v.id)));
    }
    if (!reportReason && reportReasonTemplates?.[reportStatus]) setReportReason(reportReasonTemplates[reportStatus]);
    setPublishOpen(true);
  };

  const changeReportStatus = (next: 'no_violation' | 'warning' | 'suspended') => {
    setReportStatus(next);
    if (reportReasonTemplates?.[next]) setReportReason(reportReasonTemplates[next]);
    if (next === 'no_violation') setChecked(new Set());
    else if (checked.size === 0) setChecked(new Set(violations.filter((v) => !v.is_false_positive).map((v) => v.id)));
  };

  const submitPublishReport = () => {
    setBusy(true);
    router.post(
      `/admin/attempts/${attempt.id}/violation-report`,
      {
        status: reportStatus,
        suspension_reason: reportReason,
        score_deduction_percent: reportStatus === 'warning' ? reportDeduction : reportStatus === 'suspended' ? 100 : 0,
        attached_violation_ids: [...checked],
        link_expires_days: reportExpiresDays,
        notify_student: reportNotifyStudent,
      },
      { preserveScroll: true, onSuccess: () => setPublishOpen(false), onFinish: () => setBusy(false) },
    );
  };

  const handleUnpublishReport = async () => {
    const ok = await dialog.confirm({
      title: 'Gỡ xuất bản biên bản vi phạm?',
      text: 'Đường dẫn chia sẻ công khai sẽ bị vô hiệu hóa ngay lập tức và điểm bài thi gốc của thí sinh sẽ được khôi phục.',
      tone: 'danger',
      confirmLabel: 'Gỡ xuất bản & thu hồi link',
    });
    if (!ok) return;
    setBusy(true);
    router.post(`/admin/attempts/${attempt.id}/violation-report/unpublish`, {}, { preserveScroll: true, onFinish: () => setBusy(false) });
  };

  const copyShareLink = () => {
    if (!violationReport?.public_url) return;
    void navigator.clipboard.writeText(violationReport.public_url);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  };

  const st = ATTEMPT_STATUS[attempt.status] ?? { label: attempt.status, tone: 'neutral' as const };
  const isCode = attempt.exam.type !== 'QUIZ';
  const lock = running ? aiLockText(attempt.device_info?.ai_lock as AiLock | undefined) : null;
  const toIso = (ms: number) => new Date(ms).toISOString();
  const media = { examId: attempt.exam.id, attemptId: attempt.id, studentId: attempt.user.id, hasFacePhoto: attempt.user.has_face_photo, refreshKey: `${signature}:${violations.length}` };

  return (
    <AdminLayout
      user={user}
      teams={teams}
      currentTab="live"
      title={attempt.user.name}
      breadcrumbs={[{ label: 'Giám sát kỳ thi', href: `/admin/reports/${attempt.exam.id}` }, { label: 'Phiên thi & vi phạm' }]}
    >
      <PageHeader
        onBack={() => router.visit(`/admin/reports/${attempt.exam.id}`)}
        leading={<div className="flex size-10 items-center justify-center rounded-full bg-muted font-semibold">{initials(attempt.user.name)}</div>}
        title={attempt.user.name}
        badges={
          <>
            <Pill tone={st.tone}>
              {attempt.status === 'SUBMITTED' && <CircleCheck className="size-3" />}
              {st.label}
            </Pill>
            {voided && <Pill tone="danger">Đã hủy</Pill>}
          </>
        }
        desc={
          <>
            <span className="font-mono">{attempt.user.username}</span> · {attempt.exam.title} · {hhmm(attempt.started_at)} → {attempt.submitted_at ? hhmm(attempt.submitted_at) : 'đang làm'}
          </>
        }
        actions={
          <>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <FxButton icon={EllipsisVertical}>Thao tác</FxButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-52">
                <DropdownMenuItem className="cursor-pointer gap-2" onClick={() => setMetricsOpen(true)}>
                  <BarChart3 className="size-4" /> Thống kê vi phạm
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem className="cursor-pointer gap-2" onClick={toggleVoid}>
                  {voided ? <Undo2 className="size-4" /> : <Ban className="size-4" />} {voided ? 'Khôi phục phiên' : 'Hủy phiên thi'}
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="cursor-pointer gap-2 text-danger-fg"
                  onClick={async () => {
                    const ok = await dialog.confirm({
                      title: 'Xóa vĩnh viễn phiên thi này?',
                      text: 'Toàn bộ lịch sử vi phạm, nhật ký gõ phím và bài nộp của phiên thi này sẽ bị xóa vĩnh viễn và không thể khôi phục.',
                      tone: 'danger',
                      confirmLabel: 'Xóa vĩnh viễn',
                    });
                    if (ok) router.post(`/admin/attempts/${attempt.id}/delete`);
                  }}
                >
                  <Trash2 className="size-4" /> Xóa phiên
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            {(attempt.pending_grading ?? 0) > 0 && (
              <FxButton variant="primary" onClick={() => router.visit(`/admin/attempts/${attempt.id}/grading`)}>
                Chấm bài ({attempt.pending_grading})
              </FxButton>
            )}
            {isCode && (
              <FxButton variant="primary" icon={Code} onClick={() => router.visit(`/admin/attempts/${attempt.id}/submissions`)}>
                Xem bài làm
              </FxButton>
            )}
          </>
        }
      />

      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        <div className="flex min-w-0 flex-1 flex-col gap-4">
          <SessionMedia
            examId={attempt.exam.id}
            attemptId={attempt.id}
            studentId={attempt.user.id}
            hasFacePhoto={attempt.user.has_face_photo}
            running={running}
            at={sel?.timestamp ?? null}
            evidenceId={null}
            config={attempt.exam.monitoring_config}
            refreshKey={media.refreshKey}
            hideEvidence
            seek={seek}
            onClock={setPlayhead}
            onFlag={(t) => setManual({ open: true, at: t })}
          />

          {lock && (
            <div className="flex items-center gap-2 rounded-[10px] border border-destructive/40 bg-destructive/10 px-4 py-2.5 text-[13px] font-medium text-danger-fg">
              <Lock className="size-4 shrink-0" />
              {lock}
            </div>
          )}

          <AttemptTimeline
            startedAt={attempt.started_at}
            endIso={endIso}
            typing={typing}
            groups={groups.map((g) => ({ key: g.key, type: g.head.type, severity: g.head.severity, at: g.head.timestamp, count: g.rows.length }))}
            submissions={submissions}
            selectedKey={selGroup?.key}
            playhead={playhead}
            onSeek={seekTo}
            onSelect={(key) => setSelId(key)}
          />

          <AttemptProfile user={attempt.user} attemptNumber={attempt.attempt_number} device={attempt.device_info} shared={attempt.shared_device_with ?? []} prechecks={attempt.prechecks ?? []} />

          <AttemptTools attemptId={attempt.id} running={running} chatSeq={row?.chat_seq} deviceInfo={attempt.device_info} onManual={() => setManual({ open: true, at: running ? null : playhead })} />
        </div>

        {panel.width === 0 ? (
          <Hint text="Mở danh sách vi phạm" side="left">
            <button
              type="button"
              onClick={panel.unfold}
              className="flex shrink-0 cursor-pointer items-center gap-2 rounded-xl border border-border bg-card px-3 py-2.5 text-sm font-medium lg:sticky lg:top-20 lg:flex-col lg:px-2 lg:py-3"
            >
              <PanelRightOpen className="size-4" />
              <span className="lg:[writing-mode:vertical-rl]">Vi phạm ({violations.length})</span>
              {pendingCount > 0 && <span className="rounded-full bg-warning/20 px-1.5 text-[11px] text-warning-fg">{pendingCount}</span>}
            </button>
          </Hint>
        ) : (
          <aside
            aria-label="Danh sách vi phạm"
            style={{ '--panel-w': `${panel.width}px` } as React.CSSProperties}
            className="relative flex min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-card lg:sticky lg:top-20 lg:max-h-[calc(100vh-6rem)] lg:w-[var(--panel-w)] lg:shrink-0"
          >
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Kéo để đổi độ rộng"
              onPointerDown={panel.drag}
              onDoubleClick={() => panel.setWidth(panel.width < 500 ? 560 : 380)}
              className="absolute inset-y-0 left-0 z-10 hidden w-1.5 cursor-col-resize hover:bg-primary/30 lg:block"
            />
            <div className="flex shrink-0 flex-col gap-2.5 border-b border-border px-4 py-3">
              <div className="flex items-center gap-2">
                <select
                  aria-label="Nội dung nhật ký"
                  value={logMode}
                  onChange={(e) => setLogMode(e.target.value as LogMode)}
                  className="-ml-1 cursor-pointer rounded-md border border-transparent bg-transparent py-0.5 pr-1 pl-1 font-semibold hover:border-border focus-visible:border-ring focus-visible:outline-none"
                >
                  {LOG_MODES.map((m) => (
                    <option key={m.key} value={m.key}>
                      {m.label}
                    </option>
                  ))}
                </select>
                <span className="font-mono text-xs text-muted-foreground">
                  {violations.length}
                  {groups.length !== violations.length && ` · ${groups.length} nhóm`}
                </span>
                {pendingCount > 0 && (
                  <Pill tone="warning" size="sm">
                    {pendingCount} chờ duyệt
                  </Pill>
                )}
                <div className="flex-1" />
                <Hint text="Thu gọn danh sách" side="left">
                  <button type="button" aria-label="Thu gọn danh sách" onClick={panel.fold} className="hidden rounded p-1 text-muted-foreground hover:bg-muted lg:block">
                    <PanelRightClose className="size-4" />
                  </button>
                </Hint>
              </div>

              {logMode === 'violations' && violations.length > 0 && (
                <>
                  <div className="flex h-1.5 overflow-hidden rounded-full bg-muted">
                    {SEV_FILTERS.map((f) => (
                      <span key={f.key} style={{ width: `${(counts[f.key] / violations.length) * 100}%`, background: TONE_VAR[f.key] }} />
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-1">
                    <button
                      type="button"
                      onClick={() => setSevFilter('all')}
                      className={cn('rounded-full border px-2.5 py-0.5 text-xs', sevFilter === 'all' ? 'border-foreground bg-foreground text-background' : 'border-border hover:bg-muted')}
                    >
                      Tất cả {violations.length}
                    </button>
                    {SEV_FILTERS.filter((f) => counts[f.key] > 0).map((f) => (
                      <button
                        key={f.key}
                        type="button"
                        onClick={() => setSevFilter(sevFilter === f.key ? 'all' : f.key)}
                        className={cn('flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs', sevFilter === f.key ? 'border-foreground bg-foreground text-background' : 'border-border hover:bg-muted')}
                      >
                        <span className="size-2 rounded-full" style={{ background: TONE_VAR[f.key] }} />
                        {f.label} {counts[f.key]}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    <label className="flex cursor-pointer items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={allChecked}
                        onChange={() => setChecked(allChecked ? new Set() : new Set(violations.map((v) => v.id)))}
                        className="size-3.5 accent-[var(--primary)]"
                      />
                      {checked.size > 0 ? `Đã chọn ${checked.size}` : 'Chọn tất cả'}
                    </label>
                    <div className="flex-1" />
                    {checked.size > 0 && (
                      <>
                        <FxButton size="sm" icon={ShieldCheck} disabled={busy} onClick={() => review([...checked], 'false_positive')}>
                          Báo nhầm
                        </FxButton>
                        <FxButton size="sm" variant="danger" icon={ShieldAlert} disabled={busy} onClick={() => review([...checked], 'confirmed')}>
                          Xác nhận
                        </FxButton>
                      </>
                    )}
                  </div>
                </>
              )}

              <div className="flex items-center gap-2 rounded-lg bg-surface px-2.5 py-2 text-xs">
                <Globe className="size-3.5 shrink-0 text-primary" />
                <span className="font-medium">Biên bản</span>
                <Pill tone={violationReport?.is_published ? 'success' : 'neutral'} size="sm">
                  {violationReport?.is_published ? `Đã xuất bản, ${violationReport.attached_violation_ids.length} vi phạm` : violationReport ? 'Đã gỡ' : 'Chưa xuất bản'}
                </Pill>
                <div className="flex-1" />
                {violationReport?.is_published ? (
                  <span className="flex items-center gap-0.5">
                    <Hint text={copiedLink ? 'Đã chép đường dẫn' : 'Chép đường dẫn biên bản'}>
                      <button type="button" aria-label="Chép đường dẫn" onClick={copyShareLink} className="rounded p-1 hover:bg-muted">
                        {copiedLink ? <Check className="size-3.5 text-success-fg" /> : <Copy className="size-3.5" />}
                      </button>
                    </Hint>
                    <Hint text="Mở trang biên bản">
                      <a href={violationReport.public_url} target="_blank" rel="noopener noreferrer" aria-label="Mở trang biên bản" className="rounded p-1 hover:bg-muted">
                        <ExternalLink className="size-3.5" />
                      </a>
                    </Hint>
                    <Hint text="Cập nhật biên bản">
                      <button type="button" aria-label="Cập nhật biên bản" disabled={busy} onClick={openPublishModal} className="rounded p-1 hover:bg-muted">
                        <FileCheck2 className="size-3.5" />
                      </button>
                    </Hint>
                    <Hint text="Gỡ xuất bản">
                      <button type="button" aria-label="Gỡ xuất bản" disabled={busy} onClick={handleUnpublishReport} className="rounded p-1 text-danger-fg hover:bg-danger/10">
                        <Link2Off className="size-3.5" />
                      </button>
                    </Hint>
                  </span>
                ) : (
                  <FxButton size="sm" variant="primary" icon={Share2} disabled={busy} onClick={openPublishModal}>
                    Xuất bản
                  </FxButton>
                )}
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto">
              {logMode !== 'violations' && (
                <ActivityLog
                  mode={logMode}
                  startedAt={attempt.started_at}
                  actions={actions}
                  keylog={keylog}
                  submissions={submissions}
                  violations={violations}
                  onSeek={(iso) => seekTo(new Date(iso).getTime())}
                />
              )}
              {logMode === 'violations' && violations.length === 0 && (
                <p className="flex items-center gap-2 px-4 py-6 text-[13px] text-muted-foreground">
                  <ShieldCheck className="size-4 text-success-fg" /> Phiên thi không ghi nhận vi phạm nào.
                </p>
              )}
              {logMode === 'violations' && listed.slice(0, more.count).map((g) => {
                const v = g.head;
                const sev = severityOf(v.severity);
                const reviewed = g.rows.every((x) => x.is_reviewed);
                const rs = reviewStatus({ ...v, is_reviewed: reviewed, is_false_positive: reviewed && g.rows.every((x) => x.is_false_positive) });
                const on = g.key === selGroup?.key;
                const all = g.rows.every((x) => checked.has(x.id));
                return (
                  <div
                    key={g.key}
                    className={cn('flex border-b border-border last:border-b-0', on ? 'bg-primary/8' : 'hover:bg-surface')}
                    style={{ boxShadow: `inset 3px 0 0 ${TONE_VAR[sev.tone]}` }}
                  >
                    <label className="flex shrink-0 cursor-pointer items-start py-3 pl-4">
                      <input type="checkbox" aria-label={`Chọn ${violationLabel(v.type)}`} checked={all} onChange={() => toggle(g)} className="size-3.5 accent-[var(--primary)]" />
                    </label>
                    <button type="button" onClick={() => setSelId(v.id)} className="flex min-w-0 flex-1 cursor-pointer flex-col gap-1 px-3 py-2.5 text-left">
                      <span className="flex items-center gap-2">
                        <span className="flex-1 truncate text-[13px] font-medium">
                          {violationLabel(v.type)}
                          {g.rows.length > 1 && <span className="ml-1.5 font-mono text-[11px] font-normal text-muted-foreground">×{g.rows.length}</span>}
                        </span>
                        <span className="font-mono text-[11px] text-muted-foreground">{clockOffset(attempt.started_at, v.timestamp)}</span>
                      </span>
                      <span className="flex items-center gap-2">
                        <span className={cn('flex-1 text-xs text-muted-foreground', panel.width >= 500 ? 'line-clamp-2' : 'truncate')}>{violationDetail(v.details) || sev.long}</span>
                        {rs.key !== 'pending' && (
                          <Pill tone={rs.tone} size="sm">
                            {rs.label}
                          </Pill>
                        )}
                      </span>
                    </button>
                  </div>
                );
              })}
              {logMode === 'violations' && listed.length === 0 && violations.length > 0 && <p className="px-4 py-6 text-center text-xs text-muted-foreground">Không có vi phạm ở mức này.</p>}
              {logMode === 'violations' && more.hasMore && (
                <div ref={more.sentinel} className="py-3 text-center text-xs text-muted-foreground">
                  Đang tải thêm…
                </div>
              )}
            </div>
            {logMode === 'violations' && !selGroup && violations.length > 0 && (
              <p className="flex shrink-0 items-center gap-1.5 border-t border-border px-4 py-2 text-[11px] text-muted-foreground">
                <ListChecks className="size-3.5" /> Chọn một vi phạm để xem minh chứng và duyệt.
              </p>
            )}
          </aside>
        )}
      </div>

      {selGroup && (
        <ViolationDrawer
          rows={selGroup.rows}
          startedAt={attempt.started_at}
          busy={busy}
          media={media}
          onClose={() => setSelId(0)}
          onPrev={selIndex > 0 ? () => setSelId(listed[selIndex - 1].head.id) : undefined}
          onNext={selIndex >= 0 && selIndex < listed.length - 1 ? () => setSelId(listed[selIndex + 1].head.id) : undefined}
          onDecide={decide}
          onSeek={(iso) => seekTo(new Date(iso).getTime())}
        />
      )}

      <ManualViolationModal
        attemptId={attempt.id}
        open={manual.open}
        at={manual.at}
        atLabel={manual.at !== null ? clockOffset(attempt.started_at, toIso(manual.at)) : undefined}
        onClose={() => setManual({ open: false, at: null })}
      />

      <Modal
        open={publishOpen}
        onClose={() => setPublishOpen(false)}
        width={620}
        title={violationReport?.is_published ? 'Cập nhật biên bản vi phạm' : 'Xuất bản biên bản vi phạm'}
      >
        <div className="flex flex-col gap-4">
          <div className="rounded-lg border border-border bg-surface p-3 text-xs text-muted-foreground">
            Biên bản được xuất bản thành một trang web có đường dẫn riêng để gửi thí sinh hoặc hội đồng thi. Trang gồm{' '}
            <strong className="text-foreground">các vi phạm được chọn</strong> và video camera, màn hình, camera điện thoại tại từng thời điểm vi phạm. Có thể gỡ xuất bản bất kỳ lúc nào.
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-semibold text-foreground">1. Kết luận xử lý phiên thi</label>
            <div className="grid grid-cols-3 gap-2">
              {[
                { key: 'no_violation' as const, label: 'Không vi phạm', sub: 'Bảo lưu 100% điểm', tone: 'border-success/40 bg-success/10 text-success-fg' },
                { key: 'warning' as const, label: 'Cảnh cáo vi phạm', sub: `Trừ ${reportDeduction}% điểm bài thi`, tone: 'border-warning/40 bg-warning/10 text-warning-fg' },
                { key: 'suspended' as const, label: 'Đình chỉ thi', sub: 'Hủy kết quả (0 điểm)', tone: 'border-danger/40 bg-danger/10 text-danger-fg' },
              ].map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => changeReportStatus(opt.key)}
                  className={cn(
                    'flex flex-col items-start gap-0.5 rounded-lg border p-2.5 text-left transition',
                    reportStatus === opt.key ? `${opt.tone} ring-2 ring-primary` : 'border-border bg-card hover:bg-surface',
                  )}
                >
                  <span className="text-xs font-bold">{opt.label}</span>
                  <span className="text-[11px] opacity-80">{opt.sub}</span>
                </button>
              ))}
            </div>
          </div>

          {reportStatus === 'warning' && (
            <div className="flex items-center gap-3 rounded-lg border border-warning/30 bg-warning/5 p-3">
              <label className="text-xs font-semibold text-foreground">Tỷ lệ trừ điểm cảnh cáo (%):</label>
              <div className="flex items-center gap-1.5">
                {[10, 25, 50, 75].map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    onClick={() => setReportDeduction(pct)}
                    className={cn(
                      'rounded px-2 py-1 text-xs font-semibold',
                      reportDeduction === pct ? 'bg-warning text-white' : 'border border-border bg-card hover:bg-muted',
                    )}
                  >
                    -{pct}%
                  </button>
                ))}
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={reportDeduction}
                  onChange={(e) => setReportDeduction(Math.min(100, Math.max(0, Number(e.target.value))))}
                  className="h-7 w-16 rounded border border-border bg-card px-2 text-center font-mono text-xs"
                />
              </div>
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-foreground">
                2. Vi phạm đưa vào biên bản ({checked.size} / {violations.length})
              </label>
              <div className="flex gap-2 text-[11px]">
                <button
                  type="button"
                  onClick={() => setChecked(new Set(violations.filter((v) => !v.is_false_positive).map((v) => v.id)))}
                  className=" font-medium text-primary hover:underline"
                >
                  Chọn mọi vi phạm hợp lệ
                </button>
                <span className="text-muted-foreground">·</span>
                <button
                  type="button"
                  onClick={() => setChecked(new Set(violations.filter((v) => v.is_reviewed && !v.is_false_positive).map((v) => v.id)))}
                  className="font-medium text-primary hover:underline"
                >
                  Chỉ vi phạm đã xác nhận
                </button>
                <span className="text-muted-foreground">·</span>
                <button type="button" onClick={() => setChecked(new Set())} className="text-muted-foreground hover:underline">
                  Bỏ chọn hết
                </button>
              </div>
            </div>
            <div className="max-h-40 overflow-y-auto rounded-lg border border-border bg-surface p-2">
              {violations.length === 0 ? (
                <div className="py-3 text-center text-xs text-muted-foreground">Phiên thi không có sự kiện vi phạm nào.</div>
              ) : (
                <div className="flex flex-col gap-1">
                  {violations.map((v) => {
                    const isTicked = checked.has(v.id);
                    const sev = severityOf(v.severity);
                    return (
                      <label
                        key={v.id}
                        className={cn(
                          'flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-xs',
                          isTicked ? 'bg-primary/10 font-medium' : 'hover:bg-muted/60',
                        )}
                      >
                        <input
                          type="checkbox"
                          checked={isTicked}
                          onChange={() =>
                            setChecked((prev) => {
                              const next = new Set(prev);
                              if (next.has(v.id)) next.delete(v.id);
                              else next.add(v.id);
                              return next;
                            })
                          }
                          className="size-3.5 accent-[var(--primary)]"
                        />
                        <Pill tone={sev.tone} size="sm">
                          {sev.label}
                        </Pill>
                        <span className="flex-1 truncate">{violationLabel(v.type)}</span>
                        <span className="font-mono text-[11px] text-muted-foreground">{clockOffset(attempt.started_at, v.timestamp)}</span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-semibold text-foreground">3. Kết luận của giảng viên / hội đồng thi</label>
            <textarea
              rows={3}
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value)}
              placeholder="Nhập kết luận xử lý và nhận xét chuyên môn…"
              className="w-full rounded-lg border border-border bg-card p-2.5 text-xs leading-relaxed focus:border-primary focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface px-3 py-2 text-xs">
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={reportNotifyStudent}
                onChange={(e) => setReportNotifyStudent(e.target.checked)}
                className="size-3.5 accent-[var(--primary)]"
              />
              <span>Gửi thông báo kèm đường dẫn biên bản cho thí sinh</span>
            </label>
            <div className="flex items-center gap-1.5">
              <span className="text-muted-foreground">Thời hạn link:</span>
              <select
                value={reportExpiresDays}
                onChange={(e) => setReportExpiresDays(Number(e.target.value))}
                className="h-7 rounded border border-border bg-card px-2 text-xs"
              >
                <option value={7}>7 ngày</option>
                <option value={30}>30 ngày</option>
                <option value={90}>90 ngày</option>
                <option value={365}>1 năm</option>
              </select>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            {violationReport?.is_published && (
              <FxButton variant="danger" icon={Link2Off} disabled={busy} onClick={handleUnpublishReport}>
                Gỡ xuất bản
              </FxButton>
            )}
            <FxButton onClick={() => setPublishOpen(false)} disabled={busy}>
              Đóng
            </FxButton>
            <FxButton variant="primary" icon={Globe} disabled={busy} onClick={submitPublishReport}>
              {violationReport?.is_published ? 'Cập nhật biên bản' : 'Xuất bản biên bản'}
            </FxButton>
          </div>
        </div>
      </Modal>

      <Modal open={metricsOpen} onClose={() => setMetricsOpen(false)} width={680} title={`Thống kê vi phạm: ${attempt.user.name}`}>
        {(() => {
          const tp = violations.filter((v) => v.is_reviewed && !v.is_false_positive).length;
          const fp = violations.filter((v) => v.is_false_positive).length;
          const unverified = violations.filter((v) => !v.is_reviewed && !v.is_false_positive).length;
          const precision = tp + fp > 0 ? ((tp / (tp + fp)) * 100).toFixed(1) : '—';

          const byType = Object.entries(
            violations.reduce<Record<string, { total: number; tp: number; fp: number; pending: number }>>((acc, v) => {
              const cur = acc[v.type] ?? { total: 0, tp: 0, fp: 0, pending: 0 };
              cur.total += 1;
              if (v.is_false_positive) cur.fp += 1;
              else if (v.is_reviewed) cur.tp += 1;
              else cur.pending += 1;
              acc[v.type] = cur;
              return acc;
            }, {}),
          ).sort((a, b) => b[1].total - a[1].total);

          const perfSamples = typing.filter((l) => typeof l.cpu === 'number' || typeof l.ram === 'number');
          const avgCpu = perfSamples.length ? Math.round(perfSamples.reduce((s, x) => s + (x.cpu ?? 0), 0) / perfSamples.length) : null;
          const peakCpu = perfSamples.length ? Math.max(...perfSamples.map((x) => x.cpu ?? 0)) : null;
          const avgRam = perfSamples.length ? Math.round(perfSamples.reduce((s, x) => s + (x.ram ?? 0), 0) / perfSamples.length) : null;
          const totalKeys = typing.reduce((s, x) => s + x.keys, 0);
          const totalClicks = typing.reduce((s, x) => s + (x.clicks ?? 0), 0);

          return (
            <div className="flex flex-col gap-4">
              <div className="grid grid-cols-4 gap-2.5">
                <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-center">
                  <div className="text-xl font-bold text-emerald-700 dark:text-emerald-300">{tp}</div>
                  <div className="text-[11px] font-medium text-muted-foreground">Đã xác nhận</div>
                </div>
                <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-center">
                  <div className="text-xl font-bold text-rose-700 dark:text-rose-300">{fp}</div>
                  <div className="text-[11px] font-medium text-muted-foreground">Báo nhầm</div>
                </div>
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-center">
                  <div className="text-xl font-bold text-amber-700 dark:text-amber-300">{unverified}</div>
                  <div className="text-[11px] font-medium text-muted-foreground">Chờ duyệt</div>
                </div>
                <div className="rounded-lg border border-primary/30 bg-primary/10 p-3 text-center">
                  <div className="text-xl font-bold text-primary">{precision}{precision !== '—' ? '%' : ''}</div>
                  <div className="text-[11px] font-medium text-muted-foreground">Tỷ lệ cảnh báo đúng</div>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2.5 rounded-lg border border-border bg-surface p-3 text-xs">
                <div>
                  <span className="text-muted-foreground">Máy thí sinh:</span>
                  <div className="mt-0.5 font-mono font-semibold">
                    {avgCpu !== null ? `CPU TB ${avgCpu}% (Đỉnh ${peakCpu}%) · RAM ${avgRam}%` : 'Chưa có mẫu đo'}
                  </div>
                </div>
                <div>
                  <span className="text-muted-foreground">Thao tác:</span>
                  <div className="mt-0.5 font-mono font-semibold">
                    {totalKeys} phím · {totalClicks} nhấp chuột
                  </div>
                </div>
                <div>
                  <span className="text-muted-foreground">Điểm rủi ro:</span>
                  <div className="mt-0.5 font-mono font-semibold text-danger-fg">{attempt.risk_score} điểm</div>
                </div>
              </div>

              <div>
                <div className="mb-2 text-xs font-semibold">Theo loại vi phạm ({byType.length} loại)</div>
                <div className="max-h-60 overflow-y-auto rounded-lg border border-border">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-border bg-surface text-[11px] text-muted-foreground">
                        <th className="px-3 py-2">Loại vi phạm</th>
                        <th className="px-2 py-2 text-center">Tổng</th>
                        <th className="px-2 py-2 text-center text-emerald-700">Xác nhận</th>
                        <th className="px-2 py-2 text-center text-rose-700">Báo nhầm</th>
                        <th className="px-2 py-2 text-center text-amber-700">Chờ duyệt</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {byType.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-4 text-center text-muted-foreground">
                            Không có cảnh báo vi phạm nào trong phiên thi này.
                          </td>
                        </tr>
                      ) : (
                        byType.map(([type, stat]) => (
                          <tr key={type} className="hover:bg-surface/60">
                            <td className="px-3 py-2">
                              <div className="font-medium">{violationLabel(type)}</div>
                              <div className="font-mono text-[10px] text-muted-foreground">{type}</div>
                            </td>
                            <td className="px-2 py-2 text-center font-mono font-bold">{stat.total}</td>
                            <td className="px-2 py-2 text-center font-mono text-emerald-700">{stat.tp}</td>
                            <td className="px-2 py-2 text-center font-mono text-rose-700">{stat.fp}</td>
                            <td className="px-2 py-2 text-center font-mono text-amber-700">{stat.pending}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          );
        })()}
      </Modal>

    </AdminLayout>
  );
}

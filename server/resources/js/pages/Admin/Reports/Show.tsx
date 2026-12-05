
import React from 'react';
import { router } from '@inertiajs/react';
import { Download, EllipsisVertical, Eye, Settings2, ShieldAlert, Users } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useViolationFeed, type FeedRow } from '@/hooks/use-violation-feed';
import { formatDateTime, formatTime } from '@/lib/datetime';
import AdminLayout from '@/layouts/AdminLayout';
import { ActivityHeatmap } from '@/components/foxy/activity-heatmap';
import { type TeamItem } from '@/components/team-switcher';
import { FxButton, IconButton, PageHeader, Panel, Pill, type Tone } from '@/components/foxy/ui';
import { useLiveRoom } from '@/hooks/use-live-room';
import { FxList } from '@/components/foxy/fx-list';
import { ATTEMPT_STATUS, initials, reviewStatus, severityOf, violationDetail, violationLabel } from '@/components/foxy/domain';
import { EXAM_STATUS } from '@/components/foxy/exam-form';

interface Props {
  user: any;
  teams: TeamItem[];
  exam: {
    id: number;
    title: string;
    code: string;
    type: string;
    status: string;
    duration_minutes: number;
    course_name?: string;
    course_code?: string;
    organization_name?: string;
    attempts_count?: number;
    violations_count?: number;
  };
  attempts: {
    id: number;
    user_id: number;
    user_name: string;
    user_username: string;
    avatar?: string;
    attempt_number?: number;
    ended_reason?: string | null;
    voided?: boolean;
    status: string;
    score?: number;
    started_at?: string;
    submitted_at?: string;
    violations_count: number;
  }[];
  violations_total?: number;
  violations_pending?: number;
  violations: {
    id: number;
    attempt_id: number;
    student_name: string;
    student_username: string;
    type: string;
    severity: string;
    details?: unknown;
    timestamp: string;
    is_reviewed: boolean;
    is_false_positive?: boolean;
  }[];
}

/** Báo cáo kỳ thi: điểm, lượt làm bài và vi phạm của toàn phòng. */
const HUB_STATUS: Record<string, { label: string; tone: Tone }> = {
  online: { label: 'Đang làm', tone: 'success' },
  away: { label: 'Rời cửa sổ', tone: 'warning' },
  offline: { label: 'Mất kết nối', tone: 'neutral' },
  paused: { label: 'Tạm dừng', tone: 'info' },
  ended: { label: 'Đã kết thúc', tone: 'info' },
};

export default function ExamReportShow({ user, teams, exam, attempts = [], violations: head = [], violations_total = 0, violations_pending = 0 }: Props) {
  const feed = useViolationFeed(exam.id, head as FeedRow[]);
  const violations = feed.rows as unknown as Props['violations'];
  // the session list shows what the clients really report, not the stored status (falls back when realtime is off)
  const rt = useLiveRoom(exam.id, exam.status === 'IN_PROGRESS' || attempts.some((a) => a.status === 'IN_PROGRESS'));
  const isCode = exam.type !== 'QUIZ';
  const st = EXAM_STATUS[exam.status] ?? { label: exam.status, tone: 'neutral' as const };
  const submitted = attempts.filter((a) => !a.voided && a.status === 'SUBMITTED' || a.status === 'FORCE_ENDED');
  const scores = submitted.map((a) => Number(a.score ?? 0));
  const avg = scores.length ? scores.reduce((s, x) => s + x, 0) / scores.length : 0;
  const pending = violations_pending;

  return (
    <AdminLayout
      user={user}
      teams={teams}
      currentTab="live"
      title={`Báo cáo · ${exam.title}`}
      breadcrumbs={[{ label: 'Giám sát kỳ thi', href: '/admin/live' }, { label: exam.title }]}
    >
      <PageHeader
        onBack={() => router.visit('/admin/live')}
        title={exam.title}
        badges={
          <>
            <Pill tone={isCode ? 'brand' : 'info'}>{isCode ? 'Lập trình' : 'Phổ thông'}</Pill>
            <Pill tone={st.tone}>{st.label}</Pill>
          </>
        }
        desc={
          <>
            Phòng <span className="font-mono text-foreground">{exam.code}</span>
            {exam.course_code && ` · ${exam.course_code}`}
            {exam.organization_name && ` · ${exam.organization_name}`} · {exam.duration_minutes} phút
          </>
        }
        actions={
          <>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <FxButton icon={EllipsisVertical}>Thao tác</FxButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-52">
                <DropdownMenuItem asChild className="cursor-pointer gap-2">
                  <a href={`/admin/reports/${exam.id}/export/attempts.csv`}>
                    <Download className="size-4" /> Tải CSV kết quả
                  </a>
                </DropdownMenuItem>
                <DropdownMenuItem asChild className="cursor-pointer gap-2">
                  <a href={`/admin/reports/${exam.id}/export/violations.csv`}>
                    <Download className="size-4" /> Tải CSV vi phạm
                  </a>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem className="cursor-pointer gap-2" onClick={() => router.visit(`/admin/exams/${exam.id}`)}>
                  <Settings2 className="size-4" /> Chi tiết kỳ thi
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <FxButton variant="primary" icon={Eye} onClick={() => router.visit(`/admin/exams/${exam.id}/live`)}>
              Giám sát trực tiếp
            </FxButton>
          </>
        }
      />

      <div className="grid gap-px overflow-hidden rounded-xl border border-border bg-border" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(140px,1fr))' }}>
        {[
          ['Lượt làm bài', attempts.length],
          ['Đã nộp', submitted.length],
          ['Điểm trung bình', avg.toFixed(2)],
          ['Điểm cao nhất', scores.length ? Math.max(...scores) : '—'],
          ['Vi phạm', violations_total],
          ['Chờ duyệt', pending],
        ].map(([k, v]) => (
          <div key={String(k)} className="flex flex-col gap-1 bg-card px-4 py-3.5">
            <span className="text-xs text-muted-foreground">{k}</span>
            <span className="text-[22px] font-bold tabular-nums">{v}</span>
          </div>
        ))}
      </div>

      <FxList
        rows={attempts}
        searchText={(a) => `${a.user_name} ${a.user_username}`}
        searchPlaceholder="Tìm thí sinh / MSSV…"
        filters={[
          {
            key: 'st',
            label: 'Trạng thái',
            options: Object.entries(ATTEMPT_STATUS).map(([value, s]) => ({ value, label: s.label })),
            test: (a, v) => a.status === v,
          },
        ]}
        onRowClick={(a) => router.visit(`/admin/attempts/${a.id}`)}
        empty={{ icon: Users, title: 'Chưa có thí sinh làm bài' }}
        columns={[
          {
            key: 'name',
            label: 'Thí sinh',
            width: 'minmax(220px,2fr)',
            render: (a) => (
              <div className="flex min-w-0 items-center gap-2.5">
                {a.avatar ? (
                  <img src={a.avatar} alt="" className="size-8 rounded-full bg-muted object-cover" />
                ) : (
                  <span className="flex size-8 items-center justify-center rounded-full bg-muted text-xs font-semibold">{initials(a.user_name)}</span>
                )}
                <div className="min-w-0">
                  <div className="truncate font-medium">{a.user_name}</div>
                  <div className="truncate font-mono text-xs text-muted-foreground">{a.user_username}</div>
                </div>
              </div>
            ),
          },
          { key: 'no', label: 'Lần', width: '56px', hideOnMobile: true, render: (a) => <span className="font-mono text-xs">#{a.attempt_number ?? 1}</span> },
          { key: 'start', label: 'Bắt đầu', width: '150px', hideOnMobile: true, render: (a) => <span className="font-mono text-xs text-muted-foreground">{formatDateTime(a.started_at)}</span> },
          { key: 'sub', label: 'Nộp bài', width: '150px', render: (a) => <span className="font-mono text-xs text-muted-foreground">{formatDateTime(a.submitted_at)}</span> },
          {
            key: 'st',
            label: 'Trạng thái',
            width: '120px',
            render: (a) => {
              if (a.status === 'IN_PROGRESS' && rt.state === 'live') {
                const h = rt.rows[a.id];
                const hs = HUB_STATUS[h?.status ?? 'offline'];
                return <Pill tone={hs.tone}>{hs.label}</Pill>;
              }
              if (a.voided) return <Pill tone="danger">Đã hủy</Pill>;
              if (a.status === 'SUBMITTED' && a.ended_reason === 'ABSENT') return <Pill tone="warning">Vắng thi</Pill>;
              if (a.status === 'SUBMITTED' && a.ended_reason === 'TIME_UP') return <Pill tone="info">Hết giờ, tự thu</Pill>;
              const s = ATTEMPT_STATUS[a.status] ?? { label: a.status, tone: 'neutral' as const };
              return <Pill tone={s.tone}>{s.label}</Pill>;
            },
          },
          {
            key: 'viol',
            label: 'Vi phạm',
            width: '80px',
            render: (a) => (a.violations_count ? <Pill tone="danger">{a.violations_count}</Pill> : <span className="text-muted-foreground">0</span>),
          },
          { key: 'score', label: 'Điểm', width: '70px', align: 'right', render: (a) => <span className="font-semibold tabular-nums">{a.score ?? '—'}</span> },
        ]}
        actions={(a) => (
          <>
            <IconButton icon={ShieldAlert} label="Phiên thi & vi phạm" onClick={() => router.visit(`/admin/attempts/${a.id}`)} />
            {isCode && <IconButton icon={Eye} label="Xem bài làm" onClick={() => router.visit(`/admin/attempts/${a.id}/submissions`)} />}
          </>
        )}
      />

      <ActivityHeatmap examId={exam.id} live={exam.status === 'IN_PROGRESS' || attempts.some((a) => a.status === 'IN_PROGRESS')} />

      <Panel padded={false} className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <span className="font-semibold">Vi phạm trong kỳ thi</span>
          <span className="text-xs text-muted-foreground">{pending} chờ duyệt</span>
        </div>
        <div className="max-h-[560px] overflow-y-auto">
        {violations.length === 0 && <div className="px-4 py-8 text-center text-[13px] text-muted-foreground">Chưa ghi nhận vi phạm nào.</div>}
        {violations.map((v) => {
          const sev = severityOf(v.severity);
          const rs = reviewStatus(v);
          return (
            <button
              key={v.id}
              type="button"
              onClick={() => router.visit(`/admin/attempts/${v.attempt_id}?violation=${v.id}`)}
              className="flex w-full cursor-pointer items-center gap-3 border-b border-border px-4 py-2.5 text-left last:border-b-0 hover:bg-surface"
            >
              <span className="hidden w-[68px] shrink-0 font-mono text-[11px] text-muted-foreground sm:block">{formatTime(v.timestamp, true)}</span>
              <Pill tone={sev.tone} size="sm">
                {sev.label}
              </Pill>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-medium">{violationLabel(v.type)}</div>
                <div className="truncate text-xs text-muted-foreground">
                  {v.student_name}
                  {violationDetail(v.details) && ` · ${violationDetail(v.details)}`}
                </div>
              </div>
              <Pill tone={rs.tone}>{rs.label}</Pill>
            </button>
          );
        })}
        {feed.hasMore && (
          <div ref={feed.sentinel} className="py-3 text-center text-xs text-muted-foreground">
            Đang tải thêm…
          </div>
        )}
        </div>
      </Panel>
    </AdminLayout>
  );
}

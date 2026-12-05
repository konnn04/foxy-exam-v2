import { useState } from 'react';
import { ChevronDown, Cpu, GraduationCap, TriangleAlert } from 'lucide-react';
import { initials } from '@/components/foxy/domain';
import { Pill } from '@/components/foxy/ui';
import { formatDateTime } from '@/lib/datetime';
import { cn } from '@/lib/utils';

export interface PrecheckRow {
  id: number;
  at: string | null;
  passed: boolean;
  used: boolean;
  reasons: string[];
  ip: string | null;
  os: string | null;
  vm: boolean;
  vm_vendor: string | null;
  remote: boolean;
  camera: string | null;
}

export interface ProfileUser {
  id?: number | null;
  name: string;
  username: string;
  email?: string | null;
  has_face_photo?: boolean;
  face_state?: 'enrolled' | 'missing_file' | 'none';
  face_enrolled_at?: string | null;
  total_attempts?: number;
  total_violations?: number;
  enrolled_courses?: { id: number; code: string; name: string }[];
}

function Fact({ label, value, mono }: { label: string; value: React.ReactNode; mono?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-[11px] text-muted-foreground">{label}</dt>
      <dd className={cn('break-words text-[13px]', mono && 'font-mono')}>{value}</dd>
    </div>
  );
}

/** Who sat the attempt and on which machine: identity, history, the computer and every device check, in one place. */
export function AttemptProfile({
  user,
  attemptNumber,
  device,
  shared,
  prechecks,
}: {
  user: ProfileUser;
  attemptNumber: number;
  device: Record<string, unknown> | null;
  shared: { attempt_id: number; name: string | null; username: string | null }[];
  prechecks: PrecheckRow[];
}) {
  const [more, setMore] = useState(false);
  const d = device ?? {};
  const env = (d.env ?? null) as { vm?: { detected?: boolean; vendor?: string } } | null;
  const machine: [string, unknown][] = [
    ['Tên máy', d.hostname],
    ['Hệ điều hành', d.os],
    ['Ứng dụng thi', d.client_version || d.app_version || d.version],
    ['CPU', d.cpu_model ? `${d.cpu_model}${d.cores ? `, ${d.cores} luồng` : ''}` : null],
    ['RAM', d.ram_total_mb ? `${Math.round(Number(d.ram_total_mb) / 1024)} GB` : null],
    ['Màn hình', d.screen],
    ['Địa chỉ IP', d.ip],
    ['Mã thiết bị', d.fingerprint ? String(d.fingerprint).slice(0, 12) : null],
    ['Máy ảo', env ? (env.vm?.detected ? `Có${env.vm.vendor ? ` (${env.vm.vendor})` : ''}` : 'Không') : null],
  ];
  const facts = machine.filter(([, v]) => v !== null && v !== undefined && v !== '');
  const courses = user.enrolled_courses ?? [];

  return (
    <section className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="grid gap-px bg-border md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div className="flex flex-col gap-3 bg-card p-4">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold">
            <GraduationCap className="size-4 text-muted-foreground" /> Thí sinh
          </h3>
          <div className="flex items-center gap-3">
            {user.has_face_photo && user.id ? (
              <img src={`/admin/users/${user.id}/face-photo`} alt={`Ảnh khuôn mặt đã đăng ký của ${user.name}`} className="size-14 shrink-0 rounded-lg border border-border object-cover" />
            ) : (
              <div className="flex size-14 shrink-0 items-center justify-center rounded-lg bg-muted font-semibold">{initials(user.name)}</div>
            )}
            <div className="min-w-0">
              <div className="truncate font-semibold">{user.name}</div>
              <div className="truncate font-mono text-xs text-muted-foreground">{user.username}</div>
              {user.email && <div className="truncate text-xs text-muted-foreground">{user.email}</div>}
            </div>
          </div>
          <dl className="grid grid-cols-3 gap-3">
            <Fact label="Lần thi" value={`Lần ${attemptNumber}`} />
            <Fact label="Tổng lượt thi" value={user.total_attempts ?? 1} />
            <Fact label="Vi phạm tích lũy" value={<span className={cn((user.total_violations ?? 0) > 0 && 'text-danger-fg')}>{user.total_violations ?? 0}</span>} />
          </dl>
          <Pill tone={user.has_face_photo ? 'success' : user.face_state === 'missing_file' ? 'danger' : 'warning'} size="sm" className="self-start">
            {user.has_face_photo
              ? `Đã đăng ký khuôn mặt${user.face_enrolled_at ? ` · ${formatDateTime(user.face_enrolled_at)}` : ''}`
              : user.face_state === 'missing_file'
                ? 'Đã đăng ký nhưng thiếu ảnh trên máy chủ'
                : 'Chưa đăng ký khuôn mặt'}
          </Pill>
        </div>

        <div className="flex flex-col gap-3 bg-card p-4">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold">
            <Cpu className="size-4 text-muted-foreground" /> Thiết bị
          </h3>
          {facts.length > 0 ? (
            <dl className="grid gap-x-4 gap-y-2.5" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(140px,1fr))' }}>
              {facts.map(([k, v]) => (
                <Fact key={k} label={k} value={String(v)} mono={k !== 'Hệ điều hành'} />
              ))}
            </dl>
          ) : (
            <p className="text-xs text-muted-foreground">Chưa nhận được thông tin máy của thí sinh.</p>
          )}
          {shared.length > 0 && (
            <p className="flex items-start gap-2 rounded-lg bg-danger/10 px-3 py-2 text-xs text-danger-fg">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
              Cùng một máy với {shared.map((s) => `${s.name ?? s.username} (${s.username})`).join(', ')} trong kỳ thi này.
            </p>
          )}
        </div>
      </div>

      {(prechecks.length > 0 || courses.length > 0) && (
        <>
          <button
            type="button"
            onClick={() => setMore((m) => !m)}
            aria-expanded={more}
            className="flex w-full cursor-pointer items-center gap-2 border-t border-border px-4 py-2.5 text-left text-xs font-medium text-muted-foreground hover:bg-surface"
          >
            Lịch sử kiểm tra thiết bị ({prechecks.length}) và lớp học phần ({courses.length})
            <ChevronDown className={cn('ml-auto size-4 transition-transform', more && 'rotate-180')} />
          </button>
          {more && (
            <div className="grid gap-4 border-t border-border p-4 md:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
              <div className="flex flex-col gap-1.5">
                <span className="text-xs font-medium">Kiểm tra thiết bị trước khi thi, mới nhất trước</span>
                {prechecks.length === 0 ? (
                  <p className="text-xs text-muted-foreground">Không có lần kiểm tra nào.</p>
                ) : (
                  <ul className="flex flex-col divide-y divide-border rounded-lg border border-border text-xs">
                    {prechecks.map((p) => (
                      <li key={p.id} className="flex flex-wrap items-center gap-x-2.5 gap-y-1 px-3 py-2">
                        <span className="font-mono text-muted-foreground">{formatDateTime(p.at)}</span>
                        {p.passed ? (
                          <Pill tone={p.used ? 'success' : 'neutral'} size="sm">
                            {p.used ? 'Đạt, đã vào thi' : 'Đạt, chưa dùng'}
                          </Pill>
                        ) : (
                          <Pill tone="danger" size="sm">
                            Bị từ chối
                          </Pill>
                        )}
                        <span className="text-muted-foreground">
                          {[p.os, p.ip, p.camera].filter(Boolean).join(', ')}
                          {p.vm ? `, máy ảo${p.vm_vendor ? ` (${p.vm_vendor})` : ''}` : ''}
                          {p.remote ? ', điều khiển từ xa' : ''}
                        </span>
                        {p.reasons.length > 0 && <span className="w-full text-danger-fg">{p.reasons.join(' ')}</span>}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="flex flex-col gap-1.5">
                <span className="text-xs font-medium">Lớp học phần đang theo học</span>
                {courses.length === 0 ? (
                  <p className="text-xs text-muted-foreground">Chưa ghi danh lớp nào.</p>
                ) : (
                  <ul className="flex max-h-48 flex-col divide-y divide-border overflow-y-auto rounded-lg border border-border text-xs">
                    {courses.map((c) => (
                      <li key={c.id} className="flex items-center justify-between gap-2 px-3 py-2">
                        <span className="truncate">{c.name}</span>
                        <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[11px]">{c.code}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}

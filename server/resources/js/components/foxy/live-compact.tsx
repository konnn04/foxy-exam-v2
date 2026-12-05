import React, { useState } from 'react';
import { router } from '@inertiajs/react';
import {
  AppWindow,
  Ban,
  Camera,
  CameraOff,
  ChevronDown,
  ClipboardPaste,
  Copy,
  Cpu,
  Ear,
  EyeOff,
  Gauge,
  Hand,
  Keyboard,
  MemoryStick,
  Monitor,
  MonitorOff,
  MonitorSmartphone,
  Plug,
  RotateCcw,
  ScanFace,
  ShieldAlert,
  Smartphone,
  Target,
  TriangleAlert,
  UserX,
  Users,
  Wifi,
  WifiOff,
  type LucideIcon,
} from 'lucide-react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { hhmmss, severityOf, violationDetail, violationLabel } from '@/components/foxy/domain';
import { cn } from '@/lib/utils';

export interface FeedEvent {
  id: number;
  attempt_id: number;
  type: string;
  severity: string;
  details: unknown;
  student_name: string;
  timestamp: string | null;
}

const ICON: Record<string, LucideIcon> = {
  BULK_PASTE: ClipboardPaste,
  SYNTHETIC_INPUT: Keyboard,
  TAB_SWITCH: AppWindow,
  WINDOW_LOST_FOCUS: AppWindow,
  DEVTOOLS_OPENED: ShieldAlert,
  MULTIPLE_KEYBOARDS: Keyboard,
  FACE_MISMATCH: ScanFace,
  MULTIPLE_PEOPLE: Users,
  NO_FACE_DETECTED: UserX,
  FACE_TOO_FAR: UserX,
  FACE_NOT_LIVE: ScanFace,
  PROHIBITED_DEVICE: Smartphone,
  BANNED_APP: Ban,
  APP_NOT_ALLOWED: Ban,
  MULTIPLE_MONITORS: Monitor,
  CAPTURE_DEVICE: Plug,
  DEVICE_CHANGED: Plug,
  SYSTEM_SHORTCUT: Keyboard,
  LOOKING_AWAY: EyeOff,
  GAZE_AWAY: EyeOff,
  SPOT_CHECK_FAILED: Target,
  PHONE_DISCONNECTED: MonitorSmartphone,
  PHONE_SCREEN_OFF: MonitorSmartphone,
  PHONE_ORIENTATION_INVALID: MonitorSmartphone,
  PHONE_MOVED: Hand,
  CAMERA_TAMPERED: Camera,
  CAMERA_LOST: CameraOff,
  SCREEN_SHARE_STOPPED: MonitorOff,
  COPY_ATTEMPT: Copy,
  SPEECH_DETECTED: Ear,
  OFFLINE_TOO_LONG: WifiOff,
  IP_CHANGED: Wifi,
  DEVICE_RESTARTED: RotateCcw,
};

const TONE_TEXT: Record<string, string> = {
  danger: 'bg-danger/15 text-danger-fg',
  warning: 'bg-warning/15 text-warning-fg',
  info: 'bg-info/15 text-info-fg',
  violet: 'bg-violet/15 text-violet-fg',
  success: 'bg-success/15 text-success-fg',
};

/** Hover (or keyboard focus) text; without text the child is shown as is. Needs a TooltipProvider above it. */
export function Hint({ text, children, side = 'top' }: { text: React.ReactNode; children: React.ReactElement; side?: 'top' | 'bottom' | 'left' | 'right' }) {
  if (!text) return children;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side={side} className="max-w-xs text-xs leading-relaxed">
        {text}
      </TooltipContent>
    </Tooltip>
  );
}

function TypeIcon({ type, severity }: { type: string; severity: string }) {
  const Icon = ICON[type] ?? TriangleAlert;
  const sev = severityOf(severity);
  return (
    <Hint
      text={
        <>
          <span className="font-mono">{type}</span> · mức {sev.long.toLowerCase()}
        </>
      }
    >
      <span tabIndex={0} className={cn('grid size-7 shrink-0 place-items-center rounded-md', TONE_TEXT[sev.tone] ?? 'bg-muted text-muted-foreground')}>
        <Icon className="size-3.5" />
      </span>
    </Hint>
  );
}

/** Same candidate, same kind of event, one right after another: one row with a count. */
type Group = { key: string; rows: FeedEvent[] };

function groupFeed(feed: FeedEvent[]): Group[] {
  const out: Group[] = [];
  for (const f of feed) {
    const last = out[out.length - 1];
    if (last && last.rows[0].attempt_id === f.attempt_id && last.rows[0].type === f.type) last.rows.push(f);
    else out.push({ key: String(f.id), rows: [f] });
  }
  return out;
}

const open = (f: FeedEvent) => router.visit(`/admin/attempts/${f.attempt_id}?violation=${f.id}`);

/** The violation stream: an icon per kind (code and level on hover), one line per event, repeats folded and expandable. */
export function CompactFeed({ feed }: { feed: FeedEvent[] }) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  return (
    <>
      {groupFeed(feed).map(({ key, rows }) => {
        const f = rows[0];
        const detail = violationDetail(f.details);
        const many = rows.length > 1;
        const isOpen = !!expanded[key];
        return (
          <div key={key} className="border-b border-border last:border-b-0">
            <div className="flex items-center gap-2.5 px-3 py-2 hover:bg-surface">
              <TypeIcon type={f.type} severity={f.severity} />
              <button type="button" onClick={() => open(f)} className="flex min-w-0 flex-1 cursor-pointer flex-col text-left">
                <span className="flex items-baseline gap-1.5">
                  <span className="truncate text-[13px] font-medium">{violationLabel(f.type)}</span>
                  {many && <span className="shrink-0 rounded bg-muted px-1 font-mono text-[10px] text-muted-foreground">×{rows.length}</span>}
                </span>
                <span className="truncate text-xs text-muted-foreground">{f.student_name}</span>
              </button>
              <Hint text={detail || null} side="left">
                <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{hhmmss(f.timestamp)}</span>
              </Hint>
              {(many || detail) && (
                <button
                  type="button"
                  aria-label={isOpen ? 'Thu gọn' : 'Xem chi tiết'}
                  aria-expanded={isOpen}
                  onClick={() => setExpanded((e) => ({ ...e, [key]: !isOpen }))}
                  className="grid size-6 shrink-0 cursor-pointer place-items-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <ChevronDown className={cn('size-3.5 transition-transform', isOpen && 'rotate-180')} />
                </button>
              )}
            </div>
            {isOpen && (
              <ul className="flex flex-col gap-1 bg-surface/50 py-1.5 pl-[52px] pr-3">
                {rows.map((r) => (
                  <li key={r.id}>
                    <button type="button" onClick={() => open(r)} className="flex w-full cursor-pointer gap-2 text-left text-xs text-muted-foreground hover:text-foreground">
                      <span className="shrink-0 font-mono">{hhmmss(r.timestamp)}</span>
                      <span className="min-w-0 break-words">{violationDetail(r.details) || violationLabel(r.type)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </>
  );
}

export interface HubStats {
  latency_ms?: number | null;
  attention?: number | null;
  faces?: number | null;
  cpu?: number | null;
  ram?: number | null;
  camera?: boolean | null;
  screen?: boolean | null;
}

/** The tile's live numbers as small icons, meaning on hover. Problems are red, normal values stay quiet. */
export function HubChips({ hub }: { hub: HubStats }) {
  const chips: { icon: LucideIcon; value?: string; tip: string; bad?: boolean }[] = [];
  if (hub.latency_ms != null) chips.push({ icon: Gauge, value: `${hub.latency_ms}`, tip: `Độ trễ kết nối ${hub.latency_ms} ms`, bad: hub.latency_ms > 800 });
  if (hub.attention != null) chips.push({ icon: Target, value: `${hub.attention}%`, tip: `Mức tập trung vào bài: ${hub.attention}%`, bad: hub.attention < 40 });
  if (hub.faces != null && hub.faces !== 1)
    chips.push({ icon: hub.faces === 0 ? UserX : Users, value: `${hub.faces}`, tip: hub.faces === 0 ? 'Không thấy khuôn mặt' : `${hub.faces} khuôn mặt trong khung hình`, bad: true });
  if (hub.cpu != null) chips.push({ icon: Cpu, value: `${hub.cpu}%`, tip: `CPU máy thí sinh ${hub.cpu}%`, bad: hub.cpu > 90 });
  if (hub.ram != null) chips.push({ icon: MemoryStick, value: `${hub.ram}%`, tip: `RAM máy thí sinh ${hub.ram}%`, bad: hub.ram > 90 });
  if (hub.camera === false) chips.push({ icon: CameraOff, tip: 'Mất camera', bad: true });
  if (hub.screen === false) chips.push({ icon: MonitorOff, tip: 'Mất chia sẻ màn hình', bad: true });
  return (
    <span className="flex flex-wrap items-center justify-end gap-x-2 gap-y-0.5">
      {chips.map((c) => (
        <Hint key={c.tip} text={c.tip}>
          <span tabIndex={0} className={cn('inline-flex items-center gap-0.5', c.bad && 'text-danger-fg')}>
            <c.icon className="size-3" />
            {c.value}
          </span>
        </Hint>
      ))}
    </span>
  );
}

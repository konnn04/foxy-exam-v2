import {
  Expand,
  FastForward,
  Flag,
  LayoutGrid,
  Loader2,
  Maximize,
  Minimize2,
  Maximize2,
  Monitor,
  Pause,
  PictureInPicture2,
  Play,
  Radio,
  RefreshCw,
  Rewind,
  Scissors,
  Smartphone,
  Video,
  Volume1,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { type RemoteTrack } from 'livekit-client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Hint, Modal } from '@/components/foxy/ui';
import { ViolationEvidence } from '@/components/foxy/violation-evidence';
import { useAttemptLiveVideo } from '@/hooks/use-live-video';
import { useAttemptRecordings, type RecordingInfo } from '@/hooks/use-recordings';
import { cn } from '@/lib/utils';

const LEAD_IN_S = 3;
const CLIP_PAD_S = 15;
const DRIFT_S = 0.35;
const RATES = [0.5, 1, 1.5, 2, 4];

type StreamKey = 'camera' | 'screen' | 'camera2';
type Size = 'grid' | 'primary' | 'full';

const SIZE_CLASS: Record<Size, string> = {
  grid: 'aspect-[16/10]',
  primary: 'aspect-video max-h-[480px]',
  full: 'max-h-[72vh] min-h-[40vh]',
};

function pick(list: RecordingInfo[], at: number | null): RecordingInfo | null {
  if (list.length === 0) return null;
  if (at !== null) {
    const hit = list.find((r) => r.started_at && at >= r.started_at && (!r.ended_at || at <= r.ended_at + 2000));
    if (hit) return hit;
  }
  return list[0];
}

const segEnd = (r: RecordingInfo) => r.ended_at ?? (r.started_at ?? 0) + Math.max(1000, r.duration_ms);

/** Between two recordings of the same stream: the candidate's connection dropped and came back. */
function gapText(list: RecordingInfo[], t: number): string {
  const before = list.some((r) => r.started_at && segEnd(r) < t);
  const next = list.filter((r) => r.started_at && r.started_at > t).sort((a, b) => a.started_at! - b.started_at!)[0];
  if (before && next) return `Mất kết nối · có hình lại sau ${Math.max(1, Math.round((next.started_at! - t) / 1000))} giây`;
  if (before) return 'Mất kết nối · không có hình đến hết phiên';
  return 'Không có bản ghi ở thời điểm này';
}

interface Clock {
  t: number | null;
  playing: boolean;
  rate: number;
}

interface Audio {
  volume: number;
  muted: boolean;
}

/** The small buttons in the corner of a video tile: open it large, or put it full screen. */
function TileActions({ onExpand, target }: { onExpand?: () => void; target: React.RefObject<HTMLDivElement | null> }) {
  const full = () => {
    const el = target.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    else void el.requestFullscreen().catch(() => undefined);
  };
  return (
    <span className="absolute right-2 top-2 flex gap-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
      {onExpand && (
        <Hint text="Xem lớn">
          <button
            type="button"
            aria-label="Xem lớn"
            onClick={(e) => {
              e.stopPropagation();
              onExpand();
            }}
            className="rounded bg-black/65 p-1.5 text-white hover:bg-black/85"
          >
            <Expand className="size-3.5" />
          </button>
        </Hint>
      )}
      <Hint text="Toàn màn hình">
        <button
          type="button"
          aria-label="Toàn màn hình"
          onClick={(e) => {
            e.stopPropagation();
            full();
          }}
          className="rounded bg-black/65 p-1.5 text-white hover:bg-black/85"
        >
          <Maximize className="size-3.5" />
        </button>
      </Hint>
    </span>
  );
}

/** Attach a LiveKit RemoteTrack to a `<video>` element. */
function LiveStreamTile({
  track,
  label,
  icon: Icon,
  size = 'grid',
  onSelectPrimary,
  onExpand,
}: {
  track?: RemoteTrack;
  label: string;
  icon: typeof Video;
  size?: Size;
  onSelectPrimary?: () => void;
  onExpand?: () => void;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || !track) return;
    track.attach(el);
    return () => {
      track.detach(el);
    };
  }, [track]);

  return (
    <div
      ref={box}
      onDoubleClick={onSelectPrimary}
      className={cn('group relative overflow-hidden rounded-[10px] border border-border bg-black select-none', onSelectPrimary && 'cursor-pointer')}
    >
      {track ? (
        <video ref={ref} data-stream-kind={label} autoPlay playsInline muted className={cn('w-full bg-black object-contain', SIZE_CLASS[size])} />
      ) : (
        <div className={cn('flex flex-col items-center justify-center gap-1.5 bg-zinc-950 text-xs text-white/65', size === 'full' ? 'h-[60vh]' : 'aspect-video')}>
          <Icon className="size-5 opacity-60" />
          <span>Đang chờ tín hiệu: {label}</span>
        </div>
      )}
      <span className="pointer-events-none absolute left-2 top-2 flex items-center gap-1.5 rounded bg-black/70 px-2 py-0.5 text-xs font-semibold text-white">
        <span className={cn('size-2 rounded-full', track ? 'animate-pulse bg-emerald-400' : 'bg-amber-400')} />
        <Icon className="size-3" />
        {label}
      </span>
      {track && <TileActions onExpand={onExpand} target={box} />}
    </div>
  );
}

/** One recorded video slaved to the shared clock: follows `clock.t` (absolute ms) and reports its own position when it leads. */
function Player({
  rec,
  clock,
  lead,
  scrubbing,
  onTick,
  label,
  icon: Icon,
  onClip,
  size = 'grid',
  audio,
  onSelectPrimary,
  onExpand,
  segments = [],
}: {
  rec: RecordingInfo | null;
  /** every recording of this stream: a reconnect leaves several, with a gap between them */
  segments?: RecordingInfo[];
  clock: Clock;
  lead: boolean;
  scrubbing: boolean;
  onTick: (t: number) => void;
  label: string;
  icon: typeof Video;
  onClip?: () => void;
  size?: Size;
  /** only one player carries the sound (the main camera, where the microphone is recorded) */
  audio?: Audio | null;
  onSelectPrimary?: () => void;
  onExpand?: () => void;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const started = rec?.started_at ?? null;
  const inside = started !== null && clock.t !== null && clock.t >= started && (!rec?.ended_at || clock.t <= rec.ended_at + 2000);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.muted = !audio || audio.muted || audio.volume === 0;
    if (audio) el.volume = audio.volume;
  }, [audio]);

  useEffect(() => {
    const el = ref.current;
    if (!el || started === null || clock.t === null) return;
    el.playbackRate = clock.rate;
    if (!inside) {
      el.pause();
      return;
    }
    const want = Math.max(0, (clock.t - started) / 1000);
    const apply = () => {
      if (Math.abs(el.currentTime - want) > DRIFT_S) {
        try {
          el.currentTime = want;
        } catch {
          // ignore unbuffered seek error
        }
      }
      const shouldPlay = clock.playing && !scrubbing;
      if (shouldPlay && el.paused) void el.play().catch(() => undefined);
      if (!shouldPlay && !el.paused) el.pause();
    };
    if (el.readyState >= 1) apply();
    else el.addEventListener('loadedmetadata', apply, { once: true });
  }, [rec?.id, started, clock.t, clock.playing, clock.rate, inside, scrubbing]);

  return (
    <div ref={box} onDoubleClick={onSelectPrimary} className={cn('group overflow-hidden rounded-[10px] border border-border bg-black select-none', onSelectPrimary && 'cursor-pointer')}>
      {rec?.url ? (
        <div className="relative flex items-center justify-center">
          <video
            ref={ref}
            data-stream-kind={label}
            crossOrigin="anonymous"
            src={rec.url}
            muted
            playsInline
            preload="metadata"
            className={cn('w-full bg-black object-contain', SIZE_CLASS[size])}
            onTimeUpdate={(e) => lead && inside && !scrubbing && started !== null && onTick(started + e.currentTarget.currentTime * 1000)}
          />
          <span className="pointer-events-none absolute left-2 top-2 flex items-center gap-1 rounded bg-black/65 px-2 py-[3px] text-xs font-semibold text-white">
            <Icon className="size-3" />
            {label}
          </span>
          {!inside && clock.t !== null && (
            <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/75 px-4 text-center text-sm font-medium text-white/85">{gapText(segments, clock.t)}</span>
          )}
          <TileActions onExpand={onExpand} target={box} />
          {onClip && (
            <Hint text="Cắt đoạn 30 giây quanh thời điểm đang xem và tải về">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onClip();
                }}
                className="absolute bottom-2 right-2 flex items-center gap-1 rounded bg-black/65 px-2 py-1 text-[11px] font-semibold text-white hover:bg-black/80"
              >
                <Scissors className="size-3" /> Cắt đoạn
              </button>
            </Hint>
          )}
        </div>
      ) : (
        <div className={cn('relative flex w-full items-center justify-center', SIZE_CLASS[size])}>
          <span className="absolute left-2 top-2 flex items-center gap-1 rounded bg-white/10 px-2 py-[3px] text-xs font-semibold text-white">
            <Icon className="size-3" />
            {label}
          </span>
          <span className="flex items-center gap-1.5 px-4 text-center text-xs text-white/70">
            {rec && (rec.status === 'recording' || rec.status === 'pending_upload') && <Loader2 className="size-3.5 animate-spin" />}
            {rec ? (rec.status === 'recording' || rec.status === 'pending_upload' ? 'Đang ghi hình và xử lý' : 'Bản ghi chưa sẵn sàng') : 'Không có bản ghi'}
          </span>
        </div>
      )}
    </div>
  );
}

/** The recorded microphone, slaved to the shared clock like the videos; it carries the sound when it exists. */
function SyncedAudio({ rec, clock, scrubbing, audio }: { rec: RecordingInfo; clock: Clock; scrubbing: boolean; audio: Audio }) {
  const ref = useRef<HTMLAudioElement>(null);
  const started = rec.started_at ?? null;
  const inside = started !== null && clock.t !== null && clock.t >= started && (!rec.ended_at || clock.t <= rec.ended_at + 2000);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.muted = audio.muted || audio.volume === 0;
    el.volume = audio.volume;
  }, [audio]);

  useEffect(() => {
    const el = ref.current;
    if (!el || started === null || clock.t === null) return;
    el.playbackRate = clock.rate;
    if (!inside) {
      el.pause();
      return;
    }
    const want = Math.max(0, (clock.t - started) / 1000);
    const apply = () => {
      if (Math.abs(el.currentTime - want) > DRIFT_S) {
        try {
          el.currentTime = want;
        } catch {
          // ignore unbuffered seek error
        }
      }
      const shouldPlay = clock.playing && !scrubbing;
      if (shouldPlay && el.paused) void el.play().catch(() => undefined);
      if (!shouldPlay && !el.paused) el.pause();
    };
    if (el.readyState >= 1) apply();
    else el.addEventListener('loadedmetadata', apply, { once: true });
  }, [rec.id, started, clock.t, clock.playing, clock.rate, inside, scrubbing]);

  return rec.url ? <audio ref={ref} src={rec.url} crossOrigin="anonymous" preload="metadata" className="hidden" /> : null;
}

const mmss = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

/**
 * The videos of one attempt: live (camera, screen and phone through LiveKit) while it runs, or the recordings played
 * together on one clock. A tile opens large or full screen; the main camera carries the sound. The page can move the
 * clock (`seek`), follow it (`onClock`) and offer a manual violation at the moment being watched (`onFlag`).
 */
export function SessionMedia({
  examId,
  attemptId,
  studentId,
  hasFacePhoto,
  running = false,
  at,
  evidenceId,
  evidence: evidenceSet,
  snapshots,
  clips,
  clipRange,
  config,
  refreshKey,
  publicEndpoint,
  hideEvidence,
  seek,
  onClock,
  onFlag,
}: {
  examId: number;
  attemptId: number;
  studentId?: number | null;
  hasFacePhoto?: boolean;
  running?: boolean;
  at: string | null;
  evidenceId: string | null;
  evidence?: Record<string, string> | null;
  snapshots?: Record<string, string> | null;
  clips?: Record<string, string> | null;
  clipRange?: { from_ms: number; to_ms: number } | null;
  config?: { ai_face_check?: boolean; require_screen?: boolean; extra_camera?: string } | null;
  refreshKey?: string | number;
  publicEndpoint?: string;
  /** the evidence of the selected violation is shown elsewhere on the page */
  hideEvidence?: boolean;
  /** move the clock to `t` (absolute ms); `n` changes for every request so the same time can be asked twice */
  seek?: { t: number; n: number } | null;
  onClock?: (t: number | null) => void;
  onFlag?: (t: number) => void;
}) {
  const { items, state, clip, reload } = useAttemptRecordings(examId, attemptId, refreshKey, publicEndpoint);
  const atMs = at ? new Date(at).getTime() : null;

  const [sourceMode, setSourceMode] = useState<'playback' | 'live'>(() => (running && !at ? 'live' : 'playback'));
  const [layoutMode, setLayoutMode] = useState<'grid' | 'pip'>('grid');
  const [primaryKey, setPrimaryKey] = useState<StreamKey>('screen');
  const [expanded, setExpanded] = useState<StreamKey | null>(null);
  const [scrubbing, setScrubbing] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [audio, setAudio] = useState<Audio>({ volume: 0.8, muted: true });
  const [channels, setChannels] = useState({ mic: true, sys: true });
  const containerRef = useRef<HTMLDivElement>(null);

  const [clock, setClock] = useState<Clock>({ t: null, playing: false, rate: 1 });
  const [clipError, setClipError] = useState('');

  const live = useAttemptLiveVideo(attemptId, running && sourceMode === 'live' && !publicEndpoint);

  useEffect(() => {
    if (atMs !== null) {
      setSourceMode('playback');
      setClock((c) => ({ ...c, t: atMs - LEAD_IN_S * 1000, playing: false }));
    }
  }, [atMs]);

  useEffect(() => {
    if (!seek) return;
    setSourceMode('playback');
    setClock((c) => ({ ...c, t: seek.t, playing: false }));
  }, [seek]);

  const tSec = clock.t === null ? null : Math.round(clock.t / 1000);
  useEffect(() => {
    onClock?.(tSec === null ? null : tSec * 1000);
  }, [tSec]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(document.fullscreenElement === containerRef.current);
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = () => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) void containerRef.current.requestFullscreen().catch(() => undefined);
    else void document.exitFullscreen().catch(() => undefined);
  };

  const byKind = useMemo(() => {
    const ready = items.filter((r) => r.status === 'ready' || r.status === 'recording' || r.status === 'pending_upload');
    const sort = (k: string) => ready.filter((r) => r.kind === k).sort((a, b) => (a.started_at ?? a.created_at) - (b.started_at ?? b.created_at));
    return { camera: sort('camera'), screen: sort('screen'), camera2: sort('camera2'), audio: sort('audio'), sysaudio: sort('sysaudio') };
  }, [items]);

  const asked = {
    camera: !!config?.ai_face_check,
    screen: !!config?.require_screen,
    camera2: (config?.extra_camera ?? 'off') !== 'off',
  };
  const tiles = [
    { key: 'camera' as const, label: 'Camera chính', icon: Video },
    { key: 'screen' as const, label: 'Màn hình', icon: Monitor },
    { key: 'camera2' as const, label: 'Camera điện thoại', icon: Smartphone },
  ].filter(
    (t) =>
      state !== 'loading' &&
      ((config ? asked[t.key] : t.key !== 'camera2') || byKind[t.key].some((r) => r.status === 'ready') || (sourceMode === 'live' && !!live.tracks[t.key])),
  );

  const shown = tiles.map((t) => ({ ...t, rec: pick(byKind[t.key], clock.t ?? atMs) }));
  const spans = shown.flatMap((x) => byKind[x.key]).filter((r) => r.started_at).map((r) => ({ from: r.started_at!, to: segEnd(r), playable: !!r.url }));
  const from = spans.length ? Math.min(...spans.map((x) => x.from)) : 0;
  const to = spans.length ? Math.max(...spans.map((x) => x.to)) : 0;
  const leadKey = shown.find((x) => x.rec?.url && x.rec.started_at && clock.t !== null && clock.t >= x.rec.started_at && (!x.rec.ended_at || clock.t <= x.rec.ended_at))?.key;
  const move = (deltaMs: number) => setClock((c) => ({ ...c, t: Math.min(to, Math.max(from, (c.t ?? from) + deltaMs)) }));
  const micRec = pick(byKind.audio, clock.t ?? atMs);
  const sysRec = pick(byKind.sysaudio, clock.t ?? atMs);
  const quiet = (on: boolean): Audio => (on ? audio : { ...audio, muted: true });

  // no video under the clock (connection lost, or a part still uploading): show it a moment, then go on to the next part
  useEffect(() => {
    if (!clock.playing || scrubbing || leadKey || clock.t === null) return;
    const t = clock.t;
    const next = spans.filter((s) => s.playable && s.from > t).sort((a, b) => a.from - b.from)[0];
    const timer = window.setTimeout(() => setClock((c) => (next ? { ...c, t: next.from } : { ...c, playing: false })), 1500);
    return () => window.clearTimeout(timer);
  }, [clock.playing, clock.t, scrubbing, leadKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // the microphone has its own recording; videos are silent (the screen share may still carry system sound)
  const soundKey: StreamKey | null = micRec || sysRec ? null : shown.some((s) => s.key === 'camera') ? 'camera' : (shown[0]?.key ?? 'camera');

  const download = async (rec: RecordingInfo) => {
    setClipError('');
    try {
      const centre = (clock.t ?? atMs ?? rec.started_at ?? 0) - (rec.started_at ?? 0);
      const url = await clip(rec, centre / 1000 - CLIP_PAD_S, centre / 1000 + CLIP_PAD_S);
      window.open(url, '_blank', 'noopener');
    } catch (e) {
      setClipError(e instanceof Error ? e.message : 'Không cắt được đoạn video.');
    }
  };

  const pendingUpload = items.some((r) => r.status === 'pending_upload' || (r.status === 'recording' && !r.url));
  useEffect(() => {
    if (!pendingUpload || state === 'disabled') return;
    const timer = setInterval(reload, 5000);
    return () => clearInterval(timer);
  }, [pendingUpload, state, reload]);

  const activePrimary = shown.some((s) => s.key === primaryKey) ? primaryKey : (shown[0]?.key ?? 'camera');
  const isLive = sourceMode === 'live' && running && !publicEndpoint;

  const player = (t: (typeof shown)[number], size: Size, extra: { inModal?: boolean; onSelectPrimary?: () => void } = {}) => (
    <Player
      key={t.key}
      rec={t.rec}
      clock={clock}
      lead={t.key === leadKey && (expanded === null || !!extra.inModal)}
      scrubbing={scrubbing}
      onTick={(v) => setClock((c) => (c.playing ? { ...c, t: v } : c))}
      label={t.label}
      icon={t.icon}
      size={size}
      audio={t.key === soundKey && (expanded === null || !!extra.inModal) ? audio : null}
      onSelectPrimary={extra.onSelectPrimary}
      onExpand={extra.inModal ? undefined : () => setExpanded(t.key)}
      onClip={t.rec?.url ? () => void download(t.rec!) : undefined}
      segments={byKind[t.key]}
    />
  );

  const position = clock.t ?? from;
  const pct = to > from ? ((position - from) / (to - from)) * 100 : 0;
  const VolumeIcon = audio.muted || audio.volume === 0 ? VolumeX : audio.volume < 0.5 ? Volume1 : Volume2;

  const transport =
    spans.length > 0 ? (
      <div className="flex flex-wrap items-center gap-2 rounded-[10px] border border-border bg-surface px-3 py-2">
        <Hint text="Lùi 10 giây">
          <button type="button" aria-label="Lùi 10 giây" className="rounded p-1 hover:bg-muted" onClick={() => move(-10_000)}>
            <Rewind className="size-4" />
          </button>
        </Hint>
        <button
          type="button"
          aria-label={clock.playing ? 'Tạm dừng' : 'Phát'}
          className="rounded bg-primary p-1.5 text-primary-foreground"
          onClick={() => setClock((c) => ({ ...c, t: c.t ?? from, playing: !c.playing }))}
        >
          {clock.playing ? <Pause className="size-4" /> : <Play className="size-4" />}
        </button>
        <Hint text="Tiến 10 giây">
          <button type="button" aria-label="Tiến 10 giây" className="rounded p-1 hover:bg-muted" onClick={() => move(10_000)}>
            <FastForward className="size-4" />
          </button>
        </Hint>
        <div className="relative min-w-[160px] flex-1">
          {onFlag && !clock.playing && clock.t !== null && (
            <span className="absolute bottom-full mb-1.5 -translate-x-1/2" style={{ left: `clamp(70px, ${pct}%, calc(100% - 70px))` }}>
              <button
                type="button"
                onClick={() => onFlag(position)}
                className="flex items-center gap-1 whitespace-nowrap rounded-full border border-danger/40 bg-card px-2.5 py-1 text-[11px] font-medium text-danger-fg shadow-sm hover:bg-danger/10"
              >
                <Flag className="size-3" /> Tạo vi phạm tại {mmss(position - from)}?
              </button>
            </span>
          )}
          {to > from && (
            <div className="pointer-events-none absolute inset-x-0 -bottom-1 h-1 overflow-hidden rounded bg-danger/25" aria-hidden>
              {spans.map((s, i) => (
                <span key={i} className="absolute inset-y-0 bg-success/70" style={{ left: `${((s.from - from) / (to - from)) * 100}%`, width: `${((s.to - s.from) / (to - from)) * 100}%` }} />
              ))}
            </div>
          )}
          <input
            type="range"
            aria-label="Vị trí phát"
            min={from}
            max={to}
            step={250}
            value={position}
            onPointerDown={() => setScrubbing(true)}
            onPointerUp={() => setScrubbing(false)}
            onChange={(e) => setClock((c) => ({ ...c, t: Number(e.target.value) }))}
            className="w-full accent-primary"
          />
        </div>
        <span className="font-mono text-xs text-muted-foreground">
          {mmss(position - from)} / {mmss(to - from)}
        </span>
        <span className="flex items-center gap-1">
          <Hint text={audio.muted ? (micRec || sysRec ? `Bật tiếng (${[micRec && 'micro', sysRec && 'âm thanh máy'].filter(Boolean).join(' + ')})` : 'Bật tiếng') : 'Tắt tiếng'}>
            <button type="button" aria-label={audio.muted ? 'Bật tiếng' : 'Tắt tiếng'} className="rounded p-1 hover:bg-muted" onClick={() => setAudio((a) => ({ ...a, muted: !a.muted }))}>
              <VolumeIcon className="size-4" />
            </button>
          </Hint>
          <input
            type="range"
            aria-label="Âm lượng"
            min={0}
            max={1}
            step={0.05}
            value={audio.muted ? 0 : audio.volume}
            onChange={(e) => setAudio({ volume: Number(e.target.value), muted: Number(e.target.value) === 0 })}
            className="w-16 accent-primary"
          />
          {micRec && sysRec && (
            <>
              {(['mic', 'sys'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={channels[k]}
                  onClick={() => setChannels((c) => ({ ...c, [k]: !c[k] }))}
                  className={cn('rounded-full border px-2 py-0.5 text-[11px]', channels[k] ? 'border-primary/50 bg-primary/10 text-primary' : 'border-border text-muted-foreground line-through')}
                >
                  {k === 'mic' ? 'Micro' : 'Âm thanh máy'}
                </button>
              ))}
            </>
          )}
        </span>
        <select
          aria-label="Tốc độ phát"
          value={clock.rate}
          onChange={(e) => setClock((c) => ({ ...c, rate: Number(e.target.value) }))}
          className="h-7 rounded border border-border bg-card px-1 text-xs"
        >
          {RATES.map((r) => (
            <option key={r} value={r}>
              {r}x
            </option>
          ))}
        </select>
        {onFlag && (
          <Hint text={`Tạo vi phạm tại thời điểm ${mmss(position - from)}?`}>
            <button
              type="button"
              onClick={() => onFlag(position)}
              className="flex items-center gap-1 rounded-md border border-border bg-card px-2 py-1 text-xs font-medium hover:bg-muted"
            >
              <Flag className="size-3.5 text-danger-fg" /> Ghi vi phạm
            </button>
          </Hint>
        )}
      </div>
    ) : null;

  const expandedTile = expanded ? tiles.find((t) => t.key === expanded) : undefined;
  const expandedShown = expanded ? shown.find((t) => t.key === expanded) : undefined;

  return (
    <div ref={containerRef} className={cn('flex flex-col gap-3', isFullscreen && 'overflow-y-auto bg-background p-4')}>
      {micRec && !isLive && <SyncedAudio rec={micRec} clock={clock} scrubbing={scrubbing} audio={quiet(channels.mic)} />}
      {sysRec && !isLive && <SyncedAudio rec={sysRec} clock={clock} scrubbing={scrubbing} audio={quiet(channels.sys)} />}
      {(running || tiles.length > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-border bg-surface px-3 py-2">
          <div className="flex items-center gap-1.5">
            {running && !publicEndpoint ? (
              <div className="flex items-center rounded-lg border border-border bg-card p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setSourceMode('live')}
                  className={cn('flex items-center gap-1.5 rounded-md px-2.5 py-1 font-semibold transition', sourceMode === 'live' ? 'bg-danger text-white' : 'text-muted-foreground hover:text-foreground')}
                >
                  <Radio className={cn('size-3.5', sourceMode === 'live' && 'animate-pulse')} />
                  Trực tiếp
                </button>
                <button
                  type="button"
                  onClick={() => setSourceMode('playback')}
                  className={cn('flex items-center gap-1.5 rounded-md px-2.5 py-1 font-semibold transition', sourceMode === 'playback' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground')}
                >
                  <Play className="size-3.5" />
                  Xem lại
                </button>
              </div>
            ) : (
              <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <Video className="size-3.5 text-primary" />
                Video ghi hình phiên thi
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {pendingUpload && (
              <span className="flex items-center gap-1.5 rounded-full bg-warning/15 px-2.5 py-1 text-[11px] font-medium text-warning-fg">
                <Loader2 className="size-3 animate-spin" />
                Đang tải video lên
              </span>
            )}
            <Hint text="Tải lại danh sách video">
              <button type="button" aria-label="Tải lại" onClick={reload} className="rounded border border-border bg-card p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground">
                <RefreshCw className="size-3.5" />
              </button>
            </Hint>
            <div className="flex items-center rounded border border-border bg-card p-0.5 text-xs">
              <Hint text="Các góc quay cạnh nhau">
                <button
                  type="button"
                  aria-label="Dạng lưới"
                  onClick={() => setLayoutMode('grid')}
                  className={cn('rounded px-2 py-0.5', layoutMode === 'grid' ? 'bg-muted text-foreground' : 'text-muted-foreground')}
                >
                  <LayoutGrid className="size-3.5" />
                </button>
              </Hint>
              <Hint text="Một góc lớn, các góc còn lại nhỏ bên cạnh (nháy đúp để đổi)">
                <button
                  type="button"
                  aria-label="Một góc chính"
                  onClick={() => setLayoutMode('pip')}
                  className={cn('rounded px-2 py-0.5', layoutMode === 'pip' ? 'bg-muted text-foreground' : 'text-muted-foreground')}
                >
                  <PictureInPicture2 className="size-3.5" />
                </button>
              </Hint>
            </div>
            <Hint text={isFullscreen ? 'Thoát toàn màn hình' : 'Toàn bộ khu vực video lên toàn màn hình'}>
              <button type="button" aria-label="Toàn màn hình" onClick={toggleFullscreen} className="rounded border border-border bg-card p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground">
                {isFullscreen ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
              </button>
            </Hint>
          </div>
        </div>
      )}

      {isLive ? (
        layoutMode === 'pip' ? (
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
            <div className="lg:col-span-9">
              {(() => {
                const mainTile = tiles.find((t) => t.key === activePrimary) ?? tiles[0];
                return mainTile ? <LiveStreamTile track={live.tracks[mainTile.key]} label={mainTile.label} icon={mainTile.icon} size="primary" onExpand={() => setExpanded(mainTile.key)} /> : null;
              })()}
            </div>
            <div className="flex flex-col gap-3 lg:col-span-3">
              {tiles
                .filter((t) => t.key !== activePrimary)
                .map((t) => (
                  <LiveStreamTile key={t.key} track={live.tracks[t.key]} label={t.label} icon={t.icon} onSelectPrimary={() => setPrimaryKey(t.key)} onExpand={() => setExpanded(t.key)} />
                ))}
            </div>
          </div>
        ) : (
          <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))' }}>
            {tiles.map((t) => (
              <LiveStreamTile
                key={t.key}
                track={live.tracks[t.key]}
                label={t.label}
                icon={t.icon}
                onSelectPrimary={() => {
                  setPrimaryKey(t.key);
                  setLayoutMode('pip');
                }}
                onExpand={() => setExpanded(t.key)}
              />
            ))}
          </div>
        )
      ) : (
        <>
          {tiles.length > 0 &&
            (layoutMode === 'pip' && shown.length > 1 ? (
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
                <div className="lg:col-span-9">{shown.filter((t) => t.key === activePrimary).map((t) => player(t, 'primary'))}</div>
                <div className="flex flex-col gap-3 lg:col-span-3">{shown.filter((t) => t.key !== activePrimary).map((t) => player(t, 'grid', { onSelectPrimary: () => setPrimaryKey(t.key) }))}</div>
              </div>
            ) : (
              <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))' }}>
                {shown.map((t) =>
                  player(t, 'grid', {
                    onSelectPrimary: () => {
                      setPrimaryKey(t.key);
                      setLayoutMode('pip');
                    },
                  }),
                )}
              </div>
            ))}
          {transport}
        </>
      )}

      {clipError && <div className="text-xs text-danger-fg">{clipError}</div>}
      {state === 'disabled' && items.length === 0 && <div className="text-xs text-muted-foreground">Hệ thống ghi hình chưa được bật.</div>}
      {state === 'error' && <div className="text-xs text-danger-fg">Không tải được video của phiên thi này.</div>}

      {!hideEvidence && atMs !== null && (
        <section className="flex flex-col gap-2 rounded-[10px] border border-border p-3">
          <h3 className="text-sm font-semibold">Minh chứng tại thời điểm vi phạm</h3>
          <ViolationEvidence
            examId={examId}
            attemptId={attemptId}
            studentId={studentId}
            hasFacePhoto={hasFacePhoto}
            at={at}
            evidenceId={evidenceId}
            evidence={evidenceSet}
            snapshots={snapshots}
            clips={clips}
            clipRange={clipRange}
            refreshKey={refreshKey}
            publicEndpoint={publicEndpoint}
          />
        </section>
      )}

      <Modal open={expandedTile !== undefined} onClose={() => setExpanded(null)} width={1280} title={expandedTile?.label ?? ''}>
        {expandedTile && (
          <div className="flex flex-col gap-3">
            {isLive ? (
              <LiveStreamTile track={live.tracks[expandedTile.key]} label={expandedTile.label} icon={expandedTile.icon} size="full" />
            ) : (
              expandedShown && player(expandedShown, 'full', { inModal: true })
            )}
            {!isLive && transport}
          </div>
        )}
      </Modal>
    </div>
  );
}

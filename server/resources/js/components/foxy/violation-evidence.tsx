import { ChevronLeft, ChevronRight, Columns2, Image as ImageIcon, Loader2, Maximize2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useAttemptRecordings, type RecordingInfo } from '@/hooks/use-recordings';
import { cn } from '@/lib/utils';

export interface EvidenceProps {
  examId: number;
  attemptId: number;
  studentId?: number | null;
  hasFacePhoto?: boolean;
  at: string | null;
  evidenceId: string | null;
  evidence?: Record<string, string> | null;
  snapshots?: Record<string, string> | null;
  clips?: Record<string, string> | null;
  clipRange?: { from_ms: number; to_ms: number } | null;
  refreshKey?: string | number;
  publicEndpoint?: string;
}

interface Picture {
  key: string;
  label: string;
  url: string;
  reference?: boolean;
}

const SOURCES = [
  ['camera', 'Camera chính'],
  ['screen', 'Màn hình'],
  ['phone', 'Camera điện thoại'],
] as const;

/**
 * What was captured at the moment of one violation: a still from each source, the short clip around it, and the
 * candidate's registered face photo to compare the identity with. Pictures open in a viewer with previous / next.
 */
export function ViolationEvidence(props: EvidenceProps) {
  const { examId, attemptId, studentId, hasFacePhoto, at, evidenceId, evidence, snapshots, clips, clipRange, refreshKey, publicEndpoint } = props;
  const { items, state, reload } = useAttemptRecordings(examId, attemptId, refreshKey, publicEndpoint);
  const atMs = at ? new Date(at).getTime() : null;
  const [view, setView] = useState<number | null>(null);
  const [compare, setCompare] = useState(false);
  const clipRefs = useRef<Record<string, HTMLVideoElement | null>>({});

  const pictures = useMemo<Picture[]>(() => {
    const out: Picture[] = [];
    for (const [k, label] of SOURCES) {
      const rec = items.find((r) => r.id === (evidence?.[k] ?? null) && r.url);
      const inline = snapshots?.[k];
      const url = rec?.url ?? (typeof inline === 'string' ? inline : undefined);
      if (url) out.push({ key: k, label, url });
    }
    if (out.length === 0) {
      const one = items.find((r) => r.id === evidenceId && r.url);
      if (one?.url) out.push({ key: 'one', label: 'Ảnh minh chứng', url: one.url });
    }
    if (studentId && hasFacePhoto && !publicEndpoint) out.push({ key: 'reference', label: 'Ảnh khuôn mặt đã đăng ký', url: `/admin/users/${studentId}/face-photo`, reference: true });
    return out;
  }, [items, evidence, snapshots, evidenceId, studentId, hasFacePhoto, publicEndpoint]);

  const clipList = useMemo(
    () =>
      SOURCES.flatMap(([k, label]) => {
        const rec = items.find((r) => r.id === (clips?.[k] ?? null) && r.url);
        return rec ? [{ key: k as string, label: label as string, rec }] : [];
      }),
    [items, clips],
  );

  const expected = useMemo(() => [evidenceId, ...Object.values(evidence ?? {}), ...Object.values(clips ?? {})].filter(Boolean) as string[], [evidenceId, evidence, clips]);
  const pending =
    expected.some((id) => {
      const r = items.find((x) => x.id === id);
      return !r || !r.url;
    }) ||
    (atMs !== null && Date.now() - atMs < 45_000 && clipList.length === 0 && pictures.filter((p) => !p.reference).length === 0);

  useEffect(() => {
    if (!pending || state === 'disabled') return;
    const t = window.setInterval(reload, 3500);
    return () => window.clearInterval(t);
  }, [pending, state, reload]);

  useEffect(() => {
    if (view === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setView(null);
      if (e.key === 'ArrowRight') setView((v) => (v === null ? v : (v + 1) % pictures.length));
      if (e.key === 'ArrowLeft') setView((v) => (v === null ? v : (v - 1 + pictures.length) % pictures.length));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view, pictures.length]);

  const sync = (source: string, time: number, playing: boolean) => {
    Object.entries(clipRefs.current).forEach(([k, el]) => {
      if (!el || k === source) return;
      if (Math.abs(el.currentTime - time) > 0.35) el.currentTime = time;
      if (playing && el.paused) void el.play().catch(() => undefined);
      if (!playing && !el.paused) el.pause();
    });
  };

  const captured = pictures.filter((p) => !p.reference);
  const reference = pictures.find((p) => p.reference);
  if (captured.length === 0 && clipList.length === 0 && !pending) {
    return <p className="text-xs text-muted-foreground">Không có ảnh hoặc video minh chứng cho vi phạm này.</p>;
  }

  const current = view !== null ? pictures[view] : null;
  const camera = captured.find((p) => p.key === 'camera') ?? captured[0];

  return (
    <div className="flex flex-col gap-3">
      {pending && (
        <p className="flex items-center gap-2 rounded-lg bg-warning/10 px-3 py-2 text-xs text-warning-fg">
          <Loader2 className="size-3.5 shrink-0 animate-spin" />
          Minh chứng đang được tải lên từ máy thí sinh và sẽ tự hiển thị khi hoàn tất.
        </p>
      )}

      {pictures.length > 0 && (
        <div className="grid grid-cols-2 gap-2">
          {pictures.map((p, i) => (
            <button
              key={p.key}
              type="button"
              onClick={() => {
                setCompare(false);
                setView(i);
              }}
              className={cn('group flex flex-col overflow-hidden rounded-lg border bg-card text-left', p.reference ? 'border-primary/40' : 'border-border')}
            >
              <span className="relative block aspect-video bg-black">
                <img src={p.url} alt={p.label} className={cn('size-full', p.reference ? 'object-contain' : 'object-cover')} />
                <Maximize2 className="absolute right-1.5 top-1.5 size-3.5 text-white opacity-0 drop-shadow transition-opacity group-hover:opacity-100" />
              </span>
              <span className="flex items-center gap-1.5 px-2 py-1.5 text-[11px] font-medium">
                {p.reference && <span className="size-1.5 rounded-full bg-primary" />}
                {p.label}
              </span>
            </button>
          ))}
        </div>
      )}

      {reference && camera && (
        <button
          type="button"
          onClick={() => {
            setCompare(true);
            setView(pictures.indexOf(camera));
          }}
          className="flex items-center justify-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-medium hover:bg-surface"
        >
          <Columns2 className="size-3.5" /> Đối chiếu với ảnh khuôn mặt đã đăng ký
        </button>
      )}

      {clipList.length > 0 && (
        <div className="flex flex-col gap-2">
          <span className="text-xs text-muted-foreground">Video từ 5 giây trước đến 5 giây sau vi phạm{clipList.length > 1 ? ', các góc phát cùng lúc' : ''}</span>
          {clipList.map((c) => (
            <figure key={c.key} className="overflow-hidden rounded-lg border border-border">
              <video
                ref={(el) => {
                  clipRefs.current[c.key] = el;
                }}
                src={c.rec.url}
                controls
                playsInline
                preload="metadata"
                className="aspect-video w-full bg-black object-contain"
                onPlay={(e) => sync(c.key, e.currentTarget.currentTime, true)}
                onPause={(e) => sync(c.key, e.currentTarget.currentTime, false)}
                onSeeked={(e) => sync(c.key, e.currentTarget.currentTime, !e.currentTarget.paused)}
                onLoadedMetadata={(e) => {
                  if (clipRange && atMs !== null && Number.isFinite(e.currentTarget.duration)) e.currentTarget.currentTime = Math.max(0, (atMs - clipRange.from_ms) / 1000 - 2);
                }}
              />
              <figcaption className="px-2 py-1.5 text-[11px] font-medium">{c.label}</figcaption>
            </figure>
          ))}
        </div>
      )}

      {current && (
        <div role="dialog" aria-modal="true" aria-label={current.label} className="fixed inset-0 z-[70] flex flex-col bg-black/90 text-white" onClick={() => setView(null)}>
          <div className="flex items-center gap-3 px-4 py-3" onClick={(e) => e.stopPropagation()}>
            <ImageIcon className="size-4" />
            <span className="text-sm font-medium">{compare && reference ? `${current.label} và ảnh khuôn mặt đã đăng ký` : current.label}</span>
            <span className="text-xs text-white/60">
              {view! + 1} / {pictures.length}
            </span>
            <div className="flex-1" />
            {reference && !current.reference && (
              <button type="button" onClick={() => setCompare((c) => !c)} className={cn('flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs', compare ? 'bg-white text-black' : 'bg-white/15')}>
                <Columns2 className="size-3.5" /> Đối chiếu
              </button>
            )}
            <button type="button" onClick={() => setView(null)} aria-label="Đóng" className="rounded-md p-1.5 hover:bg-white/15">
              <X className="size-5" />
            </button>
          </div>
          <div className="relative flex min-h-0 flex-1 items-center justify-center gap-3 px-14 pb-6" onClick={(e) => e.stopPropagation()}>
            {pictures.length > 1 && (
              <button type="button" aria-label="Ảnh trước" onClick={() => setView((v) => (v! - 1 + pictures.length) % pictures.length)} className="absolute left-3 rounded-full bg-white/15 p-2 hover:bg-white/25">
                <ChevronLeft className="size-5" />
              </button>
            )}
            {compare && reference && !current.reference ? (
              <div className="grid size-full grid-cols-2 gap-3">
                {[current, reference].map((p) => (
                  <figure key={p.key} className="flex min-h-0 flex-col gap-2">
                    <img src={p.url} alt={p.label} className="min-h-0 flex-1 rounded-lg object-contain" />
                    <figcaption className="text-center text-xs text-white/70">{p.label}</figcaption>
                  </figure>
                ))}
              </div>
            ) : (
              <img src={current.url} alt={current.label} className="max-h-full max-w-full rounded-lg object-contain" />
            )}
            {pictures.length > 1 && (
              <button type="button" aria-label="Ảnh sau" onClick={() => setView((v) => (v! + 1) % pictures.length)} className="absolute right-3 rounded-full bg-white/15 p-2 hover:bg-white/25">
                <ChevronRight className="size-5" />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export type { RecordingInfo };

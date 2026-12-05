import { useMemo, useRef, useState } from 'react';
import { clockOffset, severityOf, TONE_VAR, violationLabel } from '@/components/foxy/domain';
import { cn } from '@/lib/utils';

export interface TypingSample {
  t: string | null;
  keys: number;
  pastes: number;
  clicks?: number;
  cpu?: number | null;
  ram?: number | null;
}

export interface TimelineGroup {
  key: number;
  type: string;
  severity: string;
  at: string | null;
  count: number;
}

const BINS = 90;

interface Bin {
  keys: number;
  pastes: number;
  clicks: number;
  cpu: number | null;
  ram: number | null;
}

const hms = (ms: number) => new Date(ms).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

/**
 * What the candidate did over the attempt, one lane per signal on a shared time axis: typing (pastes in red), mouse
 * clicks, CPU and RAM as lines, violations as markers and submissions. Hovering shows the numbers at that moment;
 * clicking moves the videos there; a marker opens its violation.
 */
export function AttemptTimeline({
  startedAt,
  endIso,
  typing,
  groups,
  submissions,
  selectedKey,
  playhead,
  onSeek,
  onSelect,
}: {
  startedAt: string | null;
  endIso: string;
  typing: TypingSample[];
  groups: TimelineGroup[];
  submissions: { id: number; status: string; t: string | null }[];
  selectedKey?: number;
  /** current position of the videos (absolute ms) */
  playhead: number | null;
  onSeek: (ms: number) => void;
  onSelect: (key: number) => void;
}) {
  const area = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const start = startedAt ? new Date(startedAt).getTime() : null;
  const end = new Date(endIso).getTime();
  const span = start ? Math.max(60_000, end - start) : 1;
  const pos = (ms: number) => (start ? Math.min(100, Math.max(0, ((ms - start) / span) * 100)) : 0);
  const posIso = (iso: string | null) => (iso ? pos(new Date(iso).getTime()) : 0);

  const bins = useMemo(() => {
    const raw = Array.from({ length: BINS }, () => ({ keys: 0, pastes: 0, clicks: 0, cpuSum: 0, ramSum: 0, n: 0 }));
    if (start) {
      for (const l of typing) {
        if (!l.t) continue;
        const i = Math.min(BINS - 1, Math.max(0, Math.floor(((new Date(l.t).getTime() - start) / span) * BINS)));
        raw[i].keys += l.keys;
        raw[i].pastes += l.pastes;
        raw[i].clicks += l.clicks ?? 0;
        if (typeof l.cpu === 'number' || typeof l.ram === 'number') {
          raw[i].cpuSum += l.cpu ?? 0;
          raw[i].ramSum += l.ram ?? 0;
          raw[i].n += 1;
        }
      }
    }
    return raw.map<Bin>((b) => ({ keys: b.keys, pastes: b.pastes, clicks: b.clicks, cpu: b.n ? Math.round(b.cpuSum / b.n) : null, ram: b.n ? Math.round(b.ramSum / b.n) : null }));
  }, [typing, start, span]);

  if (!start) return null;

  const maxKeys = Math.max(1, ...bins.map((b) => b.keys));
  const maxClicks = Math.max(1, ...bins.map((b) => b.clicks));
  const hasTyping = typing.length > 0;
  const hasClicks = bins.some((b) => b.clicks > 0);
  const hasPerf = bins.some((b) => b.cpu !== null);
  const line = (k: 'cpu' | 'ram') =>
    bins
      .map((b, i) => (b[k] === null ? null : `${((i + 0.5) / BINS) * 100},${100 - Math.min(100, b[k]!)}`))
      .filter(Boolean)
      .join(' ');

  const ticks = Array.from({ length: 6 }, (_, i) => start + (span * i) / 5);
  const hoverMs = hover === null ? null : start + (hover / 100) * span;
  const hoverBin = hover === null ? null : bins[Math.min(BINS - 1, Math.floor((hover / 100) * BINS))];
  const near = hoverMs === null ? [] : groups.filter((g) => g.at && Math.abs(new Date(g.at).getTime() - hoverMs) < span / BINS);

  const at = (e: { clientX: number }) => {
    const r = area.current!.getBoundingClientRect();
    return Math.min(100, Math.max(0, ((e.clientX - r.left) / r.width) * 100));
  };

  const lanes: { key: string; label: string; height: string; show: boolean; body: React.ReactNode }[] = [
    {
      key: 'typing',
      label: 'Gõ phím',
      height: 'h-9',
      show: hasTyping,
      body: (
        <div className="flex size-full items-end gap-px">
          {bins.map((b, i) => (
            <span
              key={i}
              className={cn('flex-1 rounded-t-[2px]', b.pastes ? 'bg-danger' : 'bg-primary/60')}
              style={{ height: b.keys || b.pastes ? `${Math.max(10, (b.keys / maxKeys) * 100)}%` : '2px', opacity: b.keys || b.pastes ? 1 : 0.3 }}
            />
          ))}
        </div>
      ),
    },
    {
      key: 'clicks',
      label: 'Nhấp chuột',
      height: 'h-6',
      show: hasClicks,
      body: (
        <div className="flex size-full items-end gap-px">
          {bins.map((b, i) => (
            <span key={i} className="flex-1 rounded-t-[2px] bg-info/70" style={{ height: b.clicks ? `${Math.max(12, (b.clicks / maxClicks) * 100)}%` : '2px', opacity: b.clicks ? 1 : 0.3 }} />
          ))}
        </div>
      ),
    },
    {
      key: 'perf',
      label: 'CPU / RAM',
      height: 'h-12',
      show: hasPerf,
      body: (
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="size-full overflow-visible">
          <line x1="0" x2="100" y1="15" y2="15" stroke="var(--warning)" strokeDasharray="2 2" strokeWidth="1" vectorEffect="non-scaling-stroke" opacity="0.6" />
          <polyline points={line('ram')} fill="none" stroke="var(--violet)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
          <polyline points={line('cpu')} fill="none" stroke="var(--success)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
        </svg>
      ),
    },
    {
      key: 'violations',
      label: 'Vi phạm',
      height: 'h-7',
      show: true,
      body: (
        <div className="relative size-full rounded bg-surface">
          {groups.map((g) => (
            <button
              key={g.key}
              type="button"
              aria-label={`${violationLabel(g.type)} lúc ${clockOffset(startedAt, g.at)}`}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onSelect(g.key);
              }}
              className={cn(
                'absolute top-1/2 z-10 -translate-x-1/2 -translate-y-1/2 cursor-pointer rounded-full border-2 border-card transition-transform hover:scale-125',
                g.key === selectedKey && 'ring-2 ring-foreground',
                g.count > 4 ? 'size-4' : g.count > 1 ? 'size-3.5' : 'size-3',
              )}
              style={{ left: `${posIso(g.at)}%`, background: TONE_VAR[severityOf(g.severity).tone] }}
            />
          ))}
        </div>
      ),
    },
    {
      key: 'submissions',
      label: 'Nộp bài',
      height: 'h-4',
      show: submissions.length > 0,
      body: (
        <div className="relative size-full">
          {submissions.map((s) => (
            <span
              key={s.id}
              className={cn('absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rotate-45', s.status === 'ACCEPTED' ? 'bg-success' : 'bg-warning')}
              style={{ left: `${posIso(s.t)}%` }}
            />
          ))}
        </div>
      ),
    },
  ];
  const visible = lanes.filter((l) => l.show);

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
        <h3 className="text-sm font-semibold">Hoạt động trong phiên thi</h3>
        <ul className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
          {hasTyping && (
            <li className="flex items-center gap-1">
              <span className="size-2 rounded-sm bg-primary/60" /> Gõ phím
            </li>
          )}
          {hasTyping && (
            <li className="flex items-center gap-1">
              <span className="size-2 rounded-sm bg-danger" /> Có dán nội dung
            </li>
          )}
          {hasPerf && (
            <li className="flex items-center gap-1">
              <span className="h-0.5 w-3 rounded bg-success" /> CPU
            </li>
          )}
          {hasPerf && (
            <li className="flex items-center gap-1">
              <span className="h-0.5 w-3 rounded bg-violet" /> RAM
            </li>
          )}
        </ul>
        <span className="ml-auto text-[11px] text-muted-foreground">Bấm vào biểu đồ để tua video tới thời điểm đó</span>
      </header>

      <div className="flex gap-3">
        <div className="flex w-[72px] shrink-0 flex-col gap-2 text-[11px] text-muted-foreground">
          {visible.map((l) => (
            <span key={l.key} className={cn('flex items-center', l.height)}>
              {l.label}
            </span>
          ))}
        </div>
        <div
          ref={area}
          role="slider"
          aria-label="Dòng thời gian phiên thi"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={playhead ? Math.round(pos(playhead)) : 0}
          tabIndex={0}
          onKeyDown={(e) => {
            const base = playhead ?? start;
            if (e.key === 'ArrowRight') onSeek(Math.min(end, base + 10_000));
            if (e.key === 'ArrowLeft') onSeek(Math.max(start, base - 10_000));
          }}
          onPointerMove={(e) => setHover(at(e))}
          onPointerLeave={() => setHover(null)}
          onClick={(e) => onSeek(start + (at(e) / 100) * span)}
          className="relative min-w-0 flex-1 cursor-crosshair rounded focus-visible:outline-2 focus-visible:outline-primary"
        >
          {ticks.map((t, i) => (
            <span key={i} className="pointer-events-none absolute inset-y-0 border-l border-dashed border-border" style={{ left: `${(i / 5) * 100}%` }} />
          ))}
          <div className="relative flex flex-col gap-2">
            {visible.map((l) => (
              <div key={l.key} className={l.height}>
                {l.body}
              </div>
            ))}
          </div>
          {playhead !== null && playhead >= start && playhead <= end && (
            <span className="pointer-events-none absolute -inset-y-1 w-0.5 rounded bg-primary" style={{ left: `${pos(playhead)}%` }} />
          )}
          {hover !== null && hoverMs !== null && (
            <>
              <span className="pointer-events-none absolute inset-y-0 w-px bg-foreground/40" style={{ left: `${hover}%` }} />
              <div
                className="pointer-events-none absolute bottom-full z-20 mb-2 w-max max-w-64 -translate-x-1/2 rounded-md border border-border bg-popover px-2.5 py-1.5 text-[11px] shadow-md"
                style={{ left: `clamp(60px, ${hover}%, calc(100% - 60px))` }}
              >
                <div className="font-mono font-semibold">
                  {hms(hoverMs)} <span className="font-normal text-muted-foreground">· phút {clockOffset(startedAt, new Date(hoverMs).toISOString())}</span>
                </div>
                {hoverBin && (hoverBin.keys > 0 || hoverBin.clicks > 0) && (
                  <div className="text-muted-foreground">
                    {hoverBin.keys} phím{hoverBin.pastes ? `, ${hoverBin.pastes} lần dán` : ''}
                    {hoverBin.clicks ? `, ${hoverBin.clicks} lần nhấp` : ''}
                  </div>
                )}
                {hoverBin?.cpu !== null && hoverBin?.cpu !== undefined && (
                  <div className="text-muted-foreground">
                    CPU {hoverBin.cpu}% · RAM {hoverBin.ram}%
                  </div>
                )}
                {near.map((g) => (
                  <div key={g.key} className="flex items-center gap-1.5">
                    <span className="size-2 rounded-full" style={{ background: TONE_VAR[severityOf(g.severity).tone] }} />
                    {violationLabel(g.type)}
                    {g.count > 1 ? ` ×${g.count}` : ''}
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
      <div className="flex justify-between pl-[84px] font-mono text-[11px] text-muted-foreground">
        {ticks.map((t, i) => (
          <span key={i}>{new Date(t).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}</span>
        ))}
      </div>
    </section>
  );
}

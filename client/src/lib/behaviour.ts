/**
 * Behaviour figures of the last few seconds, sent with every keystroke batch (about every 15 s) so the server can
 * keep a per-minute record of each attempt for anomaly analysis. Only numbers leave the machine: no picture, no sound,
 * no key that was typed.
 */
interface Acc {
  attention: number;
  samples: number;
  facesMax: number;
  noFace: number;
  away: number;
  lastVision: number;
  blurs: number;
  blurredSince: number | null;
  blurredMs: number;
}

const fresh = (): Acc => ({ attention: 0, samples: 0, facesMax: 0, noFace: 0, away: 0, lastVision: 0, blurs: 0, blurredSince: null, blurredMs: 0 });
let acc = fresh();

/** One reading of the camera analysis (about 2-5 per second). */
export function noteVision(r: { attention: number; faces: number; lookingAway?: boolean }) {
  const now = performance.now();
  const dt = acc.lastVision ? Math.min(2, (now - acc.lastVision) / 1000) : 0;
  acc.lastVision = now;
  acc.attention += r.attention;
  acc.samples += 1;
  acc.facesMax = Math.max(acc.facesMax, r.faces);
  if (r.faces === 0) acc.noFace += dt;
  if (r.lookingAway) acc.away += dt;
}

/** The exam window gained or lost the focus. */
export function noteFocus(focused: boolean) {
  const now = Date.now();
  if (!focused && acc.blurredSince === null) {
    acc.blurs += 1;
    acc.blurredSince = now;
  } else if (focused && acc.blurredSince !== null) {
    acc.blurredMs += now - acc.blurredSince;
    acc.blurredSince = null;
  }
}

/** Rhythm of typing: mean and spread of the gaps between key presses (ms), from the key-down times of the batch. */
export function keyRhythm(times: number[]): { ikd_ms?: number; ikd_sd?: number } {
  const gaps: number[] = [];
  for (let i = 1; i < times.length; i++) {
    const g = times[i] - times[i - 1];
    if (g > 0 && g < 2000) gaps.push(g); // a pause longer than 2 s is thinking, not typing
  }
  if (gaps.length < 5) return {};
  const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
  const sd = Math.sqrt(gaps.reduce((a, b) => a + (b - mean) ** 2, 0) / gaps.length);
  return { ikd_ms: Math.round(mean), ikd_sd: Math.round(sd) };
}

/** The figures since the last call, then starts again. */
export function drainBehaviour(): Record<string, number> {
  const now = Date.now();
  const a = acc;
  acc = fresh();
  if (a.blurredSince !== null) {
    a.blurredMs += now - a.blurredSince;
    acc.blurredSince = now; // still away: the next batch keeps counting
  }
  const out: Record<string, number> = {};
  if (a.samples > 0) {
    out.att = Math.round(a.attention / a.samples);
    out.faces_max = a.facesMax;
    out.no_face_s = Math.round(a.noFace);
    out.away_s = Math.round(a.away);
  }
  if (a.blurs > 0 || a.blurredMs > 0) {
    out.blur_n = a.blurs;
    out.blur_s = Math.round(a.blurredMs / 1000);
  }
  return out;
}

export function resetBehaviour() {
  acc = fresh();
}

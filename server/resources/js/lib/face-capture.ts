/**
 * Pure logic of the guided multi-angle face capture on the phone (FaceEnroll.tsx): head pose from MediaPipe's
 * facial transformation matrix (same maths as client/src/lib/vision-core.ts), the per-step target ranges and the
 * quality gates a frame must pass before it is captured. Thresholds and their reasons: docs/PROCTORING_TOOLS.md.
 */

export type PoseKey = 'front' | 'left' | 'right' | 'up' | 'down';

export interface Step {
  key: PoseKey;
  axis: 'none' | 'yaw' | 'pitch';
  /** the second step of an axis must turn the other way from the first */
  second: boolean;
}

export const STEPS: Step[] = [
  { key: 'front', axis: 'none', second: false },
  { key: 'left', axis: 'yaw', second: false },
  { key: 'right', axis: 'yaw', second: true },
  { key: 'up', axis: 'pitch', second: false },
  { key: 'down', axis: 'pitch', second: true },
];

export const PER_STEP = 2;
export const TOTAL = STEPS.length * PER_STEP;

export const LIMITS = {
  frontMax: 10,
  turnMin: 15,
  turnMax: 40,
  nodMin: 10,
  nodMax: 30,
  offAxisMax: 15,
  minRatio: 0.3,
  maxRatio: 0.85,
  blink: 0.5,
  sharp: 25,
  darkMin: 45,
  brightMax: 225,
  moveMax: 0.025,
};

export type Hint =
  | 'noFace'
  | 'manyFaces'
  | 'closer'
  | 'farther'
  | 'center'
  | 'eyes'
  | 'dark'
  | 'bright'
  | 'blurry'
  | 'holdStill'
  | 'front'
  | 'left'
  | 'right'
  | 'up'
  | 'down'
  | 'otherSide'
  | 'less'
  | 'level'
  | 'hold';

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface Reading {
  faces: number;
  yaw: number;
  pitch: number;
  box: Box;
  /** both eyes open */
  eyesOpen: boolean;
}

const deg = (r: number) => (r * 180) / Math.PI;

export function headPose(m: ArrayLike<number>): { yaw: number; pitch: number } {
  const fx = m[8];
  const fy = m[9];
  const fz = m[10];
  return { yaw: deg(Math.atan2(fx, Math.abs(fz))), pitch: deg(Math.atan2(fy, Math.hypot(fx, fz))) };
}

export function landmarkBox(points: { x: number; y: number }[]): Box {
  let x0 = 1;
  let y0 = 1;
  let x1 = 0;
  let y1 = 0;
  for (const p of points) {
    if (p.x < x0) x0 = p.x;
    if (p.x > x1) x1 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.y > y1) y1 = p.y;
  }
  return { x0, y0, x1, y1 };
}

/** The sign the first step of an axis was taken with (0 = not yet): the second step must go the other way. */
export type Signs = { yaw: number; pitch: number };

/** What the student must do next for this step, or null when the frame fits (quality gates on pixels come after). */
export function judge(r: Reading, step: Step, signs: Signs): Hint | null {
  if (r.faces === 0) return 'noFace';
  if (r.faces > 1) return 'manyFaces';
  const w = r.box.x1 - r.box.x0;
  if (w < LIMITS.minRatio) return 'closer';
  if (w > LIMITS.maxRatio) return 'farther';
  if (r.box.x0 < 0.02 || r.box.x1 > 0.98 || r.box.y0 < 0.02 || r.box.y1 > 0.98) return 'center';
  if (!r.eyesOpen) return 'eyes';

  const ay = Math.abs(r.yaw);
  const ap = Math.abs(r.pitch);
  if (step.axis === 'none') {
    return ay <= LIMITS.frontMax && ap <= LIMITS.frontMax ? null : 'front';
  }
  const along = step.axis === 'yaw' ? r.yaw : r.pitch;
  const off = step.axis === 'yaw' ? ap : ay;
  const [min, max] = step.axis === 'yaw' ? [LIMITS.turnMin, LIMITS.turnMax] : [LIMITS.nodMin, LIMITS.nodMax];
  const first = signs[step.axis];
  const want = step.second && first !== 0 ? -first : !step.second && first !== 0 ? first : 0;
  if (Math.abs(along) >= min && want !== 0 && Math.sign(along) !== want) return 'otherSide';
  if (Math.abs(along) < min) return step.key;
  if (Math.abs(along) > max) return 'less';
  if (off > LIMITS.offAxisMax) return 'level';
  return null;
}

/** Crop rectangle (pixels) around the face with a margin, clamped to the frame. */
export function cropRect(box: Box, vw: number, vh: number, margin = 0.45): { sx: number; sy: number; sw: number; sh: number } {
  const bw = (box.x1 - box.x0) * vw;
  const bh = (box.y1 - box.y0) * vh;
  const cx = ((box.x0 + box.x1) / 2) * vw;
  const cy = ((box.y0 + box.y1) / 2) * vh;
  const sw = Math.min(vw, bw * (1 + 2 * margin));
  const sh = Math.min(vh, bh * (1 + 2 * margin));
  const sx = Math.max(0, Math.min(vw - sw, cx - sw / 2));
  const sy = Math.max(0, Math.min(vh - sh, cy - sh / 2));
  return { sx, sy, sw, sh };
}

/** Mean brightness and sharpness (variance of the Laplacian) of a greyscale RGBA buffer. */
export function pixelStats(data: Uint8ClampedArray, w: number, h: number): { mean: number; sharp: number } {
  const g = new Float32Array(w * h);
  let sum = 0;
  for (let i = 0; i < w * h; i++) {
    const v = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
    g[i] = v;
    sum += v;
  }
  let n = 0;
  let s1 = 0;
  let s2 = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const lap = g[i - 1] + g[i + 1] + g[i - w] + g[i + w] - 4 * g[i];
      s1 += lap;
      s2 += lap * lap;
      n++;
    }
  }
  const m = n ? s1 / n : 0;
  return { mean: sum / (w * h), sharp: n ? s2 / n - m * m : 0 };
}

export function pixelHint(stats: { mean: number; sharp: number }): Hint | null {
  if (stats.mean < LIMITS.darkMin) return 'dark';
  if (stats.mean > LIMITS.brightMax) return 'bright';
  if (stats.sharp < LIMITS.sharp) return 'blurry';
  return null;
}

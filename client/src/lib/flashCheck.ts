/**
 * Colour flash liveness: the screen glows green, red, purple and yellow in a random order and the camera must see the
 * candidate's face take that tint. A pre-recorded video or a virtual camera does not change colour with the screen.
 * The thresholds are deliberately small (a dim screen still passes); it adds to the blink / head-turn check, it does
 * not replace it.
 */
export type FlashColour = "green" | "red" | "purple" | "yellow";

export const FLASH_CSS: Record<FlashColour, string> = {
  green: "rgb(0, 230, 80)",
  red: "rgb(255, 30, 30)",
  purple: "rgb(190, 0, 255)",
  yellow: "rgb(255, 230, 0)",
};

const PHASE_MS = 650;
const SETTLE_MS = 250;
/** How far the expected channel must move above the others (0-255 scale) for a phase to count. */
const MIN_SHIFT = 1.2;
const NEED = 2;

type Rgb = [number, number, number];

function sampler(video: HTMLVideoElement) {
  const c = document.createElement("canvas");
  c.width = 32;
  c.height = 24;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  return (): Rgb | null => {
    if (!ctx || video.videoWidth === 0) return null;
    // the middle of the picture, where the face is during this step
    const sw = video.videoWidth * 0.5;
    const sh = video.videoHeight * 0.6;
    ctx.drawImage(video, (video.videoWidth - sw) / 2, (video.videoHeight - sh) / 2, sw, sh, 0, 0, c.width, c.height);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let r = 0;
    let g = 0;
    let b = 0;
    for (let i = 0; i < d.length; i += 4) {
      r += d[i];
      g += d[i + 1];
      b += d[i + 2];
    }
    const n = d.length / 4;
    return [r / n, g / n, b / n];
  };
}

const wait = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

async function average(sample: () => Rgb | null, ms: number): Promise<Rgb | null> {
  const out: Rgb[] = [];
  const end = performance.now() + ms;
  while (performance.now() < end) {
    const s = sample();
    if (s) out.push(s);
    await wait(60);
  }
  if (out.length === 0) return null;
  return [0, 1, 2].map((k) => out.reduce((a, s) => a + s[k], 0) / out.length) as Rgb;
}

/** How much the tint moved towards the colour shown, compared with the picture before the flashes. */
function shift(colour: FlashColour, base: Rgb, now: Rgb): number {
  const [dr, dg, db] = [now[0] - base[0], now[1] - base[1], now[2] - base[2]];
  switch (colour) {
    case "green":
      return dg - (dr + db) / 2;
    case "red":
      return dr - (dg + db) / 2;
    case "purple":
      return (dr + db) / 2 - dg;
    case "yellow":
      return (dr + dg) / 2 - db;
  }
}

export interface FlashResult {
  passed: boolean;
  hits: number;
  shifts: Record<FlashColour, number>;
}

/** Runs the sequence; `show` paints the screen (null = no flash). */
export async function runFlashCheck(video: HTMLVideoElement, show: (c: FlashColour | null) => void): Promise<FlashResult> {
  const sample = sampler(video);
  const order = (["green", "red", "purple", "yellow"] as FlashColour[]).sort(() => Math.random() - 0.5);
  const shifts = { green: 0, red: 0, purple: 0, yellow: 0 } as Record<FlashColour, number>;
  show(null);
  const base = await average(sample, 400);
  let hits = 0;
  try {
    for (const c of order) {
      show(c);
      await wait(SETTLE_MS); // the camera needs a moment to see the new light
      const now = await average(sample, PHASE_MS - SETTLE_MS);
      if (base && now) {
        shifts[c] = Math.round(shift(c, base, now) * 10) / 10;
        if (shifts[c] >= MIN_SHIFT) hits += 1;
      }
    }
  } finally {
    show(null);
  }
  return { passed: hits >= NEED, hits, shifts };
}

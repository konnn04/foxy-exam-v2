/**
 * The phone camera sent upright whatever the screen does: most candidates keep rotation locked in portrait, so a phone
 * lying sideways still delivers portrait frames with the room turned 90°. Gravity tells which way the phone really
 * stands; the frames are turned on a canvas and the canvas track is what gets published.
 */
export type Turn = 0 | 90 | -90;
export type Stance = 'portrait' | 'landscape-left' | 'landscape-right';

const IOS = typeof navigator !== 'undefined' && /iP(hone|ad|od)/.test(navigator.userAgent);
const FLIP_KEY = 'foxy.upright.flip';

// Browsers disagree on the sign of the gravity axes: start from a guess, then learn it from the phone standing upright
// (it does while the QR code is scanned): y then points up.
let axisSign = IOS ? -1 : 1;
let flipped = (() => {
  try {
    return localStorage.getItem(FLIP_KEY) === '1';
  } catch {
    return false;
  }
})();

/** The candidate says the picture is upside down: turn the other way from now on, remembered on this phone. */
export function flipTurn(): void {
  flipped = !flipped;
  try {
    localStorage.setItem(FLIP_KEY, flipped ? '1' : '0');
  } catch {
    /* private mode */
  }
}

/**
 * `accelerationIncludingGravity` -> how the phone stands; null while unclear (lying flat, or between two stances).
 * landscape-left = the top of the phone points left (its right edge is up).
 */
export function stanceFromGravity(x: number, y: number, z: number): Stance | null {
  if (Math.abs(y) > 7 && Math.abs(x) < 2.5 && Math.abs(z) < 7) axisSign = y > 0 ? 1 : -1;
  const gx = axisSign * x;
  const gy = axisSign * y;
  if (Math.abs(z) > 8.5) return null;
  if (Math.abs(gx) > 4 && Math.abs(gx) > Math.abs(gy) * 1.3) return gx > 0 ? 'landscape-left' : 'landscape-right';
  if (Math.abs(gy) > 4 && Math.abs(gy) > Math.abs(gx) * 1.3) return 'portrait';
  return null;
}

/** The turn a portrait frame needs for the phone's stance; front-camera frames are mirrored left-right, so they turn the other way. */
export function turnFor(stance: Stance, framePortrait: boolean, front: boolean): Turn {
  if (!framePortrait || stance === 'portrait') return 0;
  const t: Turn = (stance === 'landscape-left') !== flipped ? -90 : 90;
  return front ? (-t as Turn) : t;
}

export interface Upright {
  /** the track to publish: it stays the same when the camera behind it changes */
  track: MediaStreamTrack;
  stream: MediaStream;
  setSource: (s: MediaStream, front: boolean) => void;
  /** true while the picture sent is taller than wide (the phone really stands upright) */
  portrait: () => boolean;
  /** the turn applied to the camera frames right now (the preview shows the raw camera, its guides turn back by this) */
  turn: () => Turn;
  /** a JPEG of the picture as it is sent */
  snapshot: (quality?: number) => Promise<Blob | null>;
  stop: () => void;
}

/** null when the browser cannot capture a canvas: the raw camera track is published then. */
export function createUpright(stance: () => Stance, fps = 12): Upright | null {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx || typeof canvas.captureStream !== 'function') return null;
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  let front = false;
  let tallOut = false;
  let lastTurn: Turn = 0;
  canvas.width = 1280;
  canvas.height = 720;
  const out = canvas.captureStream(fps);

  const draw = () => {
    const sw = video.videoWidth;
    const sh = video.videoHeight;
    if (!sw || !sh || video.readyState < 2) return;
    const turn = turnFor(stance(), sh > sw, front);
    lastTurn = turn;
    const w = turn ? sh : sw;
    const h = turn ? sw : sh;
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    tallOut = h > w;
    ctx.setTransform(1, 0, 0, 1, w / 2, h / 2);
    ctx.rotate((turn * Math.PI) / 180);
    ctx.drawImage(video, -sw / 2, -sh / 2, sw, sh);
  };
  const timer = window.setInterval(draw, Math.round(1000 / fps));

  return {
    track: out.getVideoTracks()[0],
    stream: out,
    setSource: (s, isFront) => {
      front = isFront;
      video.srcObject = s;
      void video.play().catch(() => {});
    },
    portrait: () => tallOut,
    turn: () => lastTurn,
    snapshot: (quality = 0.75) => new Promise((resolve) => (canvas.width > 1 ? canvas.toBlob(resolve, 'image/jpeg', quality) : resolve(null))),
    stop: () => {
      window.clearInterval(timer);
      out.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
    },
  };
}

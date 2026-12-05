import { translate } from "./i18n";
import { ConnectionState, Room, RoomEvent, Track } from "livekit-client";
import type { MediaProfile, MediaTrackProfile } from "./api";

/** Camera / microphone / screen helpers shared by the pre-exam setup and the exam windows. */

export type MediaFailure = "denied" | "notfound" | "busy" | "unsupported" | "surface" | "unknown";

/** Sending video to the proctors needs WebRTC. Some webviews (notably WebKitGTK builds on Linux) ship without it. */
export const hasWebRTC = (): boolean => typeof RTCPeerConnection !== "undefined";

export function explain(err: unknown): MediaFailure {
  if (err instanceof WrongSurfaceError) return "surface";
  const name = (err as { name?: string } | null)?.name;
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return "denied";
    case "NotFoundError":
    case "OverconstrainedError":
      return "notfound";
    case "NotReadableError":
    case "AbortError":
      return "busy";
    case "TypeError":
      return "unsupported";
    default:
      return "unknown";
  }
}

/** Message for a failure, in the language currently selected. */
export const failureText = (f: MediaFailure): string => translate(`media.${f}`);

// ---------------------------------------------------------------------------------------------
// Quality profile: sent by the server with the exam detail and the realtime session, remembered so a
// window reopened mid-exam (or an older server that sends nothing) still uses the last known one.
// ---------------------------------------------------------------------------------------------

export const DEFAULT_MEDIA_PROFILE: MediaProfile = {
  camera: { width: 1280, height: 720, fps: 15, max_bitrate: 900_000, content_hint: "detail", degradation: "balanced" },
  screen: { width: 1280, height: 720, fps: 5, max_bitrate: 600_000, content_hint: "detail", degradation: "maintain-resolution" },
  simulcast: false,
};
const PROFILE_KEY = "foxy:media-profile";
let profile: MediaProfile | null = null;

const sane = (t: Partial<MediaTrackProfile> | undefined, d: MediaTrackProfile): MediaTrackProfile => {
  const num = (v: unknown, min: number, max: number, def: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : def);
  return {
    width: num(t?.width, 320, 3840, d.width),
    height: num(t?.height, 180, 2160, d.height),
    fps: num(t?.fps, 1, 30, d.fps),
    max_bitrate: num(t?.max_bitrate, 100_000, 5_000_000, d.max_bitrate),
    content_hint: t?.content_hint === "motion" || t?.content_hint === "detail" || t?.content_hint === "text" ? t.content_hint : d.content_hint,
    degradation: t?.degradation === "balanced" || t?.degradation === "maintain-framerate" || t?.degradation === "maintain-resolution" ? t.degradation : d.degradation,
  };
};

export function setMediaProfile(p: Partial<MediaProfile> | null | undefined) {
  if (!p) return;
  profile = { camera: sane(p.camera, DEFAULT_MEDIA_PROFILE.camera), screen: sane(p.screen, DEFAULT_MEDIA_PROFILE.screen), simulcast: !!p.simulcast };
  try {
    localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
  } catch {
    /* only a convenience */
  }
}

export function getMediaProfile(): MediaProfile {
  if (profile) return profile;
  try {
    const stored = JSON.parse(localStorage.getItem(PROFILE_KEY) ?? "null") as Partial<MediaProfile> | null;
    if (stored) {
      setMediaProfile(stored);
      return profile ?? DEFAULT_MEDIA_PROFILE;
    }
  } catch {
    /* unreadable: the defaults */
  }
  return DEFAULT_MEDIA_PROFILE;
}

/** The violation-clip recorder's scaled-down copy of a live track: never above the live quality, capped for upload size. */
export function clipProfile(source: "camera" | "screen"): { constraints: MediaTrackConstraints; bitrate: number } {
  const live = getMediaProfile()[source];
  const cap = source === "camera" ? { w: 640, h: 360, fps: 10, bitrate: 300_000 } : { w: 1280, h: 720, fps: 5, bitrate: 450_000 };
  const fps = Math.min(cap.fps, live.fps);
  return {
    constraints: { width: { ideal: Math.min(cap.w, live.width) }, height: { ideal: Math.min(cap.h, live.height) }, frameRate: { ideal: fps, max: fps } },
    bitrate: Math.min(cap.bitrate, live.max_bitrate),
  };
}

const hint = (stream: MediaStream, value: string) => {
  for (const t of stream.getVideoTracks()) {
    try {
      t.contentHint = value;
    } catch {
      /* not supported by this webview */
    }
  }
  return stream;
};

const CAMERA_KEY = "foxy:camera-id";

export const getPreferredCamera = (): string | null => {
  try {
    return localStorage.getItem(CAMERA_KEY);
  } catch {
    return null;
  }
};
export const setPreferredCamera = (id: string) => {
  try {
    localStorage.setItem(CAMERA_KEY, id);
  } catch {
    /* only a convenience */
  }
};

export interface CameraInfo {
  id: string;
  label: string;
}

/** Cameras the OS exposes. Labels stay empty until the page has been granted camera access once. */
export async function listCameras(): Promise<CameraInfo[]> {
  const all = await navigator.mediaDevices.enumerateDevices();
  // WebKit can list the same camera more than once under one id: keep the first, the list is rendered with the id as key
  const seen = new Set<string>();
  return all
    .filter((d) => d.kind === "videoinput" && !seen.has(d.deviceId) && !!seen.add(d.deviceId))
    .map((d, i) => ({ id: d.deviceId, label: d.label || `Camera ${i + 1}` }));
}

/** Opens the chosen camera (the remembered one by default); falls back to any camera if that one is gone. */
export async function openCamera(deviceId: string | null = getPreferredCamera()): Promise<MediaStream> {
  const p = getMediaProfile().camera;
  // ideal (not exact): a camera without that mode gives its closest one instead of failing
  const base = { width: { ideal: p.width }, height: { ideal: p.height }, frameRate: { ideal: p.fps } };
  if (deviceId) {
    try {
      return hint(await navigator.mediaDevices.getUserMedia({ video: { ...base, deviceId: { exact: deviceId } }, audio: false }), p.content_hint);
    } catch (e) {
      if ((e as { name?: string })?.name !== "OverconstrainedError" && (e as { name?: string })?.name !== "NotFoundError") throw e;
    }
  }
  return hint(await navigator.mediaDevices.getUserMedia({ video: base, audio: false }), p.content_hint);
}

export const openMic = () => navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: false });

/** Thrown when the student picked a window or a browser tab instead of the whole screen. */
export class WrongSurfaceError extends Error {
  constructor() {
    super("Hãy chọn “Toàn màn hình” (Entire screen), không chia sẻ một cửa sổ hay tab.");
    this.name = "WrongSurfaceError";
  }
}

/**
 * Needs a user gesture (the student clicks a button). Windows picks the whole screen without a picker (browser args in
 * tauri.conf.json, docs/CLIENT_SECURITY.md 3.4); elsewhere the OS picker shows. Only a whole monitor is
 * accepted - a window or tab would let the candidate hide everything else - and system audio is captured too.
 */
export async function openScreen(): Promise<MediaStream> {
  const p = getMediaProfile().screen;
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: { width: { max: p.width }, height: { max: p.height }, frameRate: { ideal: p.fps, max: p.fps }, displaySurface: "monitor" },
    audio: true,
    selfBrowserSurface: "exclude",
    monitorTypeSurfaces: "include",
    surfaceSwitching: "exclude",
    systemAudio: "include",
  } as DisplayMediaStreamOptions);
  const surface = (stream.getVideoTracks()[0]?.getSettings() as { displaySurface?: string } | undefined)?.displaySurface;
  if (surface && surface !== "monitor") {
    stopStream(stream);
    throw new WrongSurfaceError();
  }
  return hint(stream, p.content_hint);
}

export function stopStream(s: MediaStream | null | undefined) {
  s?.getTracks().forEach((t) => t.stop());
}

/** Live microphone level 0..1 (RMS). Returns a stop function. */
export function micMeter(stream: MediaStream, onLevel: (level: number) => void): () => void {
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new Ctx();
  const src = ctx.createMediaStreamSource(stream);
  const an = ctx.createAnalyser();
  an.fftSize = 512;
  src.connect(an);
  const buf = new Uint8Array(an.fftSize);
  let raf = 0;
  const loop = () => {
    an.getByteTimeDomainData(buf);
    let sum = 0;
    for (const v of buf) sum += ((v - 128) / 128) ** 2;
    onLevel(Math.min(1, Math.sqrt(sum / buf.length) * 4));
    raf = requestAnimationFrame(loop);
  };
  loop();
  return () => {
    cancelAnimationFrame(raf);
    src.disconnect();
    void ctx.close();
  };
}

/** Tell the caller when a captured track dies (camera unplugged, screen share stopped). */
export function onTrackEnded(stream: MediaStream | null, cb: () => void): () => void {
  if (!stream) return () => {};
  const tracks = stream.getTracks();
  tracks.forEach((t) => t.addEventListener("ended", cb));
  return () => tracks.forEach((t) => t.removeEventListener("ended", cb));
}

// ---------------------------------------------------------------------------------------------
// LiveKit: publish camera + screen into the exam room. The record service starts egress by itself
// when it sees the published tracks, so the client only has to publish (and never subscribe).
// ---------------------------------------------------------------------------------------------

export interface LiveKitInfo {
  url: string;
  token: string;
  room: string;
  identity: string;
}

export class LiveKitPublisher {
  private room: Room | null = null;
  private tracks = new Map<string, MediaStreamTrack>();

  constructor(private onState?: (state: "connecting" | "connected" | "reconnecting" | "disconnected") => void) {}

  async connect(info: LiveKitInfo): Promise<void> {
    const room = new Room({ adaptiveStream: false, dynacast: false });
    room
      .on(RoomEvent.ConnectionStateChanged, (s) => {
        this.onState?.(
          s === ConnectionState.Connected ? "connected" : s === ConnectionState.Reconnecting ? "reconnecting" : s === ConnectionState.Disconnected ? "disconnected" : "connecting",
        );
      })
      .on(RoomEvent.Disconnected, () => this.tracks.clear());
    this.onState?.("connecting");
    await room.connect(info.url, info.token, { autoSubscribe: false });
    this.room = room;
  }

  /** The microphone, recorded by the record service next to the camera. */
  async publishMic(stream: MediaStream): Promise<void> {
    const track = stream.getAudioTracks()[0];
    if (!this.room || !track || this.tracks.get("mic") === track) return;
    const old = this.tracks.get("mic");
    if (old) await this.room.localParticipant.unpublishTrack(old).catch(() => {});
    await this.room.localParticipant.publishTrack(track, { source: Track.Source.Microphone, dtx: true, red: false }).catch(() => {});
    this.tracks.set("mic", track);
  }

  /** The system sound of the shared screen. */
  async publishAudio(stream: MediaStream): Promise<void> {
    const track = stream.getAudioTracks()[0];
    if (!this.room || !track || this.tracks.get("screen-audio") === track) return;
    await this.room.localParticipant.publishTrack(track, { source: Track.Source.ScreenShareAudio }).catch(() => {});
    this.tracks.set("screen-audio", track);
  }

  async publish(kind: "camera" | "screen", stream: MediaStream): Promise<void> {
    const track = stream.getVideoTracks()[0];
    if (!this.room || !track) return;
    const old = this.tracks.get(kind);
    if (old === track) return;
    if (old) await this.room.localParticipant.unpublishTrack(old).catch(() => {});
    const all = getMediaProfile();
    const p = all[kind];
    const encoding = { maxBitrate: p.max_bitrate, maxFramerate: p.fps };
    await this.room.localParticipant.publishTrack(track, {
      source: kind === "camera" ? Track.Source.Camera : Track.Source.ScreenShare,
      simulcast: all.simulcast,
      videoEncoding: encoding,
      ...(kind === "screen" ? { screenShareEncoding: encoding } : {}),
      degradationPreference: p.degradation,
    });
    this.tracks.set(kind, track);
  }

  async disconnect(): Promise<void> {
    this.tracks.clear();
    await this.room?.disconnect().catch(() => {});
    this.room = null;
    this.onState?.("disconnected");
  }
}

import { Head } from '@inertiajs/react';
import { Room, RoomEvent, Track } from 'livekit-client';
import { Check, CheckCircle2, Compass, Grid3x3, Hand, Laptop, Loader2, Lock, MonitorOff, PowerOff, RotateCw, ScanSearch, SwitchCamera, TriangleAlert, User, Video, X, type LucideIcon } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createUpright, flipTurn, stanceFromGravity, type Stance, type Turn, type Upright } from '@/lib/upright-camera';

type Phase = 'intro' | 'starting' | 'live' | 'ended' | 'error';

interface Exchange {
  state: 'lobby' | 'exam';
  livekit: { url: string; token: string; room: string } | null;
}

/** Standing angle of the phone from the desk: 90 = upright, 0 = flat. 55° or more lets the camera see the candidate and the laptop. */
const TILT_MIN = 55;
/** How often the phone asks the server whether the candidate and the laptop are in its picture (lobby only). */
const AI_EVERY_MS = 5000;

interface AiBox {
  label: 'person' | 'laptop';
  x: number;
  y: number;
  w: number;
  h: number;
}

interface AiResult {
  ok: boolean;
  problem: string | null;
  message: string;
  boxes?: AiBox[];
  skipped?: boolean;
}

/**
 * The preview shows the picture that is sent (the upright copy) with the guides drawn on it, in ONE box: picture and
 * guides can never disagree. When the screen is locked in portrait and the phone lies sideways, the whole box turns
 * back by the same angle the frames were turned, so it looks like the room to the person holding the phone.
 */
function Viewfinder({ view, aspect, children }: { view: number; aspect: number; children: ReactNode }) {
  const outer = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = outer.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setRoom({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const sideways = view % 180 !== 0;
  // the box's own size: its width runs along the screen's height when it is turned
  const maxW = sideways ? room.h : room.w;
  const maxH = sideways ? room.w : room.h;
  const w = Math.max(0, Math.min(maxW, maxH * aspect));
  const h = aspect > 0 ? w / aspect : 0;
  return (
    <div ref={outer} className="relative h-[calc(100vh-220px)] w-full overflow-hidden">
      <div className="absolute left-1/2 top-1/2" style={{ width: w, height: h, transform: `translate(-50%, -50%) rotate(${view}deg)` }}>
        {children}
      </div>
    </div>
  );
}

function Check1({ ok, icon: Icon, label }: { ok: boolean | null; icon: LucideIcon; label: string }) {
  return (
    <span className={`flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-medium ${ok === null ? 'bg-zinc-800 text-zinc-400' : ok ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300'}`}>
      <Icon className="size-3.5" />
      {label}
      {ok !== null && (ok ? <Check className="size-3" /> : <X className="size-3" />)}
    </span>
  );
}

const api = (token: string, path: string) => `/api/v1/public/mobile-camera/${token}/${path}`;

async function openCamera(facing: 'environment' | 'user'): Promise<MediaStream> {
  const tries: MediaStreamConstraints[] = [
    { video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 12, max: 15 } }, audio: false },
    { video: { facingMode: facing }, audio: false },
    { video: true, audio: false },
  ];
  let last: unknown;
  for (const c of tries) {
    try {
      return await navigator.mediaDevices.getUserMedia(c);
    } catch (e) {
      last = e;
      if (!(e instanceof DOMException && e.name === 'OverconstrainedError')) throw e;
    }
  }
  throw last;
}

function cameraError(e: unknown): string {
  const name = (e as { name?: string })?.name;
  if (name === 'NotAllowedError') return 'Trình duyệt chưa cho phép dùng camera. Mở cài đặt trang web, cho phép camera rồi thử lại.';
  if (name === 'NotFoundError') return 'Không tìm thấy camera trên điện thoại.';
  if (name === 'NotReadableError') return 'Camera đang được ứng dụng khác sử dụng. Đóng ứng dụng đó rồi thử lại.';
  return e instanceof Error ? e.message : 'Không mở được camera.';
}

/** The phone as the candidate's second camera: opened from the QR code in the exam lobby. */
export default function MobileCamera({ token }: { token: string }) {
  const [phase, setPhase] = useState<Phase>('intro');
  const [exam, setExam] = useState(false);
  const [message, setMessage] = useState('');
  // the front camera by default: the candidate sees the preview on the phone's screen while placing it
  const [facing, setFacing] = useState<'environment' | 'user'>('user');
  const [tilt, setTilt] = useState<number | null>(null);
  const [grid, setGrid] = useState(true);
  const [portrait, setPortrait] = useState(false);
  const [tiltWarning, setTiltWarning] = useState<string | null>(null);
  /** the accelerometer says the phone is being moved / held (it must stand still on the desk) */
  const [moving, setMoving] = useState(false);
  const [dark, setDark] = useState(false);
  const [backgrounded, setBackgrounded] = useState(false);
  const [turn, setTurn] = useState<Turn>(0);
  const [view, setView] = useState(0);
  const [aspect, setAspect] = useState(16 / 9);
  const [ai, setAi] = useState<AiResult | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const room = useRef<Room | null>(null);
  const wake = useRef<{ release: () => Promise<void> } | null>(null);
  const retry = useRef<number | undefined>(undefined);
  const statusTimer = useRef<number | undefined>(undefined);
  const busy = useRef(false);
  const closed = useRef(false);
  const facingRef = useRef(facing);
  facingRef.current = facing;
  const portraitRef = useRef(portrait);
  portraitRef.current = portrait;
  const tiltRef = useRef<string | null>(null);
  tiltRef.current = tiltWarning;
  const movingRef = useRef(false);
  movingRef.current = moving;
  /** the published picture, turned upright from gravity (null = browser cannot, the raw camera is sent) */
  const upright = useRef<Upright | null>(null);
  const stance = useRef<Stance>('portrait');

  const requestWakeLock = useCallback(async () => {
    try {
      const nav = navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } };
      wake.current = (await nav.wakeLock?.request('screen').catch(() => null)) ?? null;
    } catch {
      /* WakeLock API not supported */
    }
  }, []);

  /** Broadcast real-time phone sensor/state telemetry to the candidate's desktop over LiveKit data channel. */
  const sendPhoneSignal = useCallback((type: string, extra: Record<string, unknown> = {}) => {
    const r = room.current;
    if (!r || r.state !== 'connected') return;
    try {
      const payload = JSON.stringify({
        type,
        facing: facingRef.current,
        portrait: portraitRef.current,
        tiltWarning: tiltRef.current,
        moving: movingRef.current,
        visibility: document.visibilityState,
        ts: Date.now(),
        ...extra,
      });
      void r.localParticipant.publishData(new TextEncoder().encode(payload), { reliable: true }).catch(() => {});
    } catch {
      /* ignore data channel error */
    }
  }, []);

  // Orientation & Tilt sensor check (camera-orientation-check)
  useEffect(() => {
    // judged on the picture that is sent, not on the screen: a phone locked in portrait but lying sideways is fine
    const checkOrientation = () => {
      const u = upright.current;
      const v = video.current;
      const next = u ? u.portrait() : Boolean(v && v.videoWidth > 0 && v.videoHeight > v.videoWidth);
      setPortrait(next);
      const t = u ? u.turn() : 0;
      setTurn(t);
      // a page that turned with the phone shows the upright picture as it is; a page locked in portrait turns it back
      setView(t !== 0 && window.innerWidth <= window.innerHeight ? -t : 0);
      if (v && v.videoWidth > 0 && v.videoHeight > 0) setAspect(v.videoWidth / v.videoHeight);
    };
    checkOrientation();
    const orientTimer = window.setInterval(checkOrientation, 700);

    const onDeviceOrientation = (e: DeviceOrientationEvent) => {
      // beta: [-180, 180] front-to-back tilt (0 = flat on table), gamma: [-90, 90] left-to-right tilt
      if (e.beta === null && e.gamma === null) return;
      const b = Math.abs(e.beta ?? 0);
      const g = Math.abs(e.gamma ?? 0);
      // When lying flat face-up or face-down on the desk, both beta (near 0 or 180) and gamma (near 0) are flat
      const flatBeta = b < 18 || b > 162;
      const flatGamma = g < 18;
      if (flatBeta && flatGamma) {
        setTiltWarning('Điện thoại đang đặt nằm phẳng trên mặt bàn (úp/ngửa). Hãy dựng nghiêng điện thoại (~60°–100°) hướng vào bạn và laptop.');
      } else {
        setTiltWarning(null);
      }
    };
    window.addEventListener('deviceorientation', onDeviceOrientation);

    return () => {
      window.clearInterval(orientTimer);
      window.removeEventListener('deviceorientation', onDeviceOrientation);
    };
  }, []);

  // Stillness: a phone standing on the desk barely changes its acceleration. Being held or picked up shakes it.
  // The change between two samples (jerk) is smoothed; above ~0.6 m/s² for 1.5 s = moving, below 0.25 for 3 s = still again.
  useEffect(() => {
    let last: [number, number, number] | null = null;
    let level = 0;
    let since = 0;
    let state = false;
    const onMotion = (e: DeviceMotionEvent) => {
      const a = e.accelerationIncludingGravity;
      if (!a || a.x === null || a.y === null || a.z === null) return;
      const cur: [number, number, number] = [a.x, a.y, a.z];
      const st = stanceFromGravity(a.x, a.y, a.z);
      if (st) stance.current = st;
      const g = Math.hypot(a.x, a.y, a.z);
      if (g > 5) {
        const deg = Math.round((Math.acos(Math.min(1, Math.abs(a.z) / g)) * 180) / Math.PI);
        setTilt((t) => (t === null || Math.abs(t - deg) >= 3 ? deg : t));
      }
      if (last) {
        const d = Math.hypot(cur[0] - last[0], cur[1] - last[1], cur[2] - last[2]);
        level = level * 0.85 + d * 0.15;
      }
      last = cur;
      const now = Date.now();
      const want = state ? level > 0.25 : level > 0.6;
      if (want === state) {
        since = 0;
        return;
      }
      since ||= now;
      if (now - since >= (state ? 3000 : 1500)) {
        state = want;
        since = 0;
        setMoving(want);
      }
    };
    window.addEventListener('devicemotion', onMotion);
    return () => window.removeEventListener('devicemotion', onMotion);
  }, []);

  useEffect(() => {
    if (phase === 'live') sendPhoneSignal(moving ? 'PHONE_MOVED' : 'PHONE_STILL', { moving });
  }, [moving, phase, sendPhoneSignal]);

  // Notify desktop immediately when orientation or tilt changes while live
  useEffect(() => {
    if (phase === 'live') {
      sendPhoneSignal('ORIENTATION_CHANGED', { portrait, tiltWarning });
    }
  }, [portrait, tiltWarning, phase, sendPhoneSignal]);

  const stopAll = useCallback(() => {
    closed.current = true;
    window.clearTimeout(retry.current);
    window.clearInterval(statusTimer.current);
    void room.current?.disconnect();
    room.current = null;
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    upright.current?.stop();
    upright.current = null;
    void wake.current?.release().catch(() => {});
    wake.current = null;
  }, []);

  /** Joins (or re-joins) the private room and publishes the camera. A dropped connection comes back here by itself. */
  const join = useCallback(async (cameraSwitched = false) => {
    if (busy.current || !stream.current || closed.current) return;
    busy.current = true;
    try {
      const res = await fetch(api(token, 'exchange'), { method: 'POST', headers: { Accept: 'application/json' } });
      if (res.status === 410) {
        stopAll();
        setPhase('ended');
        return;
      }
      const ex = (await res.json()) as Exchange;
      if (!ex.livekit) throw new Error('Máy chủ chưa bật hệ thống phát hình.');

      // forget the old room BEFORE closing it: its Disconnected event must not schedule yet another join (reconnect loop)
      const old = room.current;
      room.current = null;
      await old?.disconnect();
      const r = new Room({ adaptiveStream: false, dynacast: false });
      r.on(RoomEvent.Disconnected, () => {
        if (room.current !== r || closed.current) return;
        setMessage('Mất kết nối, đang kết nối lại…');
        retry.current = window.setTimeout(() => void join(), 3000);
      });
      await r.connect(ex.livekit.url, ex.livekit.token);
      room.current = r;
      const videoTrack = stream.current.getVideoTracks()[0];
      await r.localParticipant.publishTrack(upright.current?.track ?? videoTrack, {
        source: Track.Source.Camera,
        simulcast: false,
        videoEncoding: { maxBitrate: 600_000, maxFramerate: 12 },
      });
      await fetch(api(token, 'ack'), { method: 'POST' });
      setExam(ex.state === 'exam');
      setPhase('live');
      setMessage('');
      const trackSettings = videoTrack?.getSettings();
      sendPhoneSignal(cameraSwitched ? 'CAMERA_SWITCHED' : 'PHONE_LIVE', {
        deviceId: trackSettings?.deviceId ?? null,
        facingMode: trackSettings?.facingMode ?? facingRef.current,
      });

      window.clearInterval(statusTimer.current);
      statusTimer.current = window.setInterval(() => {
        if (room.current?.state === 'connected') {
          sendPhoneSignal('PHONE_HEARTBEAT');
          // Periodically check if the session transitioned from lobby to exam
          void fetch(api(token, 'exchange'), { method: 'POST', headers: { Accept: 'application/json' } })
            .then(async (resp) => {
              if (resp.status === 410) {
                stopAll();
                setPhase('ended');
              } else if (resp.ok) {
                const data = (await resp.json()) as Exchange;
                setExam(data.state === 'exam');
              }
            })
            .catch(() => {});
        }
      }, 6000);
    } catch (e) {
      if (closed.current) return;
      setMessage(e instanceof Error ? e.message : 'Không kết nối được.');
      if (phase !== 'live') setPhase('error');
      else retry.current = window.setTimeout(() => void join(), 4000);
    } finally {
      busy.current = false;
    }
  }, [phase, sendPhoneSignal, stopAll, token]);

  const start = useCallback(
    async (side: 'environment' | 'user', isSwitch = false) => {
      // Request DeviceOrientation permission on iOS 13+ when triggered by user gesture
      try {
        const DOE = window.DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> } | undefined;
        if (typeof DOE?.requestPermission === 'function') {
          await DOE.requestPermission().catch(() => {});
        }
        const DME = window.DeviceMotionEvent as unknown as { requestPermission?: () => Promise<string> } | undefined;
        if (typeof DME?.requestPermission === 'function') {
          await DME.requestPermission().catch(() => {});
        }
      } catch {
        /* ignore */
      }
      // connected with the upright track: only the camera behind it changes, the room and the published track stay
      const swap = isSwitch && !!upright.current && room.current?.state === 'connected';
      if (!swap) setPhase('starting');
      setMessage('');
      closed.current = false;
      try {
        stream.current?.getTracks().forEach((t) => t.stop());
        const cam = await openCamera(side);
        stream.current = cam;
        upright.current ??= createUpright(() => stance.current);
        upright.current?.setSource(cam, side === 'user');
        if (video.current) {
          // the preview is the picture that is sent (the upright copy); the raw camera only when a canvas cannot be captured
          const shown = upright.current?.stream ?? cam;
          if (video.current.srcObject !== shown) video.current.srcObject = shown;
          await video.current.play().catch(() => {});
        }
        cam.getVideoTracks()[0]?.addEventListener('ended', () => {
          if (closed.current || stream.current !== cam) return;
          sendPhoneSignal('CAMERA_ENDED');
          // the system took the camera away (rotation, another app): try to reopen it once before asking the candidate
          window.setTimeout(() => {
            if (closed.current || stream.current !== cam) return;
            void openCamera(side)
              .then((again) => {
                stream.current = again;
                upright.current?.setSource(again, side === 'user');
                if (video.current && !upright.current) video.current.srcObject = again;
                sendPhoneSignal('CAMERA_RESTORED');
              })
              .catch(() => {
                setPhase('error');
                setMessage('Camera đã bị tắt hoặc bị gián đoạn. Hãy mở lại ngay để tiếp tục thi.');
              });
          }, 600);
        });
        await requestWakeLock();
        if (swap) {
          setPhase('live');
          const s2 = cam.getVideoTracks()[0]?.getSettings();
          sendPhoneSignal('CAMERA_SWITCHED', { deviceId: s2?.deviceId ?? null, facingMode: s2?.facingMode ?? side });
          return;
        }
        await join(isSwitch);
      } catch (e) {
        setPhase('error');
        setMessage(cameraError(e));
      }
    },
    [join, requestWakeLock, sendPhoneSignal],
  );

  // Detect phone screen lock / app switch / tab backgrounding
  useEffect(() => {
    const onVisibility = () => {
      if (closed.current) return;
      if (document.visibilityState === 'hidden') {
        setBackgrounded(true);
        sendPhoneSignal('PHONE_SCREEN_OFF');
      } else {
        setBackgrounded(false);
        void requestWakeLock();
        // If camera track stopped while phone was locked on iOS/Android, restart camera & notify desktop
        const track = stream.current?.getVideoTracks()[0];
        if (phase === 'live' && (!track || track.readyState === 'ended' || !track.enabled)) {
          void start(facingRef.current, true);
        } else if (phase === 'live') {
          sendPhoneSignal('PHONE_FOREGROUND');
        }
      }
    };
    const onPageHide = () => sendPhoneSignal('PHONE_SCREEN_OFF');
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [phase, requestWakeLock, sendPhoneSignal, start]);

  useEffect(() => () => stopAll(), [stopAll]);

  // in the lobby the phone checks its own picture with the server's AI: the result shows here and on the computer
  useEffect(() => {
    if (phase !== 'live' || exam) return;
    let stop = false;
    const check = async () => {
      if (stop || document.visibilityState === 'hidden' || portraitRef.current) return;
      let blob: Blob | null = (await upright.current?.snapshot()) ?? null;
      const v = video.current;
      if (!blob && v && v.videoWidth > 0) {
        const c = document.createElement('canvas');
        const k = Math.min(1, 960 / v.videoWidth);
        c.width = Math.round(v.videoWidth * k);
        c.height = Math.round(v.videoHeight * k);
        c.getContext('2d')?.drawImage(v, 0, 0, c.width, c.height);
        blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.75));
      }
      if (!blob || stop) return;
      const body = new FormData();
      body.append('frame', blob, 'frame.jpg');
      setAiBusy(true);
      try {
        const res = await fetch(api(token, 'verify'), { method: 'POST', body, headers: { Accept: 'application/json' } });
        if (res.ok && !stop) setAi((await res.json()) as AiResult);
      } catch {
        /* offline for a moment: the next round tries again */
      } finally {
        setAiBusy(false);
      }
    };
    const first = window.setTimeout(() => void check(), 2000);
    const timer = window.setInterval(() => void check(), AI_EVERY_MS);
    return () => {
      stop = true;
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [phase, exam, token]);

  const placed = { landscape: !portrait, tilt: tilt === null ? null : tilt >= TILT_MIN, still: !moving, ai: exam || !ai ? null : ai.ok };
  const placedOk = placed.landscape && placed.tilt !== false && placed.still && !tiltWarning && placed.ai !== false;
  const wasOk = useRef(false);
  useEffect(() => {
    if (phase === 'live' && placedOk && !wasOk.current) navigator.vibrate?.([40, 60, 40]);
    wasOk.current = placedOk;
  }, [placedOk, phase]);

  const flip = () => {
    if (exam) {
      setMessage('Không được tự ý đổi ống kính camera khi đang trong giờ làm bài.');
      sendPhoneSignal('CAMERA_SWITCH_ATTEMPTED');
      return;
    }
    const next = facing === 'environment' ? 'user' : 'environment';
    setFacing(next);
    if (phase === 'live') void start(next, true);
  };

  return (
    <div className="flex min-h-screen flex-col bg-zinc-950 text-zinc-100">
      <Head title="Camera mở rộng" />
      <div className="relative flex-1 bg-black">
        <div className="relative">
          <Viewfinder view={view} aspect={aspect}>
          <video ref={video} playsInline muted className="absolute inset-0 size-full bg-black object-contain" />
          {grid && phase === 'live' && (
            <div className="pointer-events-none absolute inset-0 overflow-hidden">
              {/* thirds */}
              <div className="absolute inset-y-0 left-1/3 border-l border-white/25" />
              <div className="absolute inset-y-0 left-2/3 border-l border-white/25" />
              <div className="absolute inset-x-0 top-1/3 border-t border-white/25" />
              <div className="absolute inset-x-0 top-2/3 border-t border-white/25" />
              {!exam && !portrait && (
                <>
                  {/* where the candidate and the laptop should sit in the picture */}
                  <div className="absolute left-[6%] top-[12%] flex h-[62%] w-[30%] flex-col items-center justify-center gap-1 rounded-[40%_40%_12px_12px] border-2 border-dashed border-sky-300/70 text-sky-200">
                    <User className="size-7" />
                    <span className="rounded bg-black/50 px-1.5 text-[10px] font-semibold">Bạn + 2 tay</span>
                  </div>
                  <div className="absolute bottom-[10%] right-[6%] flex h-[42%] w-[38%] flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-emerald-300/70 text-emerald-200">
                    <Laptop className="size-7" />
                    <span className="rounded bg-black/50 px-1.5 text-[10px] font-semibold">Màn hình laptop</span>
                  </div>
                  <div className="absolute inset-x-0 top-[78%] border-t-2 border-dashed border-amber-300/60">
                    <span className="absolute left-2 -translate-y-full rounded bg-black/50 px-1.5 text-[10px] text-amber-200">mép bàn</span>
                  </div>
                  {/* what the AI found in the last check */}
                  {ai?.boxes?.map((b) => (
                    <div
                      key={b.label}
                      className={`absolute rounded border-2 ${b.label === 'person' ? 'border-sky-400' : 'border-emerald-400'}`}
                      style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` }}
                    >
                      <span className={`absolute -top-5 left-0 rounded px-1 text-[10px] font-semibold text-black ${b.label === 'person' ? 'bg-sky-400' : 'bg-emerald-400'}`}>
                        {b.label === 'person' ? 'Bạn' : 'Laptop'}
                      </span>
                    </div>
                  ))}
                </>
              )}
            </div>
          )}
          </Viewfinder>
          {phase === 'live' && turn !== 0 && (
            <button
              type="button"
              onClick={flipTurn}
              className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-black/75 px-3 py-1.5 text-xs font-semibold text-white"
            >
              <RotateCw className="size-3.5" /> Hình bị ngược? Lật 180°
            </button>
          )}
        </div>
        {phase !== 'live' && phase !== 'starting' && <div className="absolute inset-0 flex items-center justify-center bg-zinc-950/90" />}
        {phase === 'live' && (
          <span className="absolute left-3 top-3 flex items-center gap-1.5 rounded-full bg-black/70 px-3 py-1 text-xs font-semibold">
            <span className="size-2 animate-pulse rounded-full bg-red-500" />
            {exam ? 'ĐANG GIÁM SÁT PHÒNG THI' : 'ĐÃ KẾT NỐI — CHỜ KIỂM TRA GÓC ĐẶT'}
          </span>
        )}
        {phase === 'live' && (
          <button
            type="button"
            onClick={() => setGrid((g) => !g)}
            aria-pressed={grid}
            aria-label="Bật/tắt lưới căn góc"
            className={`absolute right-3 top-3 grid size-8 place-items-center rounded-full ${grid ? 'bg-white/85 text-black' : 'bg-black/70 text-zinc-300'}`}
          >
            <Grid3x3 className="size-4" />
          </button>
        )}
        {portrait && (phase === 'live' || phase === 'intro') && (
          <div className="absolute inset-x-3 bottom-3 flex items-center gap-2 rounded-xl bg-amber-500/95 px-3 py-2.5 text-xs font-semibold text-black shadow-lg">
            <RotateCw className="size-4 shrink-0 animate-spin" style={{ animationDuration: '4s' }} />
            Bắt buộc xoay ngang điện thoại (Landscape) để thấy rõ cả thí sinh và màn hình laptop.
          </div>
        )}
        {!portrait && !tiltWarning && moving && phase === 'live' && (
          <div className="absolute inset-x-3 bottom-3 flex items-center gap-2 rounded-xl bg-red-600/95 px-3 py-2.5 text-xs font-semibold text-white shadow-lg">
            <Compass className="size-4 shrink-0" /> Điện thoại đang bị di chuyển. Đặt điện thoại đứng yên trên bàn, đúng góc đã kiểm tra.
          </div>
        )}
        {!portrait && tiltWarning && phase === 'live' && (
          <div className="absolute inset-x-3 bottom-3 flex items-center gap-2 rounded-xl bg-red-600/95 px-3 py-2.5 text-xs font-semibold text-white shadow-lg">
            <Compass className="size-4 shrink-0" /> {tiltWarning}
          </div>
        )}
      </div>

      <div className="space-y-3 border-t border-zinc-800 bg-zinc-900 p-4">
        {phase === 'intro' && (
          <>
            <h1 className="text-base font-semibold">Camera giám sát phụ (Điện thoại)</h1>
            <ul className="space-y-1 text-sm text-zinc-300">
              <li>• Đặt điện thoại <b>nằm ngang</b>, <b>màn hình quay về phía bạn</b> (dùng cam trước) ở góc bàn, hướng chéo thấy rõ bạn, hai tay và màn hình laptop.</li>
              <li>• Căn theo lưới và khung gợi ý trên màn hình; dải báo bên dưới chuyển xanh khi góc đặt đạt.</li>
              <li>• Cắm sạc. Dùng nút <b>“Tắt màn hình chống chói”</b> bên dưới thay vì bấm nút nguồn khoá máy.</li>
              <li>• <b>Tuyệt đối không</b> khoá màn hình vật lý, không chuyển ứng dụng hoặc đổi camera trong giờ thi.</li>
            </ul>
            <button onClick={() => void start(facing, false)} className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-orange-600 font-semibold text-white active:scale-[0.99]">
              <Video className="size-5" /> Bật camera và kết nối
            </button>
          </>
        )}
        {phase === 'starting' && (
          <p className="flex items-center justify-center gap-2 py-3 text-sm text-zinc-300">
            <Loader2 className="size-4 animate-spin" /> Đang kết nối máy chủ giám sát…
          </p>
        )}
        {phase === 'live' && (
          <div className={`flex flex-wrap items-center gap-1.5 rounded-xl border p-2 ${placedOk ? 'border-emerald-500/40 bg-emerald-500/10' : 'border-amber-500/40 bg-amber-500/10'}`}>
            <span className={`mr-1 text-xs font-semibold ${placedOk ? 'text-emerald-300' : 'text-amber-300'}`}>{placedOk ? 'Góc đặt đạt' : 'Chưa đạt'}</span>
            <Check1 ok={placed.landscape} icon={RotateCw} label="Nằm ngang" />
            <Check1 ok={placed.tilt} icon={Compass} label={tilt === null ? 'Độ dựng' : `Dựng ${tilt}°`} />
            <Check1 ok={placed.still} icon={Hand} label="Đứng yên" />
            {!exam && <Check1 ok={placed.ai} icon={aiBusy && !ai ? Loader2 : ScanSearch} label="Thấy bạn + laptop" />}
            <span className="ml-auto text-[11px] text-zinc-400">{facing === 'environment' ? 'Cam sau' : 'Cam trước'}</span>
          </div>
        )}
        {phase === 'live' && (
          <div className="flex items-center gap-3">
            <CheckCircle2 className="size-5 shrink-0 text-green-500" />
            <div className="flex-1 text-sm text-zinc-300">
              <p>
                {exam
                  ? 'Đang phát hình giám sát. Giữ nguyên vị trí điện thoại và không thoát trình duyệt.'
                  : ai
                    ? ai.message
                    : 'Đã kết nối. Đặt điện thoại nằm ngang đúng góc; hệ thống tự kiểm tra sau vài giây và báo kết quả tại đây và trên máy tính.'}
              </p>
              {backgrounded && (
                <p className="mt-1 text-xs font-medium text-red-400">
                  Cảnh báo: Bạn vừa rời trang hoặc tắt màn hình điện thoại — sự việc đã được báo về máy tính thi!
                </p>
              )}
              {message && <p className="mt-1 text-xs text-amber-400">{message}</p>}
            </div>
            <div className="flex shrink-0 flex-col gap-1.5">
              <button onClick={() => setDark(true)} className="flex h-9 items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-800 px-3 text-xs font-medium" title="Làm tối màn hình chống chói (camera vẫn chạy)">
                <MonitorOff className="size-4" /> Chống chói
              </button>
              {!exam ? (
                <button onClick={flip} className="flex h-9 items-center gap-1.5 rounded-lg border border-zinc-700 px-3 text-xs" title="Đổi camera trước / sau (chỉ cho phép ở phòng chờ)">
                  <SwitchCamera className="size-4" /> Đổi cam
                </button>
              ) : (
                <span className="flex h-9 items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 text-[11px] text-zinc-500" title="Đã khoá đổi camera trong giờ thi">
                  <Lock className="size-3.5" /> Đã khoá cam
                </span>
              )}
            </div>
          </div>
        )}
        {phase === 'error' && (
          <div className="space-y-3">
            <p className="flex items-start gap-2 text-sm text-red-400">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" /> {message}
            </p>
            <button onClick={() => void start(facing, true)} className="h-11 w-full rounded-xl bg-zinc-700 font-medium">
              Mở lại camera & Kết nối
            </button>
          </div>
        )}
        {phase === 'ended' && (
          <p className="flex items-center gap-2 py-2 text-sm text-zinc-300">
            <PowerOff className="size-4" /> Liên kết đã hết hạn hoặc phiên thi đã kết thúc. Bạn có thể đóng trang này.
          </p>
        )}
      </div>

      {dark && (
        <button type="button" onClick={() => setDark(false)} className="fixed inset-0 z-50 flex flex-col items-center justify-end bg-black pb-12 text-xs text-zinc-700">
          <span>Chế độ tiết kiệm pin & chống chói — Camera vẫn đang phát trực tiếp</span>
          <span className="mt-1 text-[11px] text-zinc-800">Chạm vào bất kỳ đâu để hiện lại màn hình (Không bấm nút nguồn khoá máy)</span>
        </button>
      )}
    </div>
  );
}

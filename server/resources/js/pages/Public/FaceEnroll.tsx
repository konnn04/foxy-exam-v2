import { Head } from '@inertiajs/react';
import type { FaceLandmarker } from '@mediapipe/tasks-vision';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Camera,
  Check,
  CheckCircle2,
  Eye,
  Hand,
  Loader2,
  Move,
  RefreshCw,
  RotateCcw,
  ScanFace,
  Send,
  Sun,
  SunDim,
  TriangleAlert,
  UserX,
  Users,
  X,
  ZoomIn,
  ZoomOut,
  type LucideIcon,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { cropRect, headPose, judge, landmarkBox, LIMITS, PER_STEP, pixelHint, pixelStats, STEPS, TOTAL, type Box, type Hint, type PoseKey, type Signs } from '@/lib/face-capture';

/** The direction of each step as a picture: the arrow sits on the side of the oval the head should turn to (the preview is mirrored). */
const STEP_ICON: Record<PoseKey, LucideIcon> = { front: ScanFace, left: ArrowLeft, right: ArrowRight, up: ArrowUp, down: ArrowDown };
const ARROW_AT: Record<PoseKey, string> = {
  front: 'hidden',
  left: 'left-[3%] top-[45%] -translate-y-1/2 animate-[nudge-x_1s_ease-in-out_infinite_reverse]',
  right: 'right-[3%] top-[45%] -translate-y-1/2 animate-[nudge-x_1s_ease-in-out_infinite]',
  up: 'left-1/2 top-[8%] -translate-x-1/2 animate-[nudge-y_1s_ease-in-out_infinite_reverse]',
  down: 'bottom-[18%] left-1/2 -translate-x-1/2 animate-[nudge-y_1s_ease-in-out_infinite]',
};
const HINT_ICON: Partial<Record<Hint, LucideIcon>> = {
  noFace: UserX,
  manyFaces: Users,
  closer: ZoomIn,
  farther: ZoomOut,
  center: Move,
  eyes: Eye,
  dark: SunDim,
  bright: Sun,
  blurry: Hand,
  holdStill: Hand,
  hold: Check,
  front: ScanFace,
  left: ArrowLeft,
  right: ArrowRight,
  up: ArrowUp,
  down: ArrowDown,
  otherSide: RefreshCw,
  less: Move,
  level: Move,
};
/** Short buzz per photo, a double buzz when a direction is done, a long one at the end (Android; iOS has no vibration API). */
const buzz = (p: number | number[]) => navigator.vibrate?.(p);

type Phase = 'loading' | 'intro' | 'starting' | 'capture' | 'review' | 'sending' | 'done' | 'gone' | 'error';
type Lang = 'vi' | 'en';

interface Shot {
  id: number;
  pose: PoseKey;
  blob: Blob;
  url: string;
  yaw: number;
  pitch: number;
}

interface Info {
  name: string;
  email: string | null;
  expires_at: string;
  policy_version: string;
}

interface Policy {
  version: string;
  sections_vi: { title: string; body: string }[];
  sections_en: { title: string; body: string }[];
}

type Detection = ReturnType<FaceLandmarker['detectForVideo']>;

// self-hosting: VITE_MEDIAPIPE_BASE points at a folder holding wasm/ and face_landmarker.task
const MP_BASE = (import.meta.env.VITE_MEDIAPIPE_BASE as string | undefined)?.replace(/\/$/, '');
const WASM = MP_BASE ? `${MP_BASE}/wasm` : 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.0.1/wasm';
const MODEL = MP_BASE ? `${MP_BASE}/face_landmarker.task` : 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';
const FRAME_MS = 90;
const STABLE_FRAMES = 3;
const SHOT_GAP_MS = 800;
const OUT_MAX = 640;

const TEXT = {
  vi: {
    title: 'Đăng ký khuôn mặt',
    account: 'Tài khoản',
    notYou: 'Không phải bạn? Đóng trang này và báo giảng viên.',
    expires: 'Liên kết hết hạn lúc',
    intro: [
      'Bạn sẽ được hướng dẫn chụp 10 ảnh: nhìn thẳng, quay nhẹ sang trái, sang phải, ngẩng lên, cúi xuống. Ảnh tự chụp khi tư thế đúng.',
      'Ở nơi đủ sáng, không đeo kính râm hay khẩu trang, chỉ một khuôn mặt trong khung. Giữ điện thoại ngang tầm mắt.',
      'Ảnh được khoá sau khi lưu; muốn đổi phải xin giảng viên duyệt.',
    ],
    start: 'Mở camera trước',
    loadingModel: 'Đang tải bộ nhận diện khuôn mặt…',
    camDenied: 'Chưa cho phép dùng camera. Mở cài đặt trang web của trình duyệt, cho phép camera rồi thử lại.',
    camNone: 'Không mở được camera trước của điện thoại.',
    modelFail: 'Trình duyệt này không chạy được bộ nhận diện khuôn mặt. Mở lại liên kết bằng Chrome (Android) hoặc Safari (iPhone) bản mới.',
    network: 'Không kết nối được máy chủ.',
    expired: 'Liên kết đã hết hạn.',
    step: { front: 'Nhìn thẳng', left: 'Quay nhẹ sang trái', right: 'Quay nhẹ sang phải', up: 'Ngẩng nhẹ lên', down: 'Cúi nhẹ xuống' } as Record<PoseKey, string>,
    hint: {
      noFace: 'Đưa khuôn mặt vào khung',
      manyFaces: 'Chỉ một người trong khung',
      closer: 'Lại gần hơn một chút',
      farther: 'Lùi ra xa một chút',
      center: 'Đưa mặt vào giữa khung',
      eyes: 'Mở mắt, nhìn về phía camera',
      dark: 'Quá tối, ra chỗ sáng hơn',
      bright: 'Quá chói, tránh đèn chiếu thẳng',
      blurry: 'Ảnh bị mờ, giữ yên điện thoại',
      holdStill: 'Giữ yên…',
      front: 'Nhìn thẳng vào camera',
      left: 'Quay đầu nhẹ sang trái',
      right: 'Quay đầu nhẹ sang phải',
      up: 'Ngẩng đầu lên một chút',
      down: 'Cúi đầu xuống một chút',
      otherSide: 'Quay về phía ngược lại',
      less: 'Quay ít thôi',
      level: 'Giữ đầu thẳng, chỉ quay theo hướng dẫn',
      hold: 'Giữ nguyên…',
    } as Record<Hint, string>,
    progress: (n: number) => `${n}/${TOTAL} ảnh`,
    reviewTitle: 'Kiểm tra ảnh',
    reviewHelp: 'Chạm vào ảnh chưa đẹp để chụp lại ảnh đó.',
    retakeAll: 'Chụp lại từ đầu',
    send: 'Gửi ảnh',
    consentTitle: 'Đồng ý xử lý dữ liệu sinh trắc học',
    consentCheck: 'Tôi đã đọc và đồng ý cho hệ thống xử lý ảnh khuôn mặt của tôi theo chính sách trên.',
    consentAccept: 'Đồng ý và gửi',
    cancel: 'Huỷ',
    policyFail: 'Không tải được chính sách, thử lại.',
    sending: 'Đang gửi và kiểm tra ảnh…',
    sendFail: 'Mất kết nối khi gửi ảnh, thử lại.',
    rejected: (n: number) => `Cần chụp lại ${n} ảnh.`,
    done: 'Đã lưu khuôn mặt. Bạn có thể quay lại máy tính.',
    retry: 'Thử lại',
  },
  en: {
    title: 'Face registration',
    account: 'Account',
    notYou: 'Not you? Close this page and tell your instructor.',
    expires: 'Link expires at',
    intro: [
      'You will be guided to take 10 photos: straight ahead, slightly left, slightly right, up and down. Photos are taken automatically when your pose is right.',
      'Use good light, no sunglasses or mask, and only your face in the frame. Hold the phone at eye level.',
      'Your face is locked once saved; changing it needs your instructor’s approval.',
    ],
    start: 'Open front camera',
    loadingModel: 'Loading the face detector…',
    camDenied: 'Camera access was not allowed. Allow the camera in your browser’s site settings and try again.',
    camNone: 'Could not open the phone’s front camera.',
    modelFail: 'This browser cannot run the face detector. Open the link again in an up-to-date Chrome (Android) or Safari (iPhone).',
    network: 'Cannot reach the server.',
    expired: 'This link has expired.',
    step: { front: 'Look straight', left: 'Turn slightly left', right: 'Turn slightly right', up: 'Tilt your head up', down: 'Tilt your head down' } as Record<PoseKey, string>,
    hint: {
      noFace: 'Bring your face into the frame',
      manyFaces: 'Only one person in the frame',
      closer: 'Come a little closer',
      farther: 'Move back a little',
      center: 'Center your face in the frame',
      eyes: 'Open your eyes and look toward the camera',
      dark: 'Too dark, find more light',
      bright: 'Too bright, avoid direct light',
      blurry: 'Blurry, hold the phone still',
      holdStill: 'Hold still…',
      front: 'Look straight at the camera',
      left: 'Turn your head slightly left',
      right: 'Turn your head slightly right',
      up: 'Lift your chin a little',
      down: 'Lower your chin a little',
      otherSide: 'Turn the other way',
      less: 'Not so far',
      level: 'Keep your head level, turn only as asked',
      hold: 'Hold it…',
    } as Record<Hint, string>,
    progress: (n: number) => `${n}/${TOTAL} photos`,
    reviewTitle: 'Check your photos',
    reviewHelp: 'Tap a photo you do not like to retake it.',
    retakeAll: 'Start over',
    send: 'Send photos',
    consentTitle: 'Consent to biometric processing',
    consentCheck: 'I have read and agree to the processing of my face images under the policy above.',
    consentAccept: 'Agree and send',
    cancel: 'Cancel',
    policyFail: 'Could not load the policy, try again.',
    sending: 'Sending and checking your photos…',
    sendFail: 'Connection lost while sending, try again.',
    rejected: (n: number) => `${n} photo(s) need to be retaken.`,
    done: 'Face saved. You can go back to your computer.',
    retry: 'Try again',
  },
};

const api = (token: string, path: string) => `/api/v1/public/face-enroll/${token}/${path}`;

/** The step still missing images, in order; null when the set is complete. */
function nextStep(shots: Shot[]): (typeof STEPS)[number] | null {
  return STEPS.find((s) => shots.filter((x) => x.pose === s.key).length < PER_STEP) ?? null;
}

/** Signs the first step of each axis was taken with, so the second step goes the other way. */
function signsOf(shots: Shot[]): Signs {
  const sign = (first: PoseKey, second: PoseKey, axis: 'yaw' | 'pitch') => {
    const a = shots.find((s) => s.pose === first);
    if (a) return Math.sign(a[axis]);
    const b = shots.find((s) => s.pose === second);
    return b ? -Math.sign(b[axis]) : 0;
  };
  return { yaw: sign('left', 'right', 'yaw'), pitch: sign('up', 'down', 'pitch') };
}

async function loadLandmarker(): Promise<FaceLandmarker> {
  const { FaceLandmarker, FilesetResolver } = await import('@mediapipe/tasks-vision');
  const fileset = await FilesetResolver.forVisionTasks(WASM);
  const make = (delegate: 'GPU' | 'CPU') =>
    FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: MODEL, delegate },
      runningMode: 'VIDEO',
      numFaces: 2,
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: true,
    });
  try {
    return await make('GPU');
  } catch {
    return make('CPU');
  }
}

/**
 * Opened from the QR code in the exam lobby (no login: the single-use token is the credential). Guides the student
 * through a multi-angle capture, crops each image around the face on the phone, asks for the biometric consent and
 * sends the whole set at once.
 */
export default function FaceEnroll({ token }: { token: string }) {
  const [lang, setLang] = useState<Lang>('vi');
  const t = TEXT[lang];
  const [phase, setPhase] = useState<Phase>('loading');
  const [info, setInfo] = useState<Info | null>(null);
  const [message, setMessage] = useState('');
  const [hint, setHint] = useState<Hint | null>(null);
  const [shots, setShots] = useState<Shot[]>([]);
  const [flash, setFlash] = useState(false);
  const [consentOpen, setConsentOpen] = useState(false);
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [agree, setAgree] = useState(false);

  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const landmarker = useRef<FaceLandmarker | null>(null);
  const shotsRef = useRef<Shot[]>([]);
  const loop = useRef<number | null>(null);
  const shotId = useRef(0);

  useEffect(() => {
    setLang(navigator.language?.toLowerCase().startsWith('vi') ? 'vi' : 'en');
  }, []);

  const headers = useMemo(() => ({ Accept: 'application/json', 'Accept-Language': lang }), [lang]);

  const stopLoop = useCallback(() => {
    if (loop.current !== null) cancelAnimationFrame(loop.current);
    loop.current = null;
  }, []);

  const stopCamera = useCallback(() => {
    stopLoop();
    stream.current?.getTracks().forEach((tr) => tr.stop());
    stream.current = null;
  }, [stopLoop]);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(api(token, 'info'), { method: 'POST', headers: { Accept: 'application/json', 'Accept-Language': navigator.language || 'vi' } });
        const json = await res.json().catch(() => ({}));
        if (res.status === 410 || res.status === 423) {
          setMessage(json.message ?? '');
          return setPhase('gone');
        }
        if (!res.ok) throw new Error(String(res.status));
        setInfo(json);
        setPhase('intro');
      } catch {
        setPhase('error');
      }
    })();
    return () => {
      stopCamera();
      landmarker.current?.close();
      landmarker.current = null;
      shotsRef.current.forEach((s) => URL.revokeObjectURL(s.url));
    };
  }, [token, stopCamera]);

  const setAll = (next: Shot[]) => {
    shotsRef.current = next;
    setShots(next);
  };

  /** Crops the face (with a margin) out of the current frame, after a brightness / sharpness check on that region. */
  const capture = useCallback(async (v: HTMLVideoElement, box: Box, pose: PoseKey, yaw: number, pitch: number): Promise<Hint | null> => {
    const r = cropRect(box, v.videoWidth, v.videoHeight);
    const probe = document.createElement('canvas');
    probe.width = 96;
    probe.height = Math.max(1, Math.round((96 * r.sh) / r.sw));
    const pctx = probe.getContext('2d', { willReadFrequently: true });
    if (!pctx) return 'blurry';
    pctx.drawImage(v, r.sx, r.sy, r.sw, r.sh, 0, 0, probe.width, probe.height);
    const bad = pixelHint(pixelStats(pctx.getImageData(0, 0, probe.width, probe.height).data, probe.width, probe.height));
    if (bad) return bad;
    const scale = Math.min(1, OUT_MAX / Math.max(r.sw, r.sh));
    const out = document.createElement('canvas');
    out.width = Math.round(r.sw * scale);
    out.height = Math.round(r.sh * scale);
    out.getContext('2d')?.drawImage(v, r.sx, r.sy, r.sw, r.sh, 0, 0, out.width, out.height);
    const blob = await new Promise<Blob | null>((res) => out.toBlob(res, 'image/jpeg', 0.9));
    if (!blob) return 'blurry';
    const next = [...shotsRef.current, { id: ++shotId.current, pose, blob, url: URL.createObjectURL(blob), yaw, pitch }];
    setAll(next);
    setFlash(true);
    window.setTimeout(() => setFlash(false), 180);
    if (next.length >= TOTAL) buzz([90, 60, 90, 60, 200]);
    else if (next.filter((x) => x.pose === pose).length >= PER_STEP) buzz([50, 70, 50]);
    else buzz(35);
    return null;
  }, []);

  const runLoop = useCallback(() => {
    stopLoop();
    let lastRun = 0;
    let lastShot = 0;
    let stable = 0;
    let prevCenter: [number, number] | null = null;
    let busy = false;
    let shown: Hint | null = null;
    const show = (h: Hint | null) => {
      if (h !== shown) {
        shown = h;
        setHint(h);
      }
    };
    const tick = () => {
      loop.current = requestAnimationFrame(tick);
      const v = video.current;
      const lm = landmarker.current;
      const now = performance.now();
      if (!v || !lm || busy || v.readyState < 2 || !v.videoWidth || now - lastRun < FRAME_MS) return;
      lastRun = now;
      const step = nextStep(shotsRef.current);
      if (!step) {
        stopLoop();
        setPhase('review');
        return;
      }
      let res: Detection;
      try {
        res = lm.detectForVideo(v, now);
      } catch {
        return;
      }
      const faces = res.faceLandmarks.length;
      const box = landmarkBox(res.faceLandmarks[0] ?? []);
      const m = res.facialTransformationMatrixes?.[0]?.data;
      const pose = m ? headPose(m) : { yaw: 0, pitch: 0 };
      const shapes: Record<string, number> = {};
      for (const c of res.faceBlendshapes?.[0]?.categories ?? []) shapes[c.categoryName] = c.score;
      const eyesOpen = (shapes.eyeBlinkLeft ?? 0) < LIMITS.blink && (shapes.eyeBlinkRight ?? 0) < LIMITS.blink;
      const verdict = judge({ faces, yaw: pose.yaw, pitch: pose.pitch, box, eyesOpen }, step, signsOf(shotsRef.current));

      const center: [number, number] = [(box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2];
      const moved = prevCenter ? Math.hypot(center[0] - prevCenter[0], center[1] - prevCenter[1]) : 0;
      prevCenter = faces === 1 ? center : null;
      if (verdict) {
        stable = 0;
        return show(verdict);
      }
      if (moved > LIMITS.moveMax) {
        stable = 0;
        return show('holdStill');
      }
      stable++;
      show('hold');
      if (stable < STABLE_FRAMES || now - lastShot < SHOT_GAP_MS) return;
      busy = true;
      void capture(v, box, step.key, pose.yaw, pose.pitch).then((bad) => {
        busy = false;
        stable = 0;
        if (bad) return show(bad);
        lastShot = performance.now();
        show(null);
      });
    };
    loop.current = requestAnimationFrame(tick);
  }, [capture, stopLoop]);

  const start = useCallback(async () => {
    setPhase('starting');
    try {
      stream.current ??= await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false });
    } catch (e) {
      setMessage(e instanceof DOMException && e.name === 'NotAllowedError' ? t.camDenied : t.camNone);
      return setPhase('intro');
    }
    try {
      landmarker.current ??= await loadLandmarker();
    } catch {
      stopCamera();
      setMessage(t.modelFail);
      return setPhase('intro');
    }
    const v = video.current;
    if (v) {
      v.srcObject = stream.current;
      v.muted = true;
      v.playsInline = true;
      await v.play().catch(() => {});
    }
    setPhase('capture');
    runLoop();
  }, [runLoop, stopCamera, t]);

  const retake = useCallback(
    (ids: number[] | 'all', note = '') => {
      const drop = ids === 'all' ? shotsRef.current : shotsRef.current.filter((s) => ids.includes(s.id));
      drop.forEach((s) => URL.revokeObjectURL(s.url));
      setAll(shotsRef.current.filter((s) => !drop.includes(s)));
      setHint(null);
      setMessage(note);
      void start();
    },
    [start],
  );

  const openConsent = useCallback(async () => {
    setAgree(false);
    setConsentOpen(true);
    if (policy) return;
    try {
      const res = await fetch('/api/v1/public/biometric-policy', { headers });
      setPolicy((await res.json()).data);
    } catch {
      setMessage(t.policyFail);
      setConsentOpen(false);
    }
  }, [policy, headers, t]);

  const send = useCallback(async () => {
    if (!policy) return;
    setConsentOpen(false);
    setPhase('sending');
    setMessage('');
    const list = shotsRef.current;
    const body = new FormData();
    list.forEach((s, i) => body.append('frames[]', s.blob, `face-${i + 1}.jpg`));
    body.append('meta', JSON.stringify(list.map((s) => ({ pose: s.pose, yaw: Math.round(s.yaw * 10) / 10, pitch: Math.round(s.pitch * 10) / 10 }))));
    body.append('agree', '1');
    body.append('consent_version', policy.version);
    try {
      const res = await fetch(api(token, 'submit'), { method: 'POST', body, headers });
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        stopCamera();
        setMessage(json.message ?? t.done);
        return setPhase('done');
      }
      if (res.status === 410 || res.status === 423) {
        stopCamera();
        setMessage(json.message ?? t.expired);
        return setPhase('gone');
      }
      if (res.status === 409) setPolicy(null);
      const rejected: number[] = Array.isArray(json.rejected) ? json.rejected : [];
      if (rejected.length > 0) {
        const ids = rejected.map((n) => list[n - 1]?.id).filter((x): x is number => typeof x === 'number');
        return retake(ids, `${json.message ?? ''} ${t.rejected(ids.length)}`.trim());
      }
      setMessage(json.message ?? t.sendFail);
      setPhase('review');
    } catch {
      setMessage(t.sendFail);
      setPhase('review');
    }
  }, [policy, token, headers, stopCamera, retake, t]);

  const step = nextStep(shots);
  const sections = policy ? (lang === 'en' ? policy.sections_en : policy.sections_vi) : [];
  const showVideo = phase === 'capture' || phase === 'starting';
  const ring = hint === 'hold' ? 'border-emerald-400' : hint === 'holdStill' ? 'border-amber-300' : 'border-white/70';

  return (
    <div className="flex min-h-[100dvh] flex-col bg-zinc-950 text-zinc-100">
      <Head title={t.title} />
      <header className="flex items-center justify-between gap-2 border-b border-zinc-800 px-4 py-3">
        <div className="min-w-0">
          <h1 className="truncate text-base font-semibold">{t.title}</h1>
          {info && (
            <p className="truncate text-xs text-zinc-400">
              {t.account}: <span className="text-zinc-200">{info.name}</span>
              {info.email ? ` · ${info.email}` : ''}
            </p>
          )}
        </div>
        <button onClick={() => setLang(lang === 'vi' ? 'en' : 'vi')} className="shrink-0 rounded-md border border-zinc-700 px-2 py-1 text-xs font-medium">
          {lang === 'vi' ? 'EN' : 'VI'}
        </button>
      </header>

      <div className={`relative flex-1 overflow-hidden bg-black ${showVideo ? '' : 'hidden'}`}>
        <video ref={video} playsInline muted autoPlay className="absolute inset-0 size-full -scale-x-100 object-cover" />
        <div className={`pointer-events-none absolute left-1/2 top-[45%] aspect-[3/4] w-[68%] max-w-[340px] -translate-x-1/2 -translate-y-1/2 rounded-[50%] border-4 border-dashed transition-colors ${ring}`} />
        {flash && <div className="pointer-events-none absolute inset-0 bg-white/60" />}
        {phase === 'starting' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/70 text-sm">
            <Loader2 className="size-8 animate-spin" /> {t.loadingModel}
          </div>
        )}
        {phase === 'capture' && step && (() => {
          const StepIcon = STEP_ICON[step.key];
          const HintIcon = hint ? HINT_ICON[hint] : undefined;
          return (
            <>
              <div className={`pointer-events-none absolute grid size-16 place-items-center rounded-full bg-black/55 text-white ${ARROW_AT[step.key]}`}>
                <StepIcon className="size-9" strokeWidth={2.5} />
              </div>
              <div className="absolute inset-x-0 top-0 flex flex-col items-center gap-2 bg-gradient-to-b from-black/80 to-transparent p-4 pb-10">
                <span className="flex items-center gap-2 rounded-full bg-white/15 px-3 py-1.5 text-base font-semibold backdrop-blur">
                  <StepIcon className="size-5" /> {t.step[step.key]}
                </span>
                {hint && (
                  <span className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${hint === 'hold' ? 'bg-emerald-500/85' : hint === 'holdStill' ? 'bg-amber-500/85 text-black' : 'bg-black/60'}`}>
                    {HintIcon && <HintIcon className="size-3.5" />}
                    {t.hint[hint]}
                  </span>
                )}
              </div>
            </>
          );
        })()}
        {phase === 'capture' && (
          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 to-transparent p-4 pt-10">
            {message && <p className="mb-2 text-center text-sm text-amber-300">{message}</p>}
            <div className="mb-2 flex justify-center gap-1.5">
              {STEPS.map((s) => {
                const n = shots.filter((x) => x.pose === s.key).length;
                return (
                  <div key={s.key} className="flex gap-0.5">
                    {Array.from({ length: PER_STEP }, (_, i) => (
                      <span key={i} className={`h-1.5 w-4 rounded-full ${i < n ? 'bg-emerald-400' : s.key === step?.key ? 'bg-white/60' : 'bg-white/20'}`} />
                    ))}
                  </div>
                );
              })}
            </div>
            <p className="text-center text-xs text-zinc-300">{t.progress(shots.length)}</p>
            {shots.length > 0 && (
              <button onClick={() => retake('all')} className="mx-auto mt-2 flex items-center gap-1.5 text-xs text-zinc-300 underline">
                <RotateCcw className="size-3.5" /> {t.retakeAll}
              </button>
            )}
          </div>
        )}
      </div>

      {!showVideo && (
        <main className="flex-1 space-y-4 p-4">
          {phase === 'loading' && <Loader2 className="mx-auto mt-16 size-8 animate-spin" />}

          {phase === 'intro' && info && (
            <>
              <ul className="space-y-2 text-sm text-zinc-300">
                {t.intro.map((line) => (
                  <li key={line}>• {line}</li>
                ))}
              </ul>
              <p className="text-xs text-zinc-500">{t.notYou}</p>
              <p className="text-xs text-zinc-500">
                {t.expires} {new Date(info.expires_at).toLocaleTimeString(lang === 'vi' ? 'vi-VN' : 'en-GB', { hour: '2-digit', minute: '2-digit' })}
              </p>
              {message && <p className="text-sm text-amber-300">{message}</p>}
              <button onClick={() => void start()} className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-orange-600 font-semibold text-white">
                <Camera className="size-5" /> {t.start}
              </button>
            </>
          )}

          {phase === 'review' && (
            <>
              <div>
                <h2 className="font-semibold">{t.reviewTitle}</h2>
                <p className="text-xs text-zinc-400">{t.reviewHelp}</p>
              </div>
              <div className="grid grid-cols-4 gap-2">
                {shots.map((s) => (
                  <button key={s.id} onClick={() => retake([s.id])} className="relative overflow-hidden rounded-lg bg-zinc-800" aria-label={t.step[s.pose]}>
                    <img src={s.url} alt={t.step[s.pose]} className="aspect-[3/4] w-full -scale-x-100 object-cover" />
                    <span className="absolute inset-x-0 bottom-0 truncate bg-black/60 px-1 text-[10px]">{t.step[s.pose]}</span>
                  </button>
                ))}
              </div>
              {message && <p className="text-sm text-amber-300">{message}</p>}
              <div className="flex gap-2">
                <button onClick={() => retake('all')} className="flex h-12 flex-1 items-center justify-center gap-2 rounded-xl border border-zinc-700 text-sm">
                  <RotateCcw className="size-4" /> {t.retakeAll}
                </button>
                <button onClick={() => void openConsent()} className="flex h-12 flex-[2] items-center justify-center gap-2 rounded-xl bg-orange-600 font-semibold text-white">
                  <Send className="size-4" /> {t.send}
                </button>
              </div>
            </>
          )}

          {phase === 'sending' && (
            <div className="mt-16 flex flex-col items-center gap-3 text-sm text-zinc-300">
              <Loader2 className="size-8 animate-spin" /> {t.sending}
            </div>
          )}

          {phase === 'done' && (
            <div className="mt-16 flex flex-col items-center gap-3 text-center text-emerald-400">
              <CheckCircle2 className="size-10" /> {message || t.done}
            </div>
          )}

          {(phase === 'gone' || phase === 'error') && (
            <div className="mt-8 flex items-start gap-2 text-red-300">
              <TriangleAlert className="mt-0.5 size-5 shrink-0" /> {phase === 'error' ? t.network : message || t.expired}
            </div>
          )}
          {phase === 'error' && (
            <button onClick={() => location.reload()} className="flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-zinc-700">
              <RefreshCw className="size-4" /> {t.retry}
            </button>
          )}
        </main>
      )}

      {consentOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 sm:items-center" role="dialog" aria-modal="true">
          <div className="flex max-h-[90dvh] w-full max-w-lg flex-col rounded-t-2xl bg-zinc-900 sm:rounded-2xl">
            <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3">
              <h2 className="font-semibold">{t.consentTitle}</h2>
              <button onClick={() => setConsentOpen(false)} aria-label={t.cancel}>
                <X className="size-5" />
              </button>
            </div>
            <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3 text-sm">
              {!policy && <Loader2 className="mx-auto size-6 animate-spin" />}
              {sections.map((s) => (
                <section key={s.title}>
                  <h3 className="font-medium text-zinc-100">{s.title}</h3>
                  <p className="text-zinc-400">{s.body}</p>
                </section>
              ))}
            </div>
            <div className="space-y-3 border-t border-zinc-800 p-4">
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-0.5 size-5 shrink-0 accent-orange-600" />
                {t.consentCheck}
              </label>
              <button
                disabled={!agree || !policy}
                onClick={() => void send()}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-orange-600 font-semibold text-white disabled:opacity-40"
              >
                <Send className="size-4" /> {t.consentAccept}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

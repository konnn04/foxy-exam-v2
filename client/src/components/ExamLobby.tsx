import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Camera, Check, Cpu, HardDrive, Loader2, Mic, Monitor, MonitorUp, QrCode, RefreshCw, ScanFace, ShieldAlert, Smartphone, Wifi, X } from "lucide-react";
import { Badge, Button, cx } from "./ui";
import { DevPanel } from "./DevPanel";
import { usePhoneCamera } from "../lib/phoneCamera";
import { ApiError, getExam, getFaceChange, getFacePhoneLink, getFaceStatus, getHealth, requestFaceChange, startExam, submitPrecheck, verifyIdentity, type ExamDetail } from "../lib/api";
import { LivenessHint, type LivenessCue } from "./LivenessHint";
import { envCheck, isElevated, isVirtualCamera, virtualCameraNames, type EnvCheck } from "../lib/environment";
import QRCode from "qrcode";
import { activeBypasses, bypass, IS_DEV } from "../lib/dev";
import { clearPendingExam, getLobbyMedia, releaseLobbyMedia, setLobbyMedia, type PendingExam } from "../lib/lobbyMedia";
import { explain, failureText, hasWebRTC, listCameras, micMeter, openCamera, openMic, openScreen, setMediaProfile, setPreferredCamera, getPreferredCamera, stopStream, type CameraInfo } from "../lib/media";
import { FaceMonitor } from "../lib/vision";
import { clearOverlay, drawFaceOverlay } from "../lib/faceOverlay";
import { frontalHint, isFrontal, LivenessChallenge, livenessText, type FrameReading } from "../lib/vision-core";
import { bannedAppsFor, captureDevices, getProcesses, killProcess, matchesBanned, getSnapshot, screenCount, type SystemSnapshot } from "../lib/monitor";
import { getAuth } from "../lib/authStore";
import { formatDateTime } from "../lib/datetime";
import { saveSession, setSessionKey } from "../lib/session";
import { dialog, errorText, toast } from "../lib/dialog";
import { diag } from "../lib/diag";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { translate as t, useI18n } from "../lib/i18n";
import { FLASH_CSS, runFlashCheck, type FlashColour } from "../lib/flashCheck";

type Level = "idle" | "checking" | "ok" | "warn" | "fail";

interface Check {
  id: "network" | "exam" | "display" | "env" | "apps" | "camera" | "face" | "liveness" | "identity" | "enroll" | "phone" | "mic" | "screen";
  label: string;
  level: Level;
  detail: string;
  /** A failing required check blocks the start button. */
  required: boolean;
}

const ORDER: Check["id"][] = ["network", "exam", "display", "env", "apps", "camera", "face", "liveness", "identity", "enroll", "phone", "mic", "screen"];


/**
 * Pre-exam setup ("phòng chờ"): verifies the machine BEFORE an attempt exists, so the exam clock only starts
 * when the student presses "Bắt đầu". Camera / screen captured here are kept for the exam screen (same window)
 * and published to the proctors. In dev builds every step can be bypassed with the DEV panel.
 */
export default function ExamLobby({
  pending,
  onStarted,
  onCancel,
}: {
  pending: PendingExam;
  onStarted: () => void;
  onCancel: () => void;
}) {
  useI18n(); // re-render when the language changes (texts below use the global translate)
  const [detail, setDetail] = useState<ExamDetail | null>(null);
  const [checks, setChecks] = useState<Record<Check["id"], Check>>(() => initial());
  const [level, setLevel] = useState(0);
  const [starting, setStarting] = useState(false);
  const snapRef = useRef<SystemSnapshot | null>(null);
  const envRef = useRef<EnvCheck | null>(null);
  const [, setError] = useState<string | null>(null);
  const [screenBusy, setScreenBusy] = useState(false);
  const bannedRef = useRef<string[]>([]);
  const [badApps, setBadApps] = useState<string[]>([]);
  const [killing, setKilling] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const stopMeter = useRef<(() => void) | null>(null);
  const micStream = useRef<MediaStream | null>(null);
  const startedRef = useRef(false);
  const [cameras, setCameras] = useState<CameraInfo[]>([]);
  const [cameraId, setCameraId] = useState<string>(() => getPreferredCamera() ?? "");
  const face = useRef<FaceMonitor | null>(null);
  const liveFeed = useRef<((r: FrameReading) => void) | null>(null);
  const [active, setActive] = useState<StepId>("system");
  /** the exam checks identity and no face was on file when the lobby opened: enrolment is the first step */
  const [needEnroll, setNeedEnroll] = useState(false);
  const [flash, setFlash] = useState<FlashColour | null>(null);
  const flashResult = useRef<"ok" | "weak" | "none">("none");
  const [cue, setCue] = useState<LivenessCue | null>(null);
  const livenessRun = useRef(0);

  const set = useCallback((id: Check["id"], patch: Partial<Check>) => setChecks((c) => ({ ...c, [id]: { ...c[id], ...patch } })), []);

  const cfg = detail?.monitoring_config ?? null;
  const needCamera = Boolean(cfg?.ai_face_check) && !bypass("camera");
  const needMic = Boolean(cfg?.require_mic);
  const needScreen = Boolean(cfg?.require_screen) && !bypass("screen");
  // what the exam asks for decides what the student sees: nothing optional is offered
  const wantCamera = Boolean(cfg?.ai_face_check);
  const wantMic = Boolean(cfg?.require_mic);
  const wantScreen = Boolean(cfg?.require_screen);
  const wantIdentity = Boolean(cfg?.ai_identity);
  const wantPhone = (cfg?.extra_camera ?? "off") !== "off";
  const needPhone = cfg?.extra_camera === "required";
  const blockVirtualCamera = (cfg?.block_virtual_camera ?? true) && !bypass("camera");
  const phone = usePhoneCamera(pending.id);

  const attachPreview = useCallback((s: MediaStream | null) => {
    if (video.current) video.current.srcObject = s;
  }, []);

  const stopFace = useCallback(() => {
    face.current?.stop();
    face.current = null;
    clearOverlay(overlay.current);
  }, []);

  /** Watches the preview with MediaPipe: the exam can start only while exactly one face is in front of the camera. */
  const watchFace = useCallback(
    async (stream: MediaStream, required: boolean) => {
      stopFace();
      set("face", { level: "checking", detail: t("lobby.face.checking"), required });
      let seen = 0;
      let missed = 0;
      let ok = false;
      let gotSample = false;
      let gaveUp = false;
      // the analysis cannot run on this machine: do not lock the candidate out, the proctor still sees the camera
      const giveUp = (why: string) => {
        if (gaveUp) return;
        gaveUp = true;
        diag(`lobby: face analysis skipped (${why})`);
        face.current?.stop();
        face.current = null;
        clearOverlay(overlay.current);
        liveFeed.current = null;
        set("face", { level: "warn", detail: t("lobby.face.skip"), required: false });
        set("liveness", { level: "fail", detail: t("lobby.liveness.unavailable") });
      };
      const m = new FaceMonitor(
        (s) => {
          gotSample = true;
          liveFeed.current?.(s);
          drawFaceOverlay(overlay.current, video.current, s.landmarks, s.faces > 1 ? "bad" : isFrontal(s) ? "ok" : "warn");
          if (isFrontal(s)) {
            seen += 1;
            missed = 0;
          } else {
            missed += 1;
            seen = 0;
          }
          if (!ok && seen >= 3) {
            ok = true;
            set("face", { level: "ok", detail: t("lobby.face.ok"), required });
          } else if ((ok && missed >= 6) || (!ok && missed >= 3)) {
            ok = false;
            set("face", { level: "fail", detail: frontalHint(s), required });
          }
        },
        () => {},
      );
      try {
        m.onFailure = (err) => giveUp(`detection kept failing: ${err instanceof Error ? err.message : String(err)}`);
        await m.start(stream);
        face.current = m;
        // no reading at all after a while: it is stuck, not slow
        window.setTimeout(() => {
          if (!gotSample && face.current === m) giveUp("no reading after 12s");
        }, 12_000);
      } catch (e) {
        // the analysis itself cannot run on this machine: do not lock the candidate out, the proctor still sees the camera
        m.stop();
        console.error("[lobby] MediaPipe failed to start:", e);
        diag(`lobby: face analysis could not start (${e instanceof Error ? e.message : String(e)})`);
        set("face", { level: "warn", detail: t("lobby.face.skip"), required: false });
        set("liveness", { level: "fail", detail: t("lobby.liveness.unavailable") });
      }
    },
    [set, stopFace],
  );

  /** The face in front of the camera against the enrolled one; the server keeps the result for the precheck. */
  const checkIdentity = useCallback(async () => {
    const v = video.current;
    set("identity", { level: "checking", detail: t("lobby.identity.checking"), required: true });
    if (!v || v.videoWidth === 0) return set("identity", { level: "fail", detail: t("lobby.identity.noImage"), required: true });
    const c = document.createElement("canvas");
    const k = Math.min(1, 960 / v.videoWidth);
    c.width = Math.round(v.videoWidth * k);
    c.height = Math.round(v.videoHeight * k);
    c.getContext("2d")?.drawImage(v, 0, 0, c.width, c.height);
    const blob: Blob | null = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.85));
    if (!blob) return set("identity", { level: "fail", detail: t("lobby.identity.noImage"), required: true });
    try {
      const r = await verifyIdentity(pending.id, blob);
      diag(`lobby: identity ${r.match ? "match" : r.problem ?? "?"} similarity=${r.similarity ?? "-"}`);
      set("identity", r.skipped ? { level: "warn", detail: t("lobby.identity.skipped"), required: true } : { level: r.match ? "ok" : "fail", detail: r.message, required: true });
    } catch (e) {
      set("identity", { level: "fail", detail: errorText(e, t("lobby.identity.failed")), required: true });
    }
  }, [pending.id, set]);

  /**
   * Liveness: the screen flashes four colours that must tint the face (a recorded video or a virtual camera does not
   * follow the screen), then blink twice and turn the head (random order, 10 s per step). Required when the exam checks identity.
   */
  const startLiveness = useCallback(async () => {
    const run = ++livenessRun.current;
    const required = Boolean(cfg?.ai_identity);
    const show = (detail: string, level: Level = "checking") => set("liveness", { level, detail, required });
    liveFeed.current = null;
    show(t("lobby.liveness.flash"));
    const v = video.current;
    let flashOk = false;
    for (let i = 0; i < 2 && !flashOk && v; i++) {
      const r = await runFlashCheck(v, setFlash);
      if (run !== livenessRun.current) return;
      flashOk = r.passed;
      diag(`lobby: flash liveness try ${i + 1}: ${r.hits}/4 ${JSON.stringify(r.shifts)}`);
    }
    // a dim screen or a strong lamp can hide the tint: the blink / head-turn check still decides
    flashResult.current = flashOk ? "ok" : "weak";
    const challenge = new LivenessChallenge();
    let lastText = "";
    let lastCue = "";
    show(t("lobby.liveness.step", { n: 1, text: livenessText(challenge.steps[0]) }));
    liveFeed.current = (r) => {
      const st = challenge.update(r, performance.now() / 1000);
      if (st.done) {
        liveFeed.current = null;
        setCue(null);
        show(t("lobby.liveness.done"), "ok");
        if (cfg?.ai_identity) void checkIdentity();
      } else if (st.failed) {
        liveFeed.current = null;
        setCue(null);
        show(t("lobby.liveness.failed"), "fail");
      } else if (st.step) {
        const n = challenge.steps.indexOf(st.step) + 1;
        const key = `${st.step}|${n}|${st.blinks}|${st.turned}`;
        if (key !== lastCue) {
          lastCue = key;
          setCue({ step: st.step, n, blinks: st.blinks, turned: st.turned });
        }
        const text = t("lobby.liveness.step", { n: challenge.steps.indexOf(st.step) + 1, text: livenessText(st.step) });
        if (text !== lastText) {
          lastText = text;
          show(text);
        }
      }
    };
  }, [cfg?.ai_identity, set, checkIdentity]);

  const runCamera = useCallback(
    async (required: boolean, deviceId?: string) => {
      if (bypass("camera")) {
        set("face", { level: "warn", detail: t("lobby.cam.devBypassFace"), required: false });
        return set("camera", { level: "warn", detail: t("lobby.cam.devBypass"), required: false });
      }
      stopFace();
      set("camera", { level: "checking", detail: t("lobby.cam.opening"), required });
      set("face", { level: "idle", detail: t("lobby.face.waitCamera"), required });
      liveFeed.current = null;
      set("liveness", { level: "idle", detail: t("lobby.liveness.idle"), required: Boolean(cfg?.ai_identity) && required });
      set("identity", { level: "idle", detail: t("lobby.identity.idle"), required: Boolean(cfg?.ai_identity) });
      setCue(null);
      const blockVirtual = (cfg?.block_virtual_camera ?? true) && !bypass("camera");
      try {
        stopStream(getLobbyMedia().camera);
        let s = await openCamera(deviceId ?? (await defaultCamera(cameraId, blockVirtual)));
        if (!deviceId && blockVirtual && isVirtualCamera(s.getVideoTracks()[0]?.label)) {
          // labels are readable now: switch to a real camera if there is one
          const real = (await listCameras()).find((c) => !isVirtualCamera(c.label));
          if (real) {
            stopStream(s);
            s = await openCamera(real.id);
          }
        }
        setLobbyMedia({ camera: s });
        attachPreview(s);
        const track = s.getVideoTracks()[0];
        const used = track?.getSettings().deviceId;
        if (used) {
          setCameraId(used);
          setPreferredCamera(used);
        }
        // labels are readable only after permission: refresh the list now
        void listCameras().then(setCameras).catch(() => {});
        if (!hasWebRTC()) {
          // the picture works here, but it can never reach the proctors: do not let the exam start unmonitored
          diag("lobby: this webview has no WebRTC, the camera cannot be streamed to proctors");
          set("camera", { level: required ? "fail" : "warn", detail: t("lobby.cam.noWebrtc"), required });
        } else if (blockVirtual && isVirtualCamera(track?.label)) {
          set("camera", { level: "fail", detail: t("lobby.cam.virtual", { name: track?.label ?? "" }), required: true });
        } else {
          set("camera", { level: "ok", detail: track?.label || t("lobby.cam.working"), required });
        }
        void watchFace(s, required);
      } catch (e) {
        set("camera", { level: required ? "fail" : "warn", detail: failureText(explain(e)), required });
        set("face", { level: "idle", detail: t("lobby.face.waitCamera"), required });
        liveFeed.current = null;
        set("liveness", { level: "idle", detail: t("lobby.liveness.idle"), required: Boolean(cfg?.ai_identity) && required });
      }
    },
    [attachPreview, cameraId, cfg?.ai_identity, cfg?.block_virtual_camera, set, stopFace, watchFace],
  );

  // liveness runs by itself on its step once one face is in view; a camera switch resets it to idle and it runs again
  useEffect(() => {
    if (active === "identity" && wantCamera && checks.camera.level === "ok" && checks.face.level === "ok" && checks.liveness.level === "idle") void startLiveness();
  }, [active, wantCamera, checks.camera.level, checks.face.level, checks.liveness.level, startLiveness]);

  const runMic = useCallback(
    async (required: boolean) => {
      set("mic", { level: "checking", detail: t("lobby.mic.opening"), required });
      try {
        stopMeter.current?.();
        stopStream(micStream.current);
        const s = await openMic();
        micStream.current = s;
        stopMeter.current = micMeter(s, setLevel);
        set("mic", { level: "ok", detail: s.getAudioTracks()[0]?.label || t("lobby.mic.working"), required });
      } catch (e) {
        set("mic", { level: required ? "fail" : "warn", detail: failureText(explain(e)), required });
      }
    },
    [set],
  );

  const checkApps = useCallback(async () => {
    try {
      const bad = [...new Set((await getProcesses()).map((p) => p.name).filter((name) => matchesBanned(name, bannedRef.current)))];
      setBadApps(bad);
      set("apps", bad.length === 0 ? { level: "ok", detail: t("lobby.apps.none") } : bypass("devices") ? { level: "warn", detail: t("lobby.apps.devBypass", { names: bad.join(", ") }) } : { level: "fail", detail: t("lobby.apps.close", { names: bad.join(", ") }) });
      return bad;
    } catch {
      setBadApps([]);
      set("apps", { level: "warn", detail: t("lobby.apps.noList"), required: false });
      return null;
    }
  }, [set]);

  // every PID of each named banned app; success is judged by the re-check (children die with their parent)
  const killApps = useCallback(
    async (names: string[]) => {
      if (names.length === 0) return;
      const confirmed = await dialog.confirm({
        title: t("lobby.apps.confirmTitle"),
        text: t("lobby.apps.confirmText", { names: names.join(", ") }),
        confirmLabel: t("lobby.apps.confirmButton"),
        tone: "warning",
      });
      if (!confirmed) return;
      setKilling(true);
      const denied = new Set<string>();
      let left: string[] | null = names;
      try {
        const want = new Set(names.map((n) => n.toLowerCase()));
        const targets = (await getProcesses()).filter((p) => want.has(p.name.toLowerCase()) && matchesBanned(p.name, bannedRef.current));
        for (const p of targets) {
          await killProcess(p.pid).catch((e) => {
            if (errorText(e).startsWith("access_denied")) denied.add(p.name.toLowerCase());
          });
        }
        await new Promise((r) => window.setTimeout(r, 700));
        const still = await checkApps();
        left = still && names.filter((n) => still.some((s) => s.toLowerCase() === n.toLowerCase()));
      } catch (e) {
        diag(`lobby kill apps: ${errorText(e)}`);
      } finally {
        setKilling(false);
      }
      if (left === null || left.length > 0) {
        const rest = (left ?? names).join(", ");
        const noRight = (left ?? names).some((n) => denied.has(n.toLowerCase()));
        await dialog.alert(
          noRight
            ? { title: t("lobby.apps.deniedTitle"), text: t("lobby.apps.deniedText", { names: rest }), tone: "danger" }
            : { title: t("lobby.apps.failedTitle"), text: t("lobby.apps.failedText", { names: rest }), tone: "warning" },
        );
      } else {
        toast.success(t("lobby.apps.killed", { names: names.join(", ") }));
      }
    },
    [checkApps],
  );

  const shareScreen = useCallback(async () => {
    setScreenBusy(true);
    try {
      stopStream(getLobbyMedia().screen);
      const s = await openScreen();
      setLobbyMedia({ screen: s });
      set("screen", { level: "ok", detail: s.getAudioTracks().length > 0 ? t("lobby.screen.sharedAudio") : t("lobby.screen.shared"), required: needScreen });
      s.getVideoTracks()[0]?.addEventListener("ended", () => set("screen", { level: needScreen ? "fail" : "warn", detail: t("lobby.screen.stopped"), required: needScreen }));
    } catch (e) {
      set("screen", { level: needScreen ? "fail" : "warn", detail: `${failureText(explain(e))}${needScreen ? "" : t("lobby.optionalSuffix")}`, required: needScreen });
    } finally {
      setScreenBusy(false);
    }
  }, [set, needScreen]);

  const runAll = useCallback(async () => {
    setError(null);
    setChecks(initial());
    setBadApps([]);
    let d: ExamDetail | null = null;

    // 1. network + clock
    set("network", { level: "checking", detail: t("lobby.net.connecting") });
    try {
      const t0 = Date.now();
      const h = await getHealth();
      const ms = Date.now() - t0;
      const skew = h.timestamp ? Math.abs(Date.now() - new Date(h.timestamp).getTime()) : 0;
      set("network", skew > 120_000 ? { level: "warn", detail: t("lobby.net.skew", { s: Math.round(skew / 1000) }) } : { level: "ok", detail: t("lobby.net.ok", { ms }) });
    } catch {
      set("network", bypass("network") ? { level: "warn", detail: t("lobby.net.devBypass") } : { level: "fail", detail: t("lobby.net.fail") });
    }

    // 2. exam: schedule, enrolment, AI availability
    set("exam", { level: "checking", detail: t("lobby.exam.checking") });
    try {
      d = (await getExam(pending.id)).data;
      setDetail(d);
      setMediaProfile(d.media);
      const now = Date.now();
      if (d.start_time && now < new Date(d.start_time).getTime()) set("exam", { level: "fail", detail: t("lobby.exam.notOpen", { at: formatDateTime(d.start_time) }) });
      else if (d.end_time && now > new Date(d.end_time).getTime()) set("exam", { level: "fail", detail: t("lobby.exam.closed") });
      else if (!d.can_start) set("exam", { level: "fail", detail: d.ai_service?.message || t("lobby.exam.cantStart") });
      else set("exam", { level: "ok", detail: t("lobby.exam.ok", { min: d.duration_minutes, code: d.code }) });
    } catch (e) {
      set("exam", { level: "fail", detail: e instanceof ApiError ? e.message : t("lobby.exam.loadFail") });
    }

    // 3 + 4. displays and banned apps (Rust monitor)
    set("display", { level: "checking", detail: t("lobby.display.checking") });
    set("apps", { level: "checking", detail: t("lobby.apps.checking") });
    let snap: SystemSnapshot | null = null;
    try {
      snap = await getSnapshot();
    } catch {
      /* not running inside Tauri (plain browser dev) */
    }
    if (!snap) {
      set("display", { level: "warn", detail: t("lobby.display.noInfo"), required: false });
      set("apps", { level: "warn", detail: t("lobby.apps.noInfo"), required: false });
    } else {
      const n = screenCount(snap.displays, snap.devices);
      const cards = captureDevices(snap.devices);
      set(
        "display",
        bypass("devices")
          ? { level: n <= 1 && cards.length === 0 ? "ok" : "warn", detail: n <= 1 && cards.length === 0 ? t("lobby.display.one") : t("lobby.display.devBypass", { n, c: cards.length }) }
          : cards.length > 0
            ? { level: "fail", detail: t("lobby.display.capture", { names: cards.map((c) => c.name).join(", ") }) }
            : n > 1
              ? d?.monitoring_config?.allow_multi_monitor === false
                ? { level: "fail", detail: t("lobby.display.multi", { n }) }
                : { level: "ok", detail: t("lobby.display.multiAllowed", { n }) }
              : { level: "ok", detail: t("lobby.display.one") },
      );
      bannedRef.current = bannedAppsFor(d?.monitoring_config);
      await checkApps();
    }

    // 4b. machine: virtual machine, remote desktop, allowed OS (the server decides again at precheck)
    snapRef.current = snap;
    set("env", { level: "checking", detail: t("lobby.env.checking") });
    const env = await envCheck(true);
    envRef.current = env;
    const mc = d?.monitoring_config;
    if (!env) {
      set("env", { level: "warn", detail: t("lobby.env.noInfo"), required: false });
    } else {
      const allowed = (mc?.allowed_os ?? []) as string[];
      const osName = { windows: "Windows", macos: "macOS", linux: "Linux" } as const;
      const problem = env.remote_session
        ? t("lobby.env.remote")
        : env.vm.detected && (mc?.block_vm ?? true)
          ? t("lobby.env.vm", { vendor: env.vm.vendor ?? "?" })
          : allowed.length > 0 && allowed.length < 3 && !allowed.includes(env.os_family)
            ? t("lobby.env.os", { allowed: allowed.map((o) => osName[o as keyof typeof osName] ?? o).join(", ") })
            : null;
      // not elevated only warns: some banned apps may then refuse to close
      const elevated = !problem && env.os_family === "windows" ? await isElevated() : null;
      const os = osName[env.os_family] ?? env.os_family;
      set(
        "env",
        problem
          ? bypass("devices")
            ? { level: "warn", detail: `${problem} (DEV)` }
            : { level: "fail", detail: problem }
          : elevated === false
            ? { level: "warn", detail: t("lobby.env.notAdmin", { os }) }
            : { level: "ok", detail: t("lobby.env.ok", { os }) },
      );
    }

    // 5 + 6 + 7. media (needs the exam config for "required")
    const reqCam = Boolean(d?.monitoring_config?.ai_face_check) && !bypass("camera");
    // the camera and microphone are opened only when the student asks, never silently on entering the lobby
    set("camera", { level: "idle", detail: reqCam ? t("lobby.cam.requiredPrompt") : t("lobby.cam.optionalPrompt"), required: reqCam });
    set("face", { level: "idle", detail: t("lobby.face.turnOnCamera"), required: reqCam });
    set("liveness", { level: "idle", detail: t("lobby.liveness.idle"), required: Boolean(d?.monitoring_config?.ai_identity) && reqCam });
    set("identity", { level: "idle", detail: t("lobby.identity.idle"), required: Boolean(d?.monitoring_config?.ai_identity) });
    if (d?.monitoring_config?.ai_identity) {
      try {
        const st = (await getFaceStatus()).data;
        set("enroll", st.enrolled ? { level: "ok", detail: t("lobby.enroll.have"), required: true } : { level: "fail", detail: t("lobby.enroll.missing"), required: true });
        if (!st.enrolled) {
          setNeedEnroll(true);
          setActive("enroll");
        }
      } catch {
        set("enroll", { level: "fail", detail: t("lobby.enroll.statusFail"), required: true });
      }
    }
    set("mic", { level: "idle", detail: t("lobby.mic.prompt"), required: Boolean(d?.monitoring_config?.require_mic) });
    if (bypass("screen")) set("screen", { level: "warn", detail: t("lobby.screen.devBypass"), required: false });
    else if (d?.monitoring_config?.require_screen) set("screen", { level: "idle", detail: t("lobby.screen.requiredPrompt"), required: true });
    else set("screen", { level: "idle", detail: t("lobby.screen.optionalPrompt"), required: false });
  }, [pending.id, runCamera, runMic, set, checkApps]);

  useEffect(() => {
    diag("lobby mounted");
    const refreshCameras = () => void listCameras().then(setCameras).catch(() => {});
    refreshCameras();
    navigator.mediaDevices.addEventListener?.("devicechange", refreshCameras);
    void runAll();
    // the lobby holds the camera: let go of it whenever the window is hidden or the lobby ends without an exam
    const onHide = () => document.visibilityState === "hidden" && !startedRef.current && releaseLobbyMedia();
    document.addEventListener("visibilitychange", onHide);
    const closing = getCurrentWindow().listen("exam://close-requested", async () => {
      const leave = await dialog.confirm({ title: t("lobby.dlg.leaveTitle"), text: t("lobby.dlg.leaveText"), confirmLabel: t("lobby.dlg.leave"), tone: "warning" });
      if (leave) cancelRef.current();
    });
    return () => {
      diag("lobby unmounted");
      navigator.mediaDevices.removeEventListener?.("devicechange", refreshCameras);
      face.current?.stop();
      face.current = null;
      document.removeEventListener("visibilitychange", onHide);
      void closing.then((off) => off());
      stopMeter.current?.();
      stopStream(micStream.current); // the lobby mic is only a test; the exam opens its own when it records audio
      if (!startedRef.current) releaseLobbyMedia();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => attachPreview(getLobbyMedia().camera), [checks.camera.level, attachPreview]);

  useEffect(() => {
    if (!wantPhone) return;
    const bad = needPhone ? "fail" : "warn";
    if (phone.link === "idle") set("phone", { level: needPhone ? "fail" : "idle", detail: t("lobby.phone.idle"), required: needPhone });
    else if (phone.link === "error") set("phone", { level: bad, detail: phone.error || t("lobby.phone.linkFail"), required: needPhone });
    else if (phone.link === "waiting") set("phone", { level: bad, detail: t("lobby.phone.waiting"), required: needPhone });
    else if (phone.layout === "ok") set("phone", { level: "ok", detail: phone.layoutMessage || t("lobby.phone.good"), required: needPhone });
    else if (phone.layout === "bad") set("phone", { level: bad, detail: phone.layoutMessage, required: needPhone });
    else set("phone", { level: "checking", detail: t("lobby.phone.checking"), required: needPhone });
  }, [wantPhone, needPhone, phone.link, phone.layout, phone.layoutMessage, phone.error, set]);

  // the link is created as soon as the exam is known to want a phone
  const autoLink = useRef(false);
  useEffect(() => {
    if (wantPhone && phone.link === "idle" && !autoLink.current && detail) {
      autoLink.current = true;
      void phone.connect();
    }
  }, [wantPhone, phone, detail]);

  // the phone reports its own placement within seconds; this computer checks by itself only when no result came
  useEffect(() => {
    if (phone.link !== "connected" || phone.layout !== "unknown") return;
    const t = window.setTimeout(() => void phone.checkLayout(), 12_000);
    return () => window.clearTimeout(t);
  }, [phone.link, phone.layout, phone.checkLayout]);

  // face enrolment happens on the phone only: a single-use QR; the lobby checks the status every few seconds while the QR is open
  const [faceQr, setFaceQr] = useState<{ image: string; url: string; expiresAt: number } | null>(null);
  const [faceQrExpired, setFaceQrExpired] = useState(false);
  const [copied, setCopied] = useState(false);
  const [changeOpen, setChangeOpen] = useState(false);
  const [changeReason, setChangeReason] = useState("");
  const [changeState, setChangeState] = useState<string | null>(null);

  useEffect(() => {
    getFaceChange()
      .then((r) => r.data && setChangeState(r.data.status === "PENDING" ? t("lobby.change.pending") : r.data.status === "REJECTED" ? `${t("lobby.change.rejected")}${r.data.note ? `: ${r.data.note}` : "."}` : null))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!faceQr) return;
    const poll = window.setInterval(() => {
      void getFaceStatus()
        .then((r) => {
          if (!r.data.enrolled) return;
          setFaceQr(null);
          set("enroll", { level: "ok", detail: t("lobby.enroll.fromPhone"), required: true });
        })
        .catch(() => {});
    }, 3000);
    const stop = window.setTimeout(() => {
      setFaceQr(null);
      setFaceQrExpired(true);
    }, Math.max(0, faceQr.expiresAt - Date.now()));
    return () => {
      window.clearInterval(poll);
      window.clearTimeout(stop);
    };
  }, [faceQr, set]);

  const openPhoneEnroll = useCallback(async () => {
    try {
      const r = await getFacePhoneLink();
      const expires = Date.parse(r.data.expires_at);
      setFaceQr({ image: await QRCode.toDataURL(r.data.url, { margin: 1, width: 264 }), url: r.data.url, expiresAt: Number.isFinite(expires) ? expires : Date.now() + 15 * 60_000 });
      setFaceQrExpired(false);
      setCopied(false);
    } catch (e) {
      void dialog.alert({ title: t("lobby.dlg.qrFailTitle"), text: errorText(e, t("lobby.dlg.retryLater")), tone: "danger" });
    }
  }, []);

  const sendChange = useCallback(async () => {
    try {
      const r = await requestFaceChange(changeReason.trim());
      setChangeOpen(false);
      setChangeReason("");
      setChangeState(t("lobby.change.pending"));
      void dialog.alert({ title: t("lobby.dlg.sentTitle"), text: r.message, tone: "success" });
    } catch (e) {
      void dialog.alert({ title: t("lobby.dlg.sendFailTitle"), text: errorText(e, t("lobby.dlg.retryLater")), tone: "danger" });
    }
  }, [changeReason]);

  // the QR appears by itself when the exam verifies identity and no face is on file
  const autoFaceQr = useRef(false);
  useEffect(() => {
    if (wantIdentity && checks.enroll.level === "fail" && checks.enroll.detail === t("lobby.enroll.missing") && !autoFaceQr.current) {
      autoFaceQr.current = true;
      void openPhoneEnroll();
    }
  }, [wantIdentity, checks.enroll.level, checks.enroll.detail, openPhoneEnroll]);

  const copyFaceLink = useCallback(async () => {
    if (!faceQr) return;
    try {
      await navigator.clipboard.writeText(faceQr.url);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }, [faceQr]);

  const blockers = ORDER.map((id) => checks[id]).filter((c) => c.required && c.level !== "ok" && c.level !== "warn");
  const checking = ORDER.some((id) => checks[id].level === "checking");
  // a required check that only warned (e.g. dev bypass) does not block; "fail" and "idle" on required ones do
  const livenessOk = !(wantIdentity && needCamera) || checks.liveness.level === "ok";
  const ready = !checking && blockers.length === 0 && livenessOk && checks.exam.level === "ok" && checks.network.level !== "fail" && checks.display.level !== "fail" && checks.env.level !== "fail" && checks.apps.level !== "fail";

  const start = useCallback(async () => {
    const auth = getAuth();
    if (!auth) return void dialog.alert({ title: t("lobby.dlg.expiredTitle"), text: t("lobby.dlg.expiredText"), tone: "warning" });
    if (!ready && !(IS_DEV && bypass("setup"))) return;
    setStarting(true);
    setError(null);
    try {
      if (needScreen && !getLobbyMedia().screen?.active) await shareScreen();
      if (needScreen && !getLobbyMedia().screen?.active) {
        setStarting(false);
        return void dialog.alert({ title: t("lobby.dlg.noScreenTitle"), text: t("lobby.dlg.noScreenText"), tone: "warning" });
      }
      // the server checks the lobby again and signs this entry (single use, this machine only)
      const env = envRef.current ?? (await envCheck());
      const snap = snapRef.current;
      const levels = { ...Object.fromEntries(ORDER.map((id) => [id, checks[id].level])), flash: flashResult.current };
      let token: string;
      try {
        token = (
          await submitPrecheck(pending.id, {
            checks: levels,
            env: {
              ...(env ?? {}),
              virtual_cameras: await virtualCameraNames(),
              camera_label: getLobbyMedia().camera?.getVideoTracks()[0]?.label ?? null,
              capture_devices: snap ? captureDevices(snap.devices).map((c) => c.name) : [],
              displays: snap ? screenCount(snap.displays, snap.devices) : 1,
              dev: IS_DEV && activeBypasses().length > 0,
            },
          })
        ).data.precheck_token;
      } catch (e) {
        const reasons = e instanceof ApiError && Array.isArray(e.body?.reasons) ? (e.body.reasons as string[]) : null;
        setStarting(false);
        if (reasons) setError(reasons.join(" "));
        return void dialog.alert({ title: t("lobby.dlg.precheckTitle"), text: reasons ? reasons.join("\n") : errorText(e, t("lobby.dlg.cantEnterText")), tone: "danger" });
      }
      const res = (await startExam(pending.id, token)).data;
      setSessionKey(res.session_key);
      saveSession({
        token: auth.token,
        attemptId: res.attempt_id,
        attemptNumber: res.attempt_number,
        maxAttempts: null,
        student: { id: auth.user.id, username: auth.user.username, name: auth.user.name },
        exam: { id: res.exam.id, title: res.exam.title, code: res.exam.code, type: res.exam.type, duration_minutes: res.duration_minutes, monitoring_config: res.exam.monitoring_config },
      });
      clearPendingExam();
      startedRef.current = true;
      onStarted();
    } catch (e) {
      const text = e instanceof ApiError ? e.message : errorText(e, t("lobby.dlg.cantEnterText"));
      setError(text);
      void dialog.alert({ title: t("lobby.dlg.cantEnterTitle"), text, tone: "danger" });
    } finally {
      setStarting(false);
    }
  }, [onStarted, pending.id, needScreen, shareScreen, checks, ready]);

  // dev: "setup" bypass goes straight in as soon as the exam detail is known
  const auto = useRef(false);
  useEffect(() => {
    if (IS_DEV && bypass("setup") && checks.exam.level === "ok" && !auto.current) {
      auto.current = true;
      void start();
    }
  }, [checks.exam.level, start]);

  const cancel = () => {
    diag("lobby cancel");
    releaseLobbyMedia();
    clearPendingExam();
    onCancel();
  };
  const cancelRef = useRef(cancel);
  cancelRef.current = cancel;

  const isResuming = Boolean(pending.resuming || detail?.latest_attempt?.status === "IN_PROGRESS");

  // ---------------------------------------------------------------- the steps, in the order the candidate does them
  const agg = (ids: Check["id"][]): Level => {
    const cs = ids.map((id) => checks[id]);
    if (cs.some((c) => c.level === "checking")) return "checking";
    if (cs.some((c) => c.level === "fail")) return "fail";
    if (cs.some((c) => c.level === "idle")) return "idle";
    return cs.some((c) => c.level === "warn") ? "warn" : "ok";
  };
  const stepList: Step[] = [
    ...(needEnroll ? [{ id: "enroll" as const, level: checks.enroll.level, required: true, icon: QrCode }] : []),
    { id: "system" as const, level: agg(["network", "exam", "display", "env", "apps"]), required: true, icon: ShieldAlert },
    ...(wantCamera ? [{ id: "camera" as const, level: agg(["camera", "face"]), required: needCamera, icon: Camera }] : []),
    ...(wantCamera ? [{ id: "identity" as const, level: wantIdentity ? agg(["liveness", "identity"]) : checks.liveness.level, required: wantIdentity && needCamera, icon: ScanFace }] : []),
    ...(wantMic ? [{ id: "mic" as const, level: checks.mic.level, required: needMic, icon: Mic }] : []),
    ...(wantScreen ? [{ id: "screen" as const, level: checks.screen.level, required: needScreen, icon: MonitorUp }] : []),
    ...(wantPhone ? [{ id: "phone" as const, level: checks.phone.level, required: needPhone, icon: Smartphone }] : []),
  ];
  const done = (s: Step) => s.level === "ok" || s.level === "warn";
  const firstBlocking = stepList.findIndex((s) => s.required && !done(s));
  const reachable = (i: number) => firstBlocking === -1 || i <= firstBlocking;
  const current = stepList.find((s) => s.id === active) ?? stepList[0];
  const at = stepList.indexOf(current);
  const next = stepList[at + 1];
  const allDone = stepList.every((s) => done(s) || !s.required);

  // a step that just passed moves the candidate on by itself
  const wasDone = useRef<Record<string, boolean>>({});
  useEffect(() => {
    const now = done(current);
    const before = wasDone.current[current.id];
    wasDone.current[current.id] = now;
    if (!now || before !== false || !next) return;
    const timer = window.setTimeout(() => setActive(next.id), 900);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current.id, current.level, next?.id]);

  // entering a step opens what it needs (the candidate moved there on purpose)
  useEffect(() => {
    if (current.id === "camera" && checks.camera.level === "idle" && !bypass("camera")) void runCamera(needCamera);
    if (current.id === "mic" && checks.mic.level === "idle") void runMic(needMic);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current.id]);

  const preview = current.id === "camera" || current.id === "identity";

  return (
    <div className="flex h-screen flex-col bg-app text-fg">
      <div className={cx("flex h-7 shrink-0 items-center gap-2 px-4 text-[11px]", isResuming ? "bg-danger-soft text-danger font-medium" : "bg-surface-3 text-muted")}>
        <ShieldAlert size={12} />
        {isResuming ? t("lobby.title.resumeBar") : t("lobby.title.bar")}
        {IS_DEV && <span className="ml-auto font-mono text-warning">DEV</span>}
      </div>

      <div className="mx-auto flex min-h-0 w-full max-w-5xl flex-1 gap-6 overflow-hidden p-6">
        {/* the steps */}
        <nav aria-label={t("lobby.steps")} className="flex w-[230px] shrink-0 flex-col gap-3 overflow-y-auto">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="truncate text-base font-semibold" title={pending.title}>
                {pending.title}
              </h1>
              {isResuming && <Badge tone="danger">{t("lobby.badge.resuming")}</Badge>}
            </div>
            <p className="mt-0.5 text-[11px] text-muted">
              {pending.code}
              {detail ? ` · ${t("lobby.minutes", { n: detail.duration_minutes })}` : ""}
            </p>
          </div>
          <ol className="flex flex-col gap-1">
            {stepList.map((s, i) => {
              const Icon = s.icon;
              const on = s.id === current.id;
              const open = reachable(i);
              return (
                <li key={s.id}>
                  <button
                    type="button"
                    disabled={!open}
                    title={open ? undefined : t("lobby.step.locked")}
                    onClick={() => setActive(s.id)}
                    aria-current={on ? "step" : undefined}
                    className={cx(
                      "flex w-full items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left text-xs transition-colors",
                      on ? "border-accent bg-surface" : "border-transparent hover:bg-surface",
                      !open && "cursor-not-allowed opacity-45",
                    )}
                  >
                    <span
                      className={cx(
                        "grid size-6 shrink-0 place-items-center rounded-full text-[11px] font-semibold",
                        done(s) ? "bg-success text-white" : s.level === "fail" ? "bg-danger text-white" : on ? "bg-accent text-white" : "bg-surface-3 text-muted",
                      )}
                    >
                      {s.level === "checking" ? <Loader2 size={12} className="animate-spin" /> : done(s) ? <Check size={12} /> : s.level === "fail" ? <X size={12} /> : i + 1}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5 font-medium">
                        <Icon size={12} className="shrink-0 text-muted" />
                        <span className="truncate">{t(`lobby.step.${s.id}`)}</span>
                      </span>
                      {!s.required && <span className="text-[10px] text-subtle">{t("lobby.optional")}</span>}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
          <ul className="mt-auto space-y-1 rounded-xl border border-line bg-surface p-3 text-[11px] leading-relaxed text-muted">
            {wantCamera && <li>{t("lobby.tip.light")}</li>}
            <li>{t("lobby.tip.apps")}</li>
            {cfg?.allow_multi_monitor === false && <li>{t("lobby.tip.display")}</li>}
            <li>{t("lobby.tip.focus")}</li>
          </ul>
        </nav>

        {/* the current step */}
        <section className="flex min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto pr-1">
            <p className="text-[11px] font-medium text-subtle">{t("lobby.stepOf", { n: at + 1, total: stepList.length })}</p>
            <h2 className="mt-0.5 text-lg font-semibold">{t(`lobby.step.${current.id}`)}</h2>
            <p className="mt-1 max-w-[62ch] text-xs leading-relaxed text-muted">{t(`lobby.stepDesc.${current.id}`)}</p>

            {/* one camera preview for the camera and identity steps; it stays mounted so the analysis keeps running */}
            <div className={cx("relative mt-4 w-full max-w-[460px] overflow-hidden rounded-xl border border-line bg-black", !preview && "hidden", flash && "z-50")}>
              <video ref={video} autoPlay muted playsInline className="aspect-[4/3] w-full object-cover" />
              <canvas ref={overlay} className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden />
              {cue && current.id === "identity" && !flash && <LivenessHint cue={cue} />}
            </div>

            <ul className="mt-4 space-y-1.5">
              {current.id === "enroll" && (
                <>
                  <Row c={{ ...checks.enroll, required: true }} icon={<ScanFace size={14} />} action={checks.enroll.level !== "ok" && !faceQr ? <Button size="sm" icon={<Smartphone size={12} />} onClick={() => void openPhoneEnroll()}>{t("lobby.enroll.byPhone")}</Button> : undefined} />
                  {faceQr && checks.enroll.level !== "ok" && <EnrollQr qr={faceQr} copied={copied} onCopy={() => void copyFaceLink()} onRenew={() => void openPhoneEnroll()} />}
                  {!faceQr && faceQrExpired && checks.enroll.level !== "ok" && (
                    <li className="flex items-center justify-between gap-3 rounded-lg border border-line bg-surface px-3 py-2 text-[11px] text-muted">
                      {t("lobby.enroll.expired")}
                      <Button size="sm" icon={<QrCode size={12} />} onClick={() => void openPhoneEnroll()}>
                        {t("lobby.newCode")}
                      </Button>
                    </li>
                  )}
                </>
              )}

              {current.id === "system" && (
                <>
                  {detail?.description && <li className="whitespace-pre-wrap rounded-lg border border-line bg-surface p-3 text-xs text-muted">{detail.description}</li>}
                  <Row c={checks.network} icon={<Wifi size={14} />} />
                  <Row c={checks.exam} icon={<ShieldAlert size={14} />} />
                  <Row c={checks.display} icon={<Monitor size={14} />} />
                  <Row c={checks.env} icon={<HardDrive size={14} />} />
                  <Row
                    c={checks.apps}
                    icon={<Cpu size={14} />}
                    action={
                      badApps.length > 0 && (
                        <Button size="sm" variant="danger" loading={killing} onClick={() => void killApps(badApps)}>
                          {t("lobby.apps.killAll")}
                        </Button>
                      )
                    }
                  />
                  {badApps.length > 1 && (
                    <li className="flex flex-wrap items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-2 text-xs">
                      {badApps.map((name) => (
                        <span key={name} className="flex items-center gap-1.5 rounded-md border border-line bg-surface-2 py-0.5 pl-2 pr-0.5 font-mono text-[11px]">
                          {name}
                          <Button size="sm" className="h-6 px-2" disabled={killing} onClick={() => void killApps([name])}>
                            {t("lobby.apps.killOne")}
                          </Button>
                        </span>
                      ))}
                    </li>
                  )}
                </>
              )}

              {current.id === "camera" && (
                <>
                  <Row c={{ ...checks.camera, required: needCamera }} icon={<Camera size={14} />} action={checks.camera.level !== "ok" && checks.camera.level !== "checking" ? <Button size="sm" onClick={() => void runCamera(needCamera)}>{checks.camera.level === "idle" ? t("lobby.cam.on") : t("lobby.retry")}</Button> : undefined} />
                  {cameras.length > 1 && (
                    <li className="flex items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-xs">
                      <Camera size={14} className="text-muted" />
                      <span className="text-muted">{t("lobby.cam.pick")}</span>
                      <select
                        value={cameraId}
                        onChange={(e) => {
                          setCameraId(e.target.value);
                          void runCamera(needCamera, e.target.value);
                        }}
                        className="h-7 min-w-0 flex-1 rounded-md border border-line bg-surface-2 px-2 text-xs text-fg outline-none"
                      >
                        {cameras.map((c) => {
                          const virtual = isVirtualCamera(c.label);
                          return (
                            <option key={c.id} value={c.id} disabled={virtual && blockVirtualCamera}>
                              {virtual ? `${c.label} ${t("lobby.cam.virtualTag")}` : c.label}
                            </option>
                          );
                        })}
                      </select>
                    </li>
                  )}
                  <Row c={{ ...checks.face, required: needCamera }} icon={<ScanFace size={14} />} />
                </>
              )}

              {current.id === "identity" && (
                <>
                  <Row
                    c={{ ...checks.liveness, required: wantIdentity && needCamera }}
                    icon={<ScanFace size={14} />}
                    action={
                      checks.liveness.level === "fail" || checks.liveness.level === "idle" ? (
                        <Button size="sm" disabled={checks.face.level !== "ok" || !!flash} onClick={() => void startLiveness()}>
                          {checks.liveness.level === "idle" ? t("lobby.liveness.start") : t("lobby.retry")}
                        </Button>
                      ) : undefined
                    }
                  />
                  {wantIdentity && (
                    <Row
                      c={{ ...checks.identity, required: true }}
                      icon={<ScanFace size={14} />}
                      action={
                        checks.identity.level === "fail" && checks.liveness.level === "ok" ? (
                          <Button size="sm" onClick={() => void checkIdentity()}>
                            {t("lobby.identity.retry")}
                          </Button>
                        ) : undefined
                      }
                    />
                  )}
                  {wantIdentity && checks.enroll.level === "ok" && (
                    <Row
                      c={{ ...checks.enroll, required: true }}
                      icon={<ScanFace size={14} />}
                      action={
                        <Button size="sm" onClick={() => setChangeOpen((o) => !o)}>
                          {t("lobby.enroll.change")}
                        </Button>
                      }
                    />
                  )}
                  {wantIdentity && changeState && <li className="rounded-lg border border-line bg-surface px-3 py-2 text-[11px] text-muted">{changeState}</li>}
                  {wantIdentity && changeOpen && checks.enroll.level === "ok" && (
                    <li className="space-y-2 rounded-lg border border-line bg-surface p-3">
                      <p className="text-xs font-medium text-fg">{t("lobby.change.reasonTitle")}</p>
                      <textarea
                        value={changeReason}
                        maxLength={500}
                        onChange={(e) => setChangeReason(e.target.value)}
                        className="h-16 w-full rounded-md border border-line bg-surface-2 p-2 text-xs text-fg outline-none"
                        placeholder={t("lobby.change.placeholder")}
                      />
                      <div className="flex gap-2">
                        <Button size="sm" variant="primary" disabled={changeReason.trim().length < 5} onClick={() => void sendChange()}>
                          {t("lobby.change.send")}
                        </Button>
                        <Button size="sm" onClick={() => setChangeOpen(false)}>
                          {t("lobby.cancel")}
                        </Button>
                      </div>
                    </li>
                  )}
                </>
              )}

              {current.id === "mic" && (
                <>
                  <Row c={{ ...checks.mic, required: needMic }} icon={<Mic size={14} />} action={checks.mic.level !== "ok" && checks.mic.level !== "checking" ? <Button size="sm" onClick={() => void runMic(needMic)}>{checks.mic.level === "idle" ? t("lobby.mic.test") : t("lobby.retry")}</Button> : undefined} />
                  <li className="rounded-lg border border-line bg-surface p-3">
                    <p className="mb-1.5 flex items-center gap-1.5 text-[11px] text-muted">
                      <Mic size={12} /> {t("lobby.mic.level")}
                    </p>
                    <div className="h-2 overflow-hidden rounded-full bg-surface-3">
                      <div className="h-full rounded-full bg-success transition-[width] duration-75" style={{ width: `${Math.round(level * 100)}%` }} />
                    </div>
                  </li>
                  <li className="rounded-lg border border-line bg-surface px-3 py-2 text-[11px] text-muted">{cfg?.record_audio ? t("lobby.mic.recorded") : t("lobby.mic.notRecorded")}</li>
                </>
              )}

              {current.id === "screen" && (
                <Row
                  c={{ ...checks.screen, required: needScreen }}
                  icon={<MonitorUp size={14} />}
                  action={
                    !bypass("screen") && (
                      <Button size="sm" loading={screenBusy} onClick={() => void shareScreen()}>
                        {t("lobby.screen.share")}
                      </Button>
                    )
                  }
                />
              )}

              {current.id === "phone" && (
                <>
                  <Row
                    c={{ ...checks.phone, required: needPhone }}
                    icon={<Smartphone size={14} />}
                    action={
                      phone.link === "idle" || phone.link === "error" ? (
                        <Button size="sm" icon={<QrCode size={12} />} onClick={() => void phone.connect(true)}>
                          {t("lobby.phone.qr")}
                        </Button>
                      ) : phone.link === "connected" ? (
                        <span className="flex gap-1.5">
                          <Button size="sm" loading={phone.layout === "checking"} onClick={() => void phone.checkLayout()}>
                            {t("lobby.phone.checkLayout")}
                          </Button>
                          <Button size="sm" icon={<QrCode size={12} />} onClick={() => void phone.connect(true)}>
                            {t("lobby.phone.change")}
                          </Button>
                        </span>
                      ) : undefined
                    }
                  />
                  {phone.qr && phone.link !== "connected" && (
                    <li className="flex items-center gap-4 rounded-lg border border-line bg-surface p-3">
                      <img src={phone.qr} alt={t("lobby.phone.qrAlt")} className="h-[132px] w-[132px] shrink-0 rounded-md bg-white p-1" />
                      <div className="min-w-0 space-y-1 text-[11px] leading-relaxed text-muted">
                        <p className="text-xs font-medium text-fg">{t("lobby.enroll.qrTitle")}</p>
                        <p>{t("lobby.phone.step1")}</p>
                        <p>{t("lobby.phone.step2")}</p>
                        <p>{t("lobby.phone.step3")}</p>
                        <button type="button" className="text-accent hover:underline" onClick={() => void phone.connect(true)}>
                          {t("lobby.newCode")}
                        </button>
                      </div>
                    </li>
                  )}
                  {phone.link === "connected" && (
                    <li className="max-w-[460px] overflow-hidden rounded-xl border border-line bg-black">
                      <video ref={phone.attach} autoPlay muted playsInline className="aspect-video w-full object-cover" />
                      <p className="bg-surface px-2.5 py-1 text-[10px] text-muted">{t("lobby.phone.preview")}</p>
                    </li>
                  )}
                </>
              )}
            </ul>
          </div>

          <div className="mt-4 flex shrink-0 items-center gap-2 border-t border-line pt-4">
            <Button onClick={cancel} disabled={starting}>
              {t("lobby.back")}
            </Button>
            <Button icon={<RefreshCw size={13} />} onClick={() => void runAll()} disabled={checking || starting}>
              {t("lobby.recheck")}
            </Button>
            <span className="flex-1" />
            {at > 0 && (
              <Button onClick={() => setActive(stepList[at - 1].id)} disabled={starting}>
                {t("lobby.nav.prev")}
              </Button>
            )}
            {next && (
              <Button variant={done(current) ? "primary" : "secondary"} disabled={!reachable(at + 1)} onClick={() => setActive(next.id)}>
                {done(current) || current.required ? t("lobby.nav.next") : t("lobby.nav.skip")}
              </Button>
            )}
            {(!next || allDone) && (
              <Button variant="primary" size="lg" disabled={!ready} loading={starting} onClick={() => void start()}>
                {isResuming ? t("lobby.cta.resume") : t("lobby.cta.start")}
              </Button>
            )}
          </div>
          {!next && !ready && !checking && <p className="mt-2 text-right text-[11px] text-danger">{t("lobby.fixRed")}</p>}
        </section>
      </div>

      {/* the colour flashes of the liveness check light the whole window; the preview stays on top */}
      {flash && (
        <div className="fixed inset-0 z-40 flex items-end justify-center pb-8 transition-colors duration-150" style={{ background: FLASH_CSS[flash] }} aria-hidden>
          <span className="rounded-full bg-black/60 px-4 py-1.5 text-xs font-medium text-white">{t("lobby.liveness.flashHint")}</span>
        </div>
      )}
      <DevPanel />
    </div>
  );
}

type StepId = "enroll" | "system" | "camera" | "identity" | "mic" | "screen" | "phone";

interface Step {
  id: StepId;
  level: Level;
  required: boolean;
  icon: typeof Camera;
}

function EnrollQr({ qr, copied, onCopy, onRenew }: { qr: { image: string; url: string }; copied: boolean; onCopy: () => void; onRenew: () => void }) {
  return (
    <li className="flex items-center gap-4 rounded-lg border border-line bg-surface p-3">
      <img src={qr.image} alt={t("lobby.enroll.qrAlt")} className="h-[160px] w-[160px] shrink-0 rounded-md bg-white p-1" />
      <div className="min-w-0 space-y-1 text-[11px] leading-relaxed text-muted">
        <p className="text-xs font-medium text-fg">{t("lobby.enroll.qrTitle")}</p>
        <p>{t("lobby.enroll.qrHelp")}</p>
        <p className="flex items-center gap-1.5 text-fg">
          <Loader2 size={11} className="animate-spin" /> {t("lobby.enroll.waiting")}
        </p>
        <p className="truncate font-mono text-[10px] text-subtle" title={qr.url}>
          {qr.url}
        </p>
        <span className="flex gap-3">
          <button type="button" className="text-accent hover:underline" onClick={onCopy}>
            {copied ? t("lobby.enroll.copied") : t("lobby.enroll.copy")}
          </button>
          <button type="button" className="text-accent hover:underline" onClick={onRenew}>
            {t("lobby.newCode")}
          </button>
        </span>
      </div>
    </li>
  );
}

/** The remembered camera, unless it is a virtual one and a real camera exists (labels are empty before the first permission). */
async function defaultCamera(preferred: string, blockVirtual: boolean): Promise<string | null> {
  if (!blockVirtual) return preferred || null;
  const list = await listCameras().catch(() => [] as CameraInfo[]);
  const chosen = list.find((c) => c.id === preferred);
  if (chosen && !isVirtualCamera(chosen.label)) return chosen.id;
  return list.find((c) => c.label && !isVirtualCamera(c.label))?.id ?? (preferred || null);
}

function initial(): Record<Check["id"], Check> {
  const mk = (id: Check["id"], required: boolean): Check => ({ id, label: id, level: "idle", detail: t("lobby.notChecked"), required });
  return {
    network: mk("network", true),
    exam: mk("exam", true),
    display: mk("display", true),
    env: mk("env", true),
    apps: mk("apps", true),
    camera: mk("camera", false),
    face: mk("face", false),
    liveness: mk("liveness", false),
    identity: mk("identity", false),
    enroll: mk("enroll", false),
    phone: mk("phone", false),
    mic: mk("mic", false),
    screen: mk("screen", false),
  };
}

const TONE: Record<Level, string> = {
  idle: "border-line bg-surface text-muted",
  checking: "border-line bg-surface text-muted",
  ok: "border-success/30 bg-success-soft text-fg",
  warn: "border-warning/40 bg-warning-soft text-fg",
  fail: "border-danger/40 bg-danger-soft text-danger",
};

function Row({ c, icon, action }: { c: Check; icon: ReactNode; action?: ReactNode }) {
  return (
    <li className={cx("flex items-center gap-3 rounded-lg border px-3 py-2 text-xs", TONE[c.level])}>
      <span className="shrink-0">{icon}</span>
      <div className="min-w-0 flex-1">
        <p className="font-medium">
          {t(`lobby.check.${c.id}`)} {c.required && <Badge tone="neutral">{t("lobby.required")}</Badge>}
        </p>
        <p className="truncate text-[11px] opacity-80">{c.detail}</p>
      </div>
      {action}
      <span className="shrink-0">
        {c.level === "checking" ? <Loader2 size={14} className="animate-spin" /> : c.level === "ok" ? <Check size={14} className="text-success" /> : c.level === "fail" ? <X size={14} /> : null}
      </span>
    </li>
  );
}

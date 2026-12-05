import { diag } from "./diag";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import QRCode from "qrcode";
import { ApiError, IDENTITY_LOCK_EVENT, PRECHECK_EVENT, getMobileViewer, issueMobileCamera, reportProcesses, verifyIdentity, verifyMobileLayout, type MonitoringConfig, type ViolationType } from "./api";
import { getProcesses, killProcess } from "./monitor";
import { getSession } from "./session";
import { PhoneFeed, type PhoneState } from "./phoneFeed";
import { bypass } from "./dev";
import { useExamGuard } from "./examGuard";
import { getLobbyMedia, releaseLobbyMedia, savePendingExam, setLobbyMedia } from "./lobbyMedia";
import { LiveKitPublisher, explain, failureText, getPreferredCamera, onTrackEnded, openCamera, openMic, openScreen, stopStream } from "./media";
import { RealtimeClient, type RtCommand, type RtStatus } from "./realtime";
import { captureFrame, releaseEvidence, shootClip, startFrameCache } from "./evidence";
import { flushAnswers } from "./answerQueue";
import { clipRecorderActive, setClipLoad, startClipRecorder, stopClipRecorder } from "./clipRecorder";
import { systemLoad } from "./sysinfo";
import { FaceMonitor, type VisionSample } from "./vision";
import { isLookingAway } from "./vision-core";
import { noteVision } from "./behaviour";
import { isVirtualCamera } from "./environment";
import { translate, useI18n } from "./i18n";

export const SPOT_CHECK_SECONDS = 10;

export interface ExamWarning {
  id: string;
  message: string;
}

export type CaptureState = "none" | "ok" | "lost";

/** Offline longer than this and the attempt counts as absent (the server enforces the same limit). */
export const OFFLINE_LIMIT_S = 5 * 60;

/** Looking away this long covers the exam; facing the screen again for the second value clears it. */
const BLUR_AFTER_MS = 1500;
const UNBLUR_AFTER_MS = 600;

/** The agent re-sends AI_LOCK every ~15 s while the object stays; without a refresh for this long it is gone (or the agent is). */
export const AI_LOCK_STALE_MS = 45_000;

type AiLockSource = "camera" | "phone";
interface AiLockEntry {
  labels: string[];
  refreshed: number;
}

/**
 * Everything an exam window needs besides its own questions:
 *   guard    OS-level monitoring (focus, devices, banned apps, keystrokes, lockdown) -> violations
 *   realtime batched telemetry to the server (1 request/second) with REST fallback
 *   media    camera + screen captured in the lobby, published to LiveKit; losing one blocks the exam
 *   vision   on-device MediaPipe face analysis (faces, distance, gaze) -> attention + violations
 *   commands warnings / pause / force-end sent by a proctor
 *   close    Alt+F4 / X never just closes: the window asks for a confirmation first
 *
 *   const rt = useExamRuntime(config);
 *   await rt.begin(attemptId);   // after the paper loaded
 *   await rt.end();              // on submit / leave: stops everything, releases the camera
 */
export function useExamRuntime(config: Partial<MonitoringConfig> | null | undefined) {
  useI18n(); // notices below are translated while rendering
  const [status, setStatus] = useState<RtStatus>("off");
  const [warning, setWarning] = useState<ExamWarning | null>(null);
  const [paused, setPaused] = useState(false);
  const [ended, setEnded] = useState<string | null>(null);
  const [mediaState, setMediaState] = useState<"none" | "connecting" | "connected" | "reconnecting" | "disconnected">("none");
  const [camera, setCamera] = useState<CaptureState>("none");
  const [screen, setScreen] = useState<CaptureState>("none");
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  const [sample, setSample] = useState<VisionSample | null>(null);
  const [visionError, setVisionError] = useState<string | null>(null);
  const [offlineFor, setOfflineFor] = useState(0);
  const [wasOffline, setWasOffline] = useState(false);
  const [recheckNeeded, setRecheckNeeded] = useState(false);
  const [closeRequested, setCloseRequested] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [chatIn, setChatIn] = useState<{ id: string; message: string } | null>(null);
  // the AI saw someone else's face: the paper stays covered until the face matches the enrolled one again
  const [idLock, setIdLock] = useState(false);
  const [idBusy, setIdBusy] = useState(false);
  const [idError, setIdError] = useState<string | null>(null);
  // AI_LOCK per camera: the paper is covered while any source holds one
  const [aiLocks, setAiLocks] = useState<Partial<Record<AiLockSource, AiLockEntry>>>({});
  const aiLockAt = useRef<Partial<Record<AiLockSource, number>>>({});
  const aiLocksRef = useRef<Partial<Record<AiLockSource, AiLockEntry>>>({});
  const putAiLocks = useCallback((next: Partial<Record<AiLockSource, AiLockEntry>>) => {
    aiLocksRef.current = next;
    setAiLocks(next);
  }, []);

  const publisher = useRef<LiveKitPublisher | null>(null);
  const vision = useRef<FaceMonitor | null>(null);
  const offTracks = useRef<(() => void)[]>([]);
  const active = useRef(false);
  const cfgRef = useRef(config);
  cfgRef.current = config ?? cfgRef.current;
  const [blurred, setBlurred] = useState(false);
  const [phoneState, setPhoneState] = useState<PhoneState>("off");
  const [phoneStream, setPhoneStream] = useState<MediaStream | null>(null);
  const [phoneIssue, setPhoneIssue] = useState<string | null>(null);
  const [phoneQr, setPhoneQr] = useState<string | null>(null);
  const [phoneVerifying, setPhoneVerifying] = useState(false);
  const [spot, setSpot] = useState<{ left: number } | null>(null);
  const phoneFeed = useRef<PhoneFeed | null>(null);
  const phoneRef = useRef<MediaStream | null>(null);
  const phoneEverLive = useRef(false);
  const lastPhoneLoss = useRef(0);
  const lastPhoneSig = useRef<Record<string, number>>({});
  const precheckedCameraId = useRef<string | null>(getPreferredCamera());
  const spotTimer = useRef<number | undefined>(undefined);
  const loadTimer = useRef<number | undefined>(undefined);
  const spotTick = useRef<number | undefined>(undefined);
  const badSince = useRef<number | null>(null);
  const goodSince = useRef<number | null>(null);

  const syncProcesses = useCallback(async (killResult?: { pid: number; name?: string; ok: boolean; error?: string }) => {
    const attemptId = getSession()?.attemptId;
    if (!attemptId) return;
    try {
      const list = await getProcesses();
      await reportProcesses({ attemptId, processes: list.slice(0, 400), killResult });
    } catch {
      /* ignore non-Tauri or transient network error */
    }
  }, []);

  // the command handler below runs inside the client it belongs to: it reaches the instance through this ref
  const clientRef = useRef<RealtimeClient | null>(null);
  const client = useMemo(
    () =>
      new RealtimeClient({
        onStatus: setStatus,
        onEnd: (s) => setEnded(s),
        onCommand: (cmd: RtCommand) => {
          if (cmd.type === "WARN") setWarning({ id: cmd.id, message: cmd.message || translate("rt.warnDefault") });
          else if (cmd.type === "PAUSE") setPaused(true);
          else if (cmd.type === "RESUME") setPaused(false);
          else if (cmd.type === "FORCE_END") setEnded("force_ended");
          else if (cmd.type === "CHAT") setChatIn({ id: cmd.id, message: cmd.message ?? "" });
          else if (cmd.type === "ID_LOCK") {
            if (!active.current) return;
            setIdError(null);
            setIdLock(true);
            diag("identity lock: the AI saw a face that is not the enrolled one");
          }
          else if (cmd.type === "REQ_PROCESSES") {
            void syncProcesses();
          } else if (cmd.type === "CLIP" && cmd.violation_type && cmd.violation_at) {
            // the AI on the server saw something: the seconds before it are only in this app's rolling buffer
            if (clipRecorderActive()) void shootClip(clientRef.current!, cmd.violation_type as ViolationType, cmd.violation_at).catch(() => undefined);
          } else if ((cmd.type === "AI_LOCK" || cmd.type === "AI_UNLOCK") && (cmd.source === "camera" || cmd.source === "phone")) {
            // commands may arrive late or together: only the newest one per camera counts
            const source = cmd.source;
            if (!active.current || cmd.at < (aiLockAt.current[source] ?? 0)) return;
            aiLockAt.current[source] = cmd.at;
            const locked = cmd.type === "AI_LOCK";
            const labels = cmd.labels ?? [];
            const had = aiLocksRef.current[source];
            if (locked !== Boolean(had)) {
              clientRef.current?.emit("log", { msg: locked ? "ai_lock" : "ai_unlock", source, labels: locked ? labels : had?.labels });
              diag(`ai lock: ${locked ? "locked" : "unlocked"} by ${source} ${(locked ? labels : (had?.labels ?? [])).join(", ")}`);
            }
            const next = { ...aiLocksRef.current };
            if (locked) next[source] = { labels, refreshed: Date.now() };
            else delete next[source];
            putAiLocks(next);
          } else if (cmd.type === "KILL_PROCESS" && typeof cmd.pid === "number") {
            const pid = cmd.pid;
            const name = cmd.name;
            void killProcess(pid)
              .then((ok) => syncProcesses({ pid, name, ok }))
              .catch((err) => syncProcesses({ pid, name, ok: false, error: err instanceof Error ? err.message : String(err) }));
          }
        },
      }),
    [syncProcesses, putAiLocks],
  );
  clientRef.current = client;

  const guard = useExamGuard(config, client);

  useEffect(() => {
    // the server refused an answer: the lock command may have been missed (app restarted, old hub), the lock shows anyway
    const on = () => {
      if (!active.current) return;
      setIdLock(true);
    };
    window.addEventListener(IDENTITY_LOCK_EVENT, on);
    return () => window.removeEventListener(IDENTITY_LOCK_EVENT, on);
  }, []);

  const verifyIdentityNow = useCallback(async () => {
    const examId = getSession()?.exam.id;
    if (!examId) return;
    setIdBusy(true);
    setIdError(null);
    try {
      const frame = await captureFrame("camera");
      if (!frame) {
        setIdError(translate("shell.idLockNoImage"));
        return;
      }
      const r = await verifyIdentity(examId, frame);
      if (r.match || r.skipped) {
        setIdLock(false);
        void flushAnswers();
        client.emit("log", { msg: "identity_unlock", similarity: r.similarity });
      } else setIdError(r.message);
    } catch (e) {
      setIdError(e instanceof ApiError || e instanceof Error ? e.message : translate("shell.idLockFailed"));
    } finally {
      setIdBusy(false);
    }
  }, [client]);
  const needCamera = Boolean(config?.ai_face_check) && !bypass("camera");
  const needScreen = Boolean(config?.require_screen) && !bypass("screen");

  // --- capture tracks: losing one is a violation, and a blocker when the exam requires it ---------------
  const watchTracks = useCallback(() => {
    offTracks.current.forEach((f) => f());
    offTracks.current = [];
    const media = getLobbyMedia();
    setCamera(media.camera ? "ok" : "none");
    setScreen(media.screen ? "ok" : "none");
    offTracks.current.push(
      onTrackEnded(media.camera, () => {
        if (!active.current) return;
        setCamera("lost");
        client.setState({ camera: false });
        guard.report("CAMERA_LOST", "HIGH", "Camera bị tắt hoặc rút ra giữa giờ thi");
      }),
      onTrackEnded(media.screen, () => {
        if (!active.current) return;
        setScreen("lost");
        client.setState({ screen: false });
        guard.report("SCREEN_SHARE_STOPPED", "HIGH", "Chia sẻ màn hình bị dừng giữa giờ thi");
      }),
    );
  }, [client, guard]);

  const startVision = useCallback(
    async (stream: MediaStream) => {
      vision.current?.stop();
      vision.current = null;
      // the config may still be the previous render's: read the latest one. A dev camera bypass only means "not required" - a camera that is open is still analysed
      if (!cfgRef.current?.ai_face_check) return;
      let gotSample = false;
      const m = new FaceMonitor(
        (s) => {
          gotSample = true;
          setSample(s);
          client.setState({ attention: s.attention, faces: s.faces });
          noteVision({ attention: s.attention, faces: s.faces, lookingAway: s.faces === 1 && isLookingAway(s) });
        },
        (e) => {
          guard.report(e.kind, e.severity, e.message, { seconds: e.seconds });
        },
      );
      try {
        // detection that keeps failing, or never produces a single reading, must say so instead of showing "starting…" forever
        const off = (why: string) => {
          if (vision.current !== m) return;
          m.stop();
          vision.current = null;
          setSample(null);
          setVisionError(why);
        };
        m.onFailure = (e) => off(e instanceof Error ? e.message : "detection failed");
        const delegate = await m.start(stream);
        console.info(`[vision] MediaPipe chạy bằng ${delegate}`);
        vision.current = m;
        setVisionError(null);
        window.setTimeout(() => {
          if (!gotSample) off("no reading after 15s");
        }, 15_000);
      } catch (err) {
        // the exam goes on; the proctor still sees the camera, only the on-device analysis is off
        m.stop();
        console.error("[vision] MediaPipe không chạy:", err);
        setVisionError(err instanceof Error ? err.message : translate("rt.vision.startFail"));
      }
    },
    [client, guard],
  );

  /** Watches the linked phone for the whole exam; losing it or tampering with it is a violation (and a blocker when the exam requires it). */
  const startPhone = useCallback(async (forceNewQr = false) => {
    const examId = getSession()?.exam.id;
    if (!examId || (cfgRef.current?.extra_camera ?? "off") === "off") return;
    try {
      await phoneFeed.current?.stop();
      let viewer: { url: string; token: string; room: string } | null = null;
      if (!forceNewQr) {
        const res = (await getMobileViewer(examId)).data;
        viewer = res?.viewer ?? null;
      }
      if (!viewer || forceNewQr) {
        const issued = (await issueMobileCamera(examId)).data;
        viewer = issued.viewer;
        setPhoneQr(await QRCode.toDataURL(issued.url, { margin: 1, width: 200, errorCorrectionLevel: "M" }));
      }
      if (!viewer) return;
      const feed = new PhoneFeed(
        (s) => {
          setPhoneState(s);
          if (s === "live") {
            const wasLost = phoneEverLive.current;
            phoneEverLive.current = true;
            if (wasLost && active.current) {
              setPhoneIssue("rt.phone.reconnected");
            }
          }
          const now = Date.now();
          if (s === "lost" && phoneEverLive.current && active.current && now - lastPhoneLoss.current > 30_000) {
            lastPhoneLoss.current = now;
            guard.report("PHONE_DISCONNECTED", "HIGH", "Camera phụ (điện thoại) mất kết nối giữa giờ thi");
          }
        },
        (stream) => {
          phoneRef.current = stream;
          setPhoneStream(stream);
          setLobbyMedia({ phone: stream });
        },
        (sig) => {
          if (!active.current) return;
          const now = Date.now();
          const throttle = (k: string, ms = 15_000) => {
            if (now - (lastPhoneSig.current[k] ?? 0) < ms) return false;
            lastPhoneSig.current[k] = now;
            return true;
          };
          if (sig.type === "PHONE_SCREEN_OFF" || sig.visibility === "hidden") {
            setPhoneIssue("rt.phone.screenOff");
            if (throttle("screen_off")) {
              guard.report("PHONE_SCREEN_OFF", "HIGH", "Điện thoại giám sát phụ bị tắt màn hình hoặc chuyển sang ứng dụng khác");
            }
          } else if (sig.type === "CAMERA_SWITCHED" || sig.type === "CAMERA_SWITCH_ATTEMPTED") {
            setPhoneIssue("rt.phone.switched");
            if (throttle("cam_switch")) {
              guard.report("CAMERA_TAMPERED", "HIGH", "Thay đổi hoặc cố tình chuyển đổi ống kính camera phụ trong giờ thi", { facing: sig.facing });
            }
          } else if (sig.portrait) {
            setPhoneIssue("rt.phone.portrait");
            if (throttle("portrait", 25_000)) {
              guard.report("PHONE_ORIENTATION_INVALID", "MEDIUM", "Đặt điện thoại giám sát phụ sai hướng (đặt dọc thay vì nằm ngang)");
            }
          } else if (sig.tiltWarning) {
            setPhoneIssue(sig.tiltWarning);
            if (throttle("tilt", 25_000)) {
              guard.report("PHONE_ORIENTATION_INVALID", "MEDIUM", "Điện thoại giám sát phụ bị đặt nằm phẳng trên mặt bàn (úp/ngửa)");
            }
          } else if (sig.type === "PHONE_MOVED" || sig.moving) {
            // the phone was picked up or carried: the layout checked in the lobby no longer holds
            setPhoneIssue("rt.phone.moved");
            if (throttle("moved", 30_000)) {
              guard.report("PHONE_MOVED", "MEDIUM", "Điện thoại giám sát phụ bị cầm lên hoặc di chuyển trong giờ thi");
            }
          }
        },
      );
      phoneFeed.current = feed;
      await feed.connect(viewer);
    } catch (err) {
      console.warn("[runtime] phone camera feed failed:", err);
      setPhoneState("lost");
    }
  }, [guard]);

  /** Verify the phone camera layout mid-exam after a disconnect, screen-off, or orientation/camera change. */
  const verifyPhoneInExam = useCallback(async () => {
    const examId = getSession()?.exam.id;
    const stream = phoneRef.current;
    if (!examId || !stream) {
      setRestoreError(translate("rt.phone.noFeed"));
      return;
    }
    setPhoneVerifying(true);
    setRestoreError(null);
    try {
      const v = document.createElement("video");
      v.muted = true;
      v.playsInline = true;
      v.srcObject = stream;
      await v.play().catch(() => {});
      await new Promise((r) => setTimeout(r, 250));
      if (v.videoWidth === 0) throw new Error(translate("rt.phone.noFrame"));
      if (v.videoHeight > v.videoWidth) {
        setRestoreError(translate("rt.phone.portraitCheck"));
        v.srcObject = null;
        return;
      }
      const canvas = document.createElement("canvas");
      const scale = Math.min(1, 960 / v.videoWidth);
      canvas.width = Math.round(v.videoWidth * scale);
      canvas.height = Math.round(v.videoHeight * scale);
      canvas.getContext("2d")?.drawImage(v, 0, 0, canvas.width, canvas.height);
      v.pause();
      v.srcObject = null;
      const blob: Blob | null = await new Promise((r) => canvas.toBlob(r, "image/jpeg", 0.75));
      if (!blob) throw new Error(translate("rt.phone.captureFail"));
      const res = await verifyMobileLayout(examId, blob);
      if (res.ok) {
        setPhoneIssue(null);
        setPhoneQr(null);
        setRestoreError(null);
      } else {
        setRestoreError(res.message);
      }
    } catch (e) {
      setRestoreError(e instanceof Error ? e.message : translate("rt.phone.verifyFail"));
    } finally {
      setPhoneVerifying(false);
    }
  }, []);

  /** At random moments the candidate must look at the phone camera for 10 s; not doing so is a violation. */
  const scheduleSpotCheck = useCallback(() => {
    window.clearTimeout(spotTimer.current);
    if (!cfgRef.current?.extra_camera_spot_check) return;
    const run = async () => {
      const stream = phoneRef.current;
      if (!active.current) return;
      if (!stream) {
        spotTimer.current = window.setTimeout(() => void run(), 60_000); // phone not visible right now: ask again soon
        return;
      }
      let ok = 0;
      let total = 0;
      const monitor = new FaceMonitor(
        (s) => {
          total += 1;
          if (s.faces === 1 && !isLookingAway(s)) ok += 1;
        },
        () => {},
      );
      try {
        await monitor.start(stream);
      } catch {
        monitor.stop();
        spotTimer.current = window.setTimeout(() => void run(), 15 * 60_000); // cannot analyse here: never punish the candidate for it
        return;
      }
      let left = SPOT_CHECK_SECONDS;
      setSpot({ left });
      spotTick.current = window.setInterval(() => {
        left -= 1;
        setSpot({ left });
        if (left > 0) return;
        window.clearInterval(spotTick.current);
        monitor.stop();
        setSpot(null);
        if (active.current && total >= 8 && ok / total < 0.4) {
          guard.report("SPOT_CHECK_FAILED", "MEDIUM", `Không nhìn camera phụ khi được yêu cầu (${ok}/${total} khung hình)`, { frames_ok: ok, frames_total: total });
        }
        spotTimer.current = window.setTimeout(() => void run(), (8 + Math.random() * 10) * 60_000);
      }, 1000);
    };
    spotTimer.current = window.setTimeout(() => void run(), (6 + Math.random() * 8) * 60_000);
  }, [guard]);

  const begin = useCallback(
    async (attemptId: number, cfg?: Partial<MonitoringConfig> | null) => {
      if (cfg) cfgRef.current = cfg;
      setEnded(null);
      setPaused(false);
      setWarning(null);
      setRestoreError(null);
      putAiLocks({});
      aiLockAt.current = {};
      active.current = true;
      const live = await client.start(attemptId); // false => REST fallback
      const media = getLobbyMedia();
      const camTrack = media.camera?.getVideoTracks()[0];
      precheckedCameraId.current = camTrack?.getSettings().deviceId ?? getPreferredCamera();
      client.setState({ camera: !!media.camera, screen: !!media.screen });
      setCameraStream(media.camera);
      watchTracks();
      window.clearInterval(loadTimer.current);
      const sample = () =>
        void systemLoad()
          .then((l) => {
            client.setState({ cpu: l.cpu, ram: l.ram });
            setClipLoad(l.cpu);
          })
          .catch(() => undefined);
      sample();
      loadTimer.current = window.setInterval(sample, 5000);
      if (cfgRef.current?.violation_clips && live) {
        // clips only serve AI violations, so the camera is buffered only when the AI face check is on
        startClipRecorder({ camera: !!media.camera && !!cfgRef.current.ai_face_check, screen: !!media.screen, phone: (cfgRef.current.extra_camera ?? "off") !== "off" });
        diag(`clips: recorder camera=${!!media.camera} screen=${!!media.screen}`);
      } else {
        diag(`clips: recorder off (violation_clips=${!!cfgRef.current?.violation_clips} realtime=${live})`);
      }
      startFrameCache();

      const lk = live ? client.livekit : null;
      diag(`livekit: realtime=${live ? "up" : "down(REST fallback)"} credentials=${lk ? "yes" : "no"} camera=${!!media.camera} screen=${!!media.screen}`);
      if (lk && (media.camera || media.screen)) {
        try {
          const pub = new LiveKitPublisher(setMediaState);
          await pub.connect(lk);
          if (media.camera) await pub.publish("camera", media.camera);
          // exams saved before the option existed have no record_audio: it follows the microphone then
          if (cfgRef.current?.record_audio ?? cfgRef.current?.require_mic) {
            try {
              const mic = media.mic?.active ? media.mic : await openMic();
              setLobbyMedia({ mic });
              await pub.publishMic(mic);
              diag("livekit: microphone published (recorded)");
            } catch (err) {
              diag(`livekit: microphone not available: ${err instanceof Error ? err.message : String(err)}`);
            }
          }
          if (media.screen) {
            await pub.publish("screen", media.screen);
            await pub.publishAudio(media.screen);
            diag(`livekit: system sound ${media.screen.getAudioTracks().length ? "published (recorded)" : "not captured by the screen share"}`);
          }
          publisher.current = pub;
        } catch (err) {
          console.warn("[runtime] LiveKit publish failed (exam continues, telemetry still flows):", err);
          diag(`livekit: publish failed (RTCPeerConnection ${typeof RTCPeerConnection === "undefined" ? "MISSING in this webview" : "available"}): ${err instanceof Error ? err.message : String(err)}`);
          setMediaState("disconnected");
        }
      }
      if (media.camera) void startVision(media.camera);
      void startPhone().then(scheduleSpotCheck);
      await guard.start(cfgRef.current);
      void syncProcesses();
    },
    [client, guard, putAiLocks, startPhone, scheduleSpotCheck, startVision, syncProcesses, watchTracks],
  );

  const end = useCallback(async () => {
    active.current = false;
    window.clearInterval(loadTimer.current);
    window.clearTimeout(spotTimer.current);
    window.clearInterval(spotTick.current);
    setSpot(null);
    await phoneFeed.current?.stop();
    phoneFeed.current = null;
    phoneEverLive.current = false;
    offTracks.current.forEach((f) => f());
    offTracks.current = [];
    vision.current?.stop();
    vision.current = null;
    setBlurred(false);
    putAiLocks({});
    badSince.current = goodSince.current = null;
    await guard.stop();
    await client.stop();
    await publisher.current?.disconnect();
    publisher.current = null;
    stopClipRecorder();
    releaseEvidence();
    releaseLobbyMedia();
    setCameraStream(null);
    setCamera("none");
    setScreen("none");
    setSample(null);
  }, [client, guard, putAiLocks]);

  /** Re-open the camera after it was lost (needs the student's click for the permission prompt). */
  const restoreCamera = useCallback(async () => {
    setRestoreError(null);
    try {
      stopStream(getLobbyMedia().camera);
      const s = await openCamera(precheckedCameraId.current);
      const label = s.getVideoTracks()[0]?.label ?? "";
      if ((cfgRef.current?.block_virtual_camera ?? true) && !bypass("camera") && isVirtualCamera(label)) {
        stopStream(s);
        guard.report("VIRTUAL_CAMERA", "HIGH", `Bật lại camera bằng camera ảo: ${label}`, { label });
        setRestoreError(translate("rt.camera.virtual", { name: label }));
        return;
      }
      const newDeviceId = s.getVideoTracks()[0]?.getSettings().deviceId ?? null;
      if (precheckedCameraId.current && newDeviceId && newDeviceId !== precheckedCameraId.current) {
        guard.report("CAMERA_TAMPERED", "HIGH", "Thay đổi thiết bị camera chính khác với camera đã kiểm tra ở đầu giờ (precheck)", {
          expected_device_id: precheckedCameraId.current,
          actual_device_id: newDeviceId,
        });
      }
      setLobbyMedia({ camera: s });
      setCameraStream(s);
      await publisher.current?.publish("camera", s).catch(() => {});
      client.setState({ camera: true });
      watchTracks();
      void startVision(s);
    } catch (e) {
      setRestoreError(failureText(explain(e)));
    }
  }, [client, guard, startVision, watchTracks]);

  const restoreScreen = useCallback(async () => {
    setRestoreError(null);
    try {
      stopStream(getLobbyMedia().screen);
      const s = await openScreen();
      setLobbyMedia({ screen: s });
      await publisher.current?.publish("screen", s).catch(() => {});
      await publisher.current?.publishAudio(s);
      client.setState({ screen: true });
      watchTracks();
    } catch (e) {
      setRestoreError(failureText(explain(e)));
    }
  }, [client, watchTracks]);

  // --- the exam content is covered while the candidate is not facing the screen (no violation: the tracker reports separately) ---
  useEffect(() => {
    if (!sample || !active.current) return;
    const now = Date.now();
    const away = sample.faces === 0 || (sample.faces === 1 && isLookingAway(sample));
    if (away) {
      goodSince.current = null;
      badSince.current ??= now;
      if (now - badSince.current >= BLUR_AFTER_MS) setBlurred(true);
    } else {
      badSince.current = null;
      goodSince.current ??= now;
      if (now - goodSince.current >= UNBLUR_AFTER_MS) setBlurred(false);
    }
  }, [sample]);

  // --- an AI lock that is not refreshed any more lets go by itself: a dead agent must never leave a candidate stuck ---
  const aiLocked = Object.keys(aiLocks).length > 0;
  useEffect(() => {
    if (!aiLocked) return;
    const t = window.setInterval(() => {
      const now = Date.now();
      const prev = aiLocksRef.current;
      const stale = (Object.keys(prev) as AiLockSource[]).filter((s) => now - prev[s]!.refreshed > AI_LOCK_STALE_MS);
      if (stale.length === 0) return;
      const next = { ...prev };
      for (const s of stale) {
        client.emit("log", { msg: "ai_lock_expired", source: s, labels: prev[s]!.labels });
        diag(`ai lock: expired for ${s} (no refresh for ${AI_LOCK_STALE_MS / 1000} s)`);
        delete next[s];
      }
      putAiLocks(next);
    }, 5000);
    return () => window.clearInterval(t);
  }, [aiLocked, client, putAiLocks]);
  useEffect(() => {
    if (ended) putAiLocks({});
  }, [ended, putAiLocks]);
  const aiLock = useMemo(() => {
    const labels = [...new Set(Object.values(aiLocks).flatMap((l) => l?.labels ?? []))];
    return aiLocked ? { labels } : null;
  }, [aiLocks, aiLocked]);

  // --- connection loss: after 5 minutes the candidate is absent (the server closes the attempt as well) ------
  // If offline >= 15 seconds and then connection recovers, require going through Precheck (ExamLobby) again
  // so camera, screen, face, and phone camera are re-verified before resuming.
  useEffect(() => {
    const t = window.setInterval(() => {
      if (!active.current) return;
      const down = !navigator.onLine || status === "degraded";
      setOfflineFor((s) => {
        const next = down ? s + 1 : 0;
        if (next >= 15) setWasOffline(true);
        if (!down && s >= 15) setRecheckNeeded(true);
        return next;
      });
    }, 1000);
    return () => window.clearInterval(t);
  }, [status]);
  // the server refused this window's session key (machine restarted, another window or machine took over)
  const [sessionStale, setSessionStale] = useState(false);
  useEffect(() => {
    const on = () => {
      setSessionStale(true);
      setRecheckNeeded(true);
    };
    window.addEventListener(PRECHECK_EVENT, on);
    return () => window.removeEventListener(PRECHECK_EVENT, on);
  }, []);
  useEffect(() => {
    if (offlineFor === 0 && wasOffline && status === "live") {
      setWasOffline(false);
      setRecheckNeeded(true);
    }
  }, [offlineFor, wasOffline, status]);
  useEffect(() => {
    if (offlineFor >= OFFLINE_LIMIT_S) setEnded("absent");
  }, [offlineFor]);

  // --- Alt+F4 / X on the exam window: Rust emits instead of closing -----------------------------------------
  useEffect(() => {
    const un = getCurrentWindow().listen("exam://close-requested", () => setCloseRequested(true));
    return () => void un.then((f) => f());
  }, []);

  // a window that goes away mid-exam must not leave the camera light on
  useEffect(() => {
    const stop = () => releaseLobbyMedia();
    window.addEventListener("pagehide", stop);
    return () => {
      window.removeEventListener("pagehide", stop);
      stop();
    };
  }, []);

  const needPhone = cfgRef.current?.extra_camera === "required";
  const blocker =
    recheckNeeded && active.current
      ? ({
          kind: "recheck",
          text: sessionStale ? "rt.blocker.sessionStale" : "rt.blocker.reconnected",
        } as const)
      : needCamera && camera === "lost"
        ? ({ kind: "camera", text: "rt.blocker.camera" } as const)
        : needScreen && screen === "lost"
          ? ({ kind: "screen", text: "rt.blocker.screen" } as const)
          : needPhone && (phoneState === "lost" || phoneIssue !== null) && active.current
            ? ({
                kind: "phone",
                text: phoneState === "lost" ? "rt.blocker.phoneLost" : phoneIssue!,
              } as const)
            : null;

  const triggerRecheck = useCallback(async () => {
    setRecheckNeeded(false);
    setWasOffline(false);
    const s = getSession();
    if (s) {
      savePendingExam({
        id: s.exam.id,
        title: s.exam.title,
        code: s.exam.code,
        type: s.exam.type ?? "QUIZ",
        resuming: true,
      });
    }
    await end();
    window.location.reload();
  }, [end]);

  return {
    guard,
    status,
    mediaState,
    warning,
    dismissWarning: () => setWarning(null),
    chatIn,
    paused,
    ended,
    begin,
    end,
    setQuestion: (n: number) => client.setState({ question: n }),
    camera,
    screen,
    cameraStream,
    sample,
    visionError,
    blurred,
    /** a prohibited object is in view (the AI agent says so): the paper is covered, the clock keeps running */
    aiLock,
    /** the face is not the enrolled one: covered until verified again */
    idLock: { on: idLock, busy: idBusy, error: idError, verify: verifyIdentityNow },
    needs: { camera: Boolean(config?.ai_face_check), mic: Boolean(config?.require_mic), screen: Boolean(config?.require_screen), phone: (config?.extra_camera ?? "off") !== "off" },
    blocker,
    phone: {
      state: phoneState,
      stream: phoneStream,
      issue: phoneIssue,
      qr: phoneQr,
      verifying: phoneVerifying,
      verifyLayout: verifyPhoneInExam,
      issueNewQr: () => void startPhone(true),
    },
    spot,
    restoreCamera,
    restoreScreen,
    triggerRecheck,
    restoreError,
    offlineFor,
    closeRequested,
    dismissClose: () => setCloseRequested(false),
  };
}

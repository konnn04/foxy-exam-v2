import { formatTime } from "../lib/datetime";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, Camera, Clock, Cpu, Eye, Lock, Mic, Monitor, MonitorUp, QrCode, ScanFace, ShieldAlert, ShieldCheck, Smartphone, WifiOff } from "lucide-react";
import { Button, cx } from "./ui";
import { DevPanel } from "./DevPanel";
import { ChatPanel } from "./ChatPanel";
import { lockdownOn } from "../lib/examGuard";
import { activeBypasses } from "../lib/dev";
import { OFFLINE_LIMIT_S, type useExamRuntime } from "../lib/examRuntime";
import { translate as t, useI18n } from "../lib/i18n";

type Runtime = ReturnType<typeof useExamRuntime>;

export function formatCountdown(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => n.toString().padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}

/**
 * Shared frame of the exam windows: lockdown banner with live status chips, header (title, clock, submit),
 * the content, the monitoring panel (camera preview, attention, devices, violations) and the blocking overlays
 * (lost camera / screen share, banned app, offline, paused). Closing the window asks first.
 */
export function ExamShell({
  title,
  subtitle,
  remainingSeconds,
  headerExtra,
  submitLabel,
  onSubmit,
  submitDisabled,
  runtime,
  onLeave,
  toolbar,
  children,
  panelExtra,
}: {
  title: string;
  subtitle: string;
  remainingSeconds: number | null;
  headerExtra?: ReactNode;
  submitLabel?: string;
  onSubmit: () => void;
  submitDisabled?: boolean;
  runtime: Runtime;
  /** Leave the room WITHOUT submitting (the attempt stays open for 5 minutes). */
  onLeave: () => Promise<void> | void;
  toolbar?: ReactNode;
  children: ReactNode;
  panelExtra?: ReactNode;
}) {
  useI18n(); // re-render on a language change (texts below use the global translate)
  const { guard, warning, paused, status, mediaState, blocker, offlineFor } = runtime;
  const low = remainingSeconds !== null && remainingSeconds < 300;
  const offline = offlineFor >= 10; // ignore short hiccups
  const aiLocked = !!runtime.aiLock;
  useEffect(() => {
    // the covered paper must not keep the keyboard: an answer box that had focus stops taking input
    if (aiLocked && document.activeElement instanceof HTMLElement) document.activeElement.blur();
  }, [aiLocked]);

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-app text-fg">
      <div className="flex h-7 shrink-0 items-center gap-2 bg-[#5c1a12] px-4 text-[11px] text-white">
        <Lock size={12} />
        <span className="font-semibold uppercase tracking-wide">{t("shell.mode")}{lockdownOn() ? t("shell.locked") : t("shell.unlocked")}</span>
        <span className="text-white/70">{t("shell.rules")}</span>
        <span className="ml-auto flex items-center gap-3 font-mono text-[10px]">
          <Chip ok={guard.active} label={guard.active ? t("shell.chip.monitoring") : t("shell.chip.notMonitoring")} />
          {runtime.needs.camera && <Chip ok={runtime.camera !== "lost"} off={runtime.camera === "none"} label={t("shell.chip.camera")} />}
          {runtime.needs.screen && <Chip ok={runtime.screen !== "lost"} off={runtime.screen === "none"} label={t("shell.chip.screen")} />}
          <Chip ok={status === "live" || status === "off"} warn={status === "degraded"} label={t(status === "live" ? "shell.chip.realtime" : status === "degraded" ? "shell.chip.degraded" : status === "connecting" ? "shell.chip.connecting" : "shell.chip.rest")} />
          {mediaState === "connected" && <Chip ok label={t("shell.chip.streaming")} />}
          {activeBypasses().length > 0 && <span className="text-[#ffd479]">DEV bypass: {activeBypasses().join(",")}</span>}
        </span>
      </div>

      <header className="flex shrink-0 items-center gap-4 border-b border-line bg-surface px-5 py-2.5">
        <div className="min-w-0">
          <h1 className="truncate text-sm font-semibold text-fg">{title}</h1>
          <p className="truncate text-[11px] text-muted">{subtitle}</p>
        </div>
        <div className="ml-auto flex items-center gap-2.5">
          {headerExtra}
          <span
            className={cx(
              "flex h-8 items-center gap-1.5 rounded-lg border px-3 font-mono text-[15px] font-semibold tabular-nums",
              low ? "live-dot border-danger/50 bg-danger-soft text-danger" : "border-line bg-surface-2 text-fg",
            )}
          >
            <Clock size={14} /> {remainingSeconds !== null ? formatCountdown(remainingSeconds) : "--:--"}
          </span>
          <Button variant="danger" size="md" className="h-8" onClick={onSubmit} disabled={submitDisabled}>
            {submitLabel ?? t("shell.submit")}
          </Button>
        </div>
      </header>

      {warning && (
        <div className="flex shrink-0 items-start gap-3 border-b border-warning/50 bg-warning-soft px-5 py-2.5 text-sm">
          <ShieldAlert size={16} className="mt-0.5 shrink-0 text-warning" />
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-warning">{t("shell.warnTitle")}</p>
            <p className="whitespace-pre-wrap text-fg">{warning.message}</p>
          </div>
          <Button size="sm" onClick={runtime.dismissWarning}>
            {t("shell.understood")}
          </Button>
        </div>
      )}
      {offline && offlineFor < OFFLINE_LIMIT_S && (
        <div className="flex shrink-0 items-center gap-2 border-b border-danger/50 bg-danger-soft px-5 py-2 text-xs text-danger">
          <WifiOff size={14} /> {t("shell.offline", { elapsed: formatCountdown(offlineFor), limit: OFFLINE_LIMIT_S / 60, left: formatCountdown(OFFLINE_LIMIT_S - offlineFor) })}
        </div>
      )}

      {toolbar}

      <div className="flex min-h-0 flex-1">
        <div className="relative flex min-w-0 flex-1 flex-col">
          <ChatPanel incoming={runtime.chatIn} />
          <div
            className={cx("flex min-h-0 flex-1 flex-col", (runtime.blurred || runtime.aiLock || runtime.idLock.on) && "pointer-events-none select-none")}
            aria-hidden={runtime.blurred || !!runtime.aiLock || runtime.idLock.on || undefined}
            inert={!!runtime.aiLock || runtime.idLock.on || undefined}
          >
            {children}
          </div>
          {runtime.blurred && (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-app">
              <Eye size={32} className="text-accent" />
              <p className="text-sm font-medium text-fg">{t("shell.lookAtScreen")}</p>
            </div>
          )}
          {runtime.aiLock && (
            <Overlay z={22} icon={<ShieldAlert size={28} className="text-danger" />} title={t("shell.aiLockTitle")}>
              {t("shell.aiLockText", { labels: runtime.aiLock.labels.map(objectName).join(", ") })}
              <p className="mt-3 text-[11px] text-subtle">{t("shell.aiLockHint")}</p>
            </Overlay>
          )}
          {runtime.idLock.on && (
            <Overlay z={24} icon={<ScanFace size={28} className="text-danger" />} title={t("shell.idLockTitle")}>
              {t("shell.idLockText")}
              <div className="mt-4 flex flex-col items-center gap-2.5">
                <Button variant="primary" loading={runtime.idLock.busy} onClick={() => void runtime.idLock.verify()}>
                  {t("shell.idLockButton")}
                </Button>
                {runtime.idLock.error && <span className="text-danger">{runtime.idLock.error}</span>}
                <span className="text-[11px] text-subtle">{t("shell.idLockHint")}</span>
              </div>
            </Overlay>
          )}
          {paused && (
            <Overlay z={30} icon={<Clock size={28} className="text-warning" />} title={t("shell.pausedTitle")}>
              {t("shell.pausedText")}
            </Overlay>
          )}
          {blocker && (
            <Overlay
              z={25}
              icon={
                blocker.kind === "camera" ? (
                  <Camera size={28} className="text-danger" />
                ) : blocker.kind === "phone" ? (
                  <Smartphone size={28} className="text-danger" />
                ) : blocker.kind === "recheck" ? (
                  <ShieldAlert size={28} className="text-warning" />
                ) : (
                  <MonitorUp size={28} className="text-danger" />
                )
              }
              title={blocker.kind === "recheck" ? t("shell.recheckTitle") : t("shell.lockedTitle")}
            >
              {t(blocker.text)}
              <div className="mt-4 flex flex-col items-center gap-2.5">
                {blocker.kind === "recheck" ? (
                  <Button variant="primary" onClick={() => void runtime.triggerRecheck()}>
                    {t("shell.recheckButton")}
                  </Button>
                ) : blocker.kind === "phone" ? (
                  <>
                    {runtime.phone.qr && (
                      <div className="flex flex-col items-center gap-1.5 rounded-xl border border-line bg-surface-2 p-3">
                        <img src={runtime.phone.qr} alt={t("shell.phoneQrAlt")} className="h-[140px] w-[140px] rounded-md bg-white p-1" />
                        <span className="text-[11px] text-muted">{t("shell.phoneQrHint")}</span>
                      </div>
                    )}
                    <div className="flex flex-wrap justify-center gap-2">
                      {runtime.phone.state === "live" && (
                        <Button variant="primary" loading={runtime.phone.verifying} onClick={() => void runtime.phone.verifyLayout()}>
                          {t("shell.phoneCheck")}
                        </Button>
                      )}
                      <Button icon={<QrCode size={13} />} onClick={runtime.phone.issueNewQr}>
                        {runtime.phone.qr ? t("shell.phoneNewQr") : t("shell.phoneShowQr")}
                      </Button>
                    </div>
                  </>
                ) : (
                  <Button variant="primary" onClick={() => void (blocker.kind === "camera" ? runtime.restoreCamera() : runtime.restoreScreen())}>
                    {blocker.kind === "camera" ? t("shell.cameraOn") : t("shell.screenShare")}
                  </Button>
                )}
                {runtime.restoreError && <span className="text-danger">{runtime.restoreError}</span>}
                <span className="text-[11px] text-subtle">{t("shell.logged")}</span>
              </div>
            </Overlay>
          )}
          {runtime.spot && (
            <div className="absolute inset-0 z-[28] flex items-center justify-center bg-app">
              <div className="w-full max-w-sm rounded-2xl border border-accent/40 bg-surface p-6 text-center shadow-2xl">
                <Smartphone size={30} className="mx-auto text-accent" />
                <h3 className="mt-3 text-base font-semibold text-fg">{t("shell.spotTitle")}</h3>
                <p className="mt-1.5 text-xs leading-relaxed text-muted">{t("shell.spotText")}</p>
                <p className="mt-4 font-mono text-4xl font-semibold tabular-nums text-accent">{runtime.spot.left}</p>
              </div>
            </div>
          )}
          {guard.blockReason && (
            <Overlay z={20} icon={<ShieldAlert size={28} className="text-danger" />} title={t("shell.lockedTitle")}>
              {guard.blockReason}
              <p className="mt-3 text-[11px] text-subtle">{t("shell.autoReopen")}</p>
            </Overlay>
          )}
        </div>
        <GuardPanel runtime={runtime}>{panelExtra}</GuardPanel>
      </div>

      <footer className="flex h-7 shrink-0 items-center gap-4 border-t border-line bg-surface-2 px-4 text-[11px] text-muted">
        <span className={cx("flex items-center gap-1", guard.violations.length > 0 && "text-danger")}>
          <AlertTriangle size={12} /> {t("shell.footer.violations", { n: guard.violations.length })}
        </span>
        <span className={cx("flex items-center gap-1", guard.displays > 1 && !guard.multiMonitorOk && "text-danger")}>
          <Monitor size={12} /> {t("shell.footer.displays", { n: guard.displays })}
        </span>
        {runtime.needs.camera && (
          <span className="flex items-center gap-1">
            <Camera size={12} /> {t("shell.footer.cameras", { n: guard.cameras })}
          </span>
        )}
        {runtime.needs.mic && (
          <span className="flex items-center gap-1">
            <Mic size={12} /> {t("shell.footer.mics", { n: guard.microphones })}
          </span>
        )}
        <span className={cx("flex items-center gap-1", guard.bannedRunning.length > 0 && "text-danger")}>
          <Cpu size={12} /> {t("shell.footer.processes")}
        </span>
        <span className="ml-auto">Foxy Exam</span>
      </footer>

      {runtime.closeRequested && <ExitDialog onStay={runtime.dismissClose} onLeave={onLeave} />}
      <DevPanel />
    </div>
  );
}

/** The student's own list shows the violation kind in the app language; the Vietnamese detail goes to the proctor. */
function violationLabel(type: string, fallback: string): string {
  const key = `violation.${type}`;
  const label = t(key);
  return label === key ? fallback : label;
}

/** A COCO class the AI reports ("cell phone") in the app language; an unknown one as it is. */
function objectName(label: string): string {
  const key = `object.${label.replace(/\s+/g, "_")}`;
  const name = t(key);
  return name === key ? label : name;
}

/** `**text**` -> bold. */
function bold(text: string): ReactNode[] {
  return text.split("**").map((part, i) => (i % 2 ? <b key={i} className="text-fg">{part}</b> : part));
}

function Chip({ ok, warn, off, label }: { ok: boolean; warn?: boolean; off?: boolean; label: string }) {
  const color = off ? "text-white/40" : warn ? "text-[#ffd479]" : ok ? "text-[#7ee2a0]" : "text-[#ff8a80]";
  return (
    <span className={cx("flex items-center gap-1.5", color)}>
      <span className={cx("h-1.5 w-1.5 rounded-full bg-current", ok && !off && !warn && "live-dot")} /> {label}
    </span>
  );
}

function Overlay({ icon, title, children, z }: { icon: ReactNode; title: string; children: ReactNode; z: number }) {
  return (
    <div className="absolute inset-0 flex items-center justify-center bg-app" style={{ zIndex: z }}>
      <div className="max-w-md rounded-2xl border border-line bg-surface p-6 text-center text-xs text-muted shadow-xl">
        <div className="flex justify-center">{icon}</div>
        <p className="mt-3 text-sm font-semibold text-fg">{title}</p>
        <div className="mt-1">{children}</div>
      </div>
    </div>
  );
}

/** Closing the window = leaving the room: 5 seconds before the button works, so it cannot be hit by accident. */
function ExitDialog({ onStay, onLeave }: { onStay: () => void; onLeave: () => Promise<void> | void }) {
  const [left, setLeft] = useState(5);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (left <= 0) return;
    const t = window.setTimeout(() => setLeft((n) => n - 1), 1000);
    return () => window.clearTimeout(t);
  }, [left]);
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 p-4">
      <div className="w-full max-w-md rounded-2xl border border-danger/40 bg-surface p-6 shadow-2xl">
        <div className="flex items-center gap-2 text-danger">
          <AlertTriangle size={18} />
          <h3 className="text-base font-semibold text-fg">{t("shell.exit.title")}</h3>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-muted">
          {bold(t("shell.exit.text"))}
        </p>
        <div className="mt-6 flex justify-end gap-2">
          <Button variant="primary" onClick={onStay} disabled={busy}>
            {t("shell.exit.stay")}
          </Button>
          <Button
            variant="danger"
            disabled={left > 0 || busy}
            loading={busy}
            onClick={async () => {
              setBusy(true);
              await onLeave();
            }}
          >
            {left > 0 ? t("shell.exit.leaveIn", { s: left }) : t("shell.exit.leave")}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** The second camera: the phone, watched live. Shown whenever the exam uses it, with its state. */
function PhonePreview({ runtime }: { runtime: Runtime }) {
  const ref = useRef<HTMLVideoElement>(null);
  const { state, stream } = runtime.phone;
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream;
  }, [stream]);
  if (!runtime.needs.phone) return null;
  const live = state === "live" && !!stream;
  return (
    <div className="mx-3 mt-3 overflow-hidden rounded-lg border border-line bg-black">
      <div className="relative">
        <video ref={ref} autoPlay muted playsInline className={cx("aspect-video w-full object-cover", !live && "opacity-30")} />
        <span className={cx("absolute left-1.5 top-1.5 flex items-center gap-1 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-semibold", live ? "text-white" : "text-[#ff8a80]")}>
          <Smartphone size={10} /> {t(live ? "shell.phone.live" : state === "connecting" ? "shell.phone.connecting" : "shell.phone.lost")}
        </span>
        {!live && <span className="absolute inset-0 flex items-center justify-center px-3 text-center text-[10px] text-white/80">{t("shell.phone.reopen")}</span>}
      </div>
    </div>
  );
}

function CameraPreview({ runtime }: { runtime: Runtime }) {
  const ref = useRef<HTMLVideoElement>(null);
  const { cameraStream, camera, sample, visionError } = runtime;
  useEffect(() => {
    if (ref.current) ref.current.srcObject = cameraStream;
  }, [cameraStream]);

  if (!runtime.needs.camera) return null;
  const att = sample?.attention;
  return (
    <div className="mx-3 mt-3 overflow-hidden rounded-lg border border-line bg-black">
      <div className="relative">
        <video ref={ref} autoPlay muted playsInline className="aspect-[4/3] w-full -scale-x-100 object-cover" />
        <span className={cx("absolute left-1.5 top-1.5 flex items-center gap-1 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-semibold", camera === "lost" ? "text-[#ff8a80]" : "text-white")}>
          <span className={cx("h-1.5 w-1.5 rounded-full", camera === "lost" ? "bg-danger" : "live-dot bg-danger")} /> {camera === "lost" ? t("shell.cam.lost") : "LIVE"}
        </span>
        {sample && sample.faces !== 1 && (
          <span className="absolute inset-x-0 bottom-0 bg-danger/80 px-2 py-0.5 text-center text-[10px] font-semibold text-white">
            {sample.faces === 0 ? t("shell.cam.noFace") : t("shell.cam.faces", { n: sample.faces })}
          </span>
        )}
      </div>
      <div className="flex items-center gap-2 bg-surface-2 px-2.5 py-1.5 text-[10px] text-muted">
        <Eye size={11} />
        {att !== undefined ? (
          <>
            <span>{t("shell.cam.attention")}</span>
            <span className="h-1 flex-1 overflow-hidden rounded-full bg-surface-3">
              <span className={cx("block h-full rounded-full", att >= 60 ? "bg-success" : att >= 30 ? "bg-warning" : "bg-danger")} style={{ width: `${att}%` }} />
            </span>
            <span className="font-mono">{att}%</span>
            <span className="font-mono text-subtle">{sample?.delegate}</span>
          </>
        ) : (
          <span title={visionError ?? undefined}>{visionError ? t("shell.cam.visionOff", { why: visionError.slice(0, 60) }) : t("shell.cam.visionStarting")}</span>
        )}
      </div>
    </div>
  );
}

function GuardPanel({ runtime, children }: { runtime: Runtime; children?: ReactNode }) {
  const guard = runtime.guard;
  const row = (ok: boolean, icon: ReactNode, label: string, value: string) => (
    <div
      className={cx(
        "flex items-center gap-2 rounded-lg border px-3 py-2 text-xs",
        ok ? "border-line bg-surface-2 text-fg" : "border-danger/40 bg-danger-soft text-danger",
      )}
    >
      {icon}
      <span className="flex-1">{label}</span>
      <span className="font-mono text-[11px] text-muted">{value}</span>
    </div>
  );

  return (
    <aside className="flex w-[260px] shrink-0 flex-col border-l border-line bg-surface">
      <p className="flex items-center gap-1.5 border-b border-line px-4 py-2.5 text-[10px] font-semibold uppercase tracking-wider text-muted">
        <span className="h-1.5 w-1.5 rounded-full bg-danger live-dot" /> {t("shell.panel.title")}
      </p>
      <CameraPreview runtime={runtime} />
      <PhonePreview runtime={runtime} />
      <div className="space-y-1.5 p-3">
        {row(guard.displays <= 1 || guard.multiMonitorOk, <Monitor size={13} />, t("shell.panel.displays"), `${guard.displays}`)}
        {runtime.needs.camera && row(guard.cameras > 0 || runtime.camera !== "none", <Camera size={13} />, t("shell.panel.camera"), runtime.camera === "lost" ? t("shell.panel.cameraLost") : `${Math.max(guard.cameras, runtime.camera === "ok" ? 1 : 0)}`)}
        {runtime.needs.mic && row(guard.microphones > 0, <Mic size={13} />, t("shell.panel.mic"), `${guard.microphones}`)}
        {row(guard.bannedRunning.length === 0, <Cpu size={13} />, t("shell.panel.banned"), `${guard.bannedRunning.length}`)}
      </div>
      {children}
      <div className="flex min-h-0 flex-1 flex-col border-t border-line">
        <p className="flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-fg">
          <ShieldCheck size={13} className={guard.violations.length ? "text-danger" : "text-success"} /> {t("shell.panel.violations")}
          <span className="ml-auto rounded-full bg-surface-3 px-1.5 text-[10px] text-muted">{guard.violations.length}</span>
        </p>
        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
          {guard.violations.length === 0 ? (
            <p className="py-6 text-center text-[11px] text-subtle">{t("shell.panel.none")}</p>
          ) : (
            <ul className="space-y-1.5">
              {guard.violations.map((v) => (
                <li key={v.id} className="rounded-lg border border-line bg-surface-2 px-2.5 py-1.5">
                  <p className="text-[11px] leading-snug text-fg">{violationLabel(v.type, v.message)}</p>
                  <p className="mt-0.5 font-mono text-[10px] text-subtle">
                    {formatTime(v.t, true)} · {v.type}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </aside>
  );
}

export function ConfirmModal({
  title,
  children,
  confirmLabel,
  onConfirm,
  onCancel,
  busy,
}: {
  title: string;
  children: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  busy?: boolean;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="w-full max-w-md rounded-2xl border border-line bg-surface p-6 shadow-2xl">
        <h3 className="text-base font-semibold text-fg">{title}</h3>
        <div className="mt-2 text-xs leading-relaxed text-muted">{children}</div>
        <div className="mt-6 flex justify-end gap-2">
          <Button onClick={onCancel} disabled={busy}>
            {t("shell.exit.stay")}
          </Button>
          <Button variant="primary" onClick={onConfirm} loading={busy}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

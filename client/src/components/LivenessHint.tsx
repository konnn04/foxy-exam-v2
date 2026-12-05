import { ArrowLeft, ArrowRight } from "lucide-react";
import { BLINKS_NEEDED, type LivenessStep } from "../lib/vision-core";
import { translate as t } from "../lib/i18n";
import { cx } from "./ui";

export interface LivenessCue {
  step: LivenessStep;
  /** 1-based number of the step in the challenge */
  n: number;
  blinks: number;
  turned: boolean;
}

/** An eye that keeps blinking: the lid closes and opens over it. */
function BlinkingEye() {
  return (
    <svg viewBox="0 0 64 40" className="h-10 w-16" aria-hidden>
      <path d="M2 20 Q32 -6 62 20 Q32 46 2 20 Z" fill="white" stroke="currentColor" strokeWidth="3" />
      <circle cx="32" cy="20" r="9" fill="currentColor" />
      <circle cx="35" cy="17" r="2.5" fill="white" />
      <path className="foxy-lid" d="M2 20 Q32 -6 62 20 Q32 46 2 20 Z" fill="#f2c4a0" stroke="currentColor" strokeWidth="3" />
    </svg>
  );
}

/** A face turning to one side and back. */
function TurningHead() {
  return (
    <svg viewBox="0 0 64 48" className="h-11 w-16" aria-hidden>
      <g className="foxy-head">
        <ellipse cx="32" cy="26" rx="16" ry="19" fill="white" stroke="currentColor" strokeWidth="3" />
        <circle cx="26" cy="22" r="2.5" fill="currentColor" />
        <circle cx="38" cy="22" r="2.5" fill="currentColor" />
        <path d="M32 24 L29 31 L34 31" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round" />
        <path d="M27 37 Q32 40 37 37" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
      </g>
    </svg>
  );
}

/** What to do now in the presence check, drawn over the camera preview: an animated cue, the instruction and the progress. */
export function LivenessHint({ cue }: { cue: LivenessCue }) {
  const blink = cue.step === "blink";
  return (
    <>
      {!blink && !cue.turned && (
        <>
          <ArrowLeft size={34} className="foxy-nudge-left pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-white drop-shadow" aria-hidden />
          <ArrowRight size={34} className="foxy-nudge-right pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-white drop-shadow" aria-hidden />
        </>
      )}
      <div className="pointer-events-none absolute inset-x-3 bottom-3 flex items-center gap-3 rounded-xl bg-black/70 px-3 py-2 text-white backdrop-blur-sm" role="status" aria-live="polite">
        <span className="shrink-0 rounded-lg bg-white px-1 text-zinc-900">{blink ? <BlinkingEye /> : <TurningHead />}</span>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] text-white/70">{t("lobby.liveness.stepShort", { n: cue.n })}</p>
          <p className="text-sm font-semibold leading-snug">
            {blink ? t("lobby.liveness.blink") : cue.turned ? t("lobby.liveness.turnBack") : t("lobby.liveness.turn")}
          </p>
        </div>
        {blink && (
          <span className="flex shrink-0 gap-1.5" aria-label={t("lobby.liveness.blinkCount", { n: cue.blinks, total: BLINKS_NEEDED })}>
            {Array.from({ length: BLINKS_NEEDED }, (_, i) => (
              <span key={i} className={cx("size-3 rounded-full border-2 border-white transition-colors", i < cue.blinks && "bg-success border-success")} />
            ))}
          </span>
        )}
      </div>
    </>
  );
}

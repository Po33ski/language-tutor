import type { LessonSession } from "@/hooks/use-lesson";
import type { LiveListening } from "@/hooks/use-live-listening";

export type RingState = "muted" | "listening" | "thinking" | "speaking" | "unavailable" | "idle";

export function ringState(
  session: LessonSession,
  listening: LiveListening,
  muted: boolean,
): RingState {
  if (session.speaker.playing) return "speaking";
  if (session.ending || listening.transcribing > 0 || session.draft !== null) return "thinking";
  if (listening.status === "unavailable") return "unavailable";
  if (muted) return "muted";
  return listening.listening ? "listening" : "idle";
}

/**
 * The one large thing on the screen: green while the learner speaks (it swells with
 * their voice), pale green with a shrinking arc while their answer waits to be sent,
 * black with spreading rings while the tutor speaks, a turning arc while the tutor
 * thinks.
 */
export function VoiceRing({
  levelRef,
  state,
  answer,
}: {
  levelRef: React.RefObject<HTMLDivElement | null>;
  state: RingState;
  answer: "hearing" | "waiting" | null;
}) {
  const disk =
    state === "speaking"
      ? "bg-ink"
      : answer === "hearing"
        ? "bg-fern"
        : answer === "waiting"
          ? "bg-fern-soft"
          : state === "unavailable"
            ? "bg-surface ring-2 ring-danger"
            : state === "muted"
              ? "bg-surface opacity-60"
              : "bg-surface";
  return (
    <div
      ref={levelRef}
      className="relative flex size-36 shrink-0 items-center justify-center sm:size-52"
      aria-hidden
    >
      {state === "speaking" ? (
        <>
          <span className="absolute inset-0 rounded-full border-2 border-ink motion-safe:animate-[voice-ripple_1.8s_ease-out_infinite]" />
          <span className="absolute inset-0 rounded-full border-2 border-ink motion-safe:animate-[voice-ripple_1.8s_ease-out_0.9s_infinite]" />
        </>
      ) : null}
      {/* Swells with the speech probability the detector hears, frame by frame. */}
      <div
        className={`absolute inset-0 rounded-full bg-fern/25 transition-[transform,opacity] duration-100 [transform:scale(calc(1+var(--level,0)*0.22))] motion-reduce:[transform:none] ${
          state === "listening" ? "opacity-100" : "opacity-0"
        }`}
      />
      <div className={`relative size-full rounded-full transition-colors duration-300 ${disk}`} />
      {/* Shrinks to nothing until the answer is sent. */}
      {state === "listening" && answer === "waiting" ? (
        <svg viewBox="0 0 100 100" className="absolute inset-0 size-full -rotate-90">
          <circle
            cx="50"
            cy="50"
            r="48"
            fill="none"
            stroke="var(--fern)"
            strokeWidth="3"
            pathLength="100"
            strokeDasharray="100"
            className="[stroke-dashoffset:calc((1-var(--wait,1))*100px)]"
          />
        </svg>
      ) : null}
      {state === "thinking" ? (
        <svg
          viewBox="0 0 100 100"
          className="absolute inset-0 size-full motion-safe:animate-spin [animation-duration:1.6s]"
        >
          <circle
            cx="50"
            cy="50"
            r="48"
            fill="none"
            stroke="var(--ink)"
            strokeWidth="2"
            strokeLinecap="round"
            strokeDasharray="60 242"
          />
        </svg>
      ) : null}
    </div>
  );
}

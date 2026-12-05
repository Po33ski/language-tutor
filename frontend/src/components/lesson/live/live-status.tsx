import type { LessonSession } from "@/hooks/use-lesson";
import type { LiveListening } from "@/hooks/use-live-listening";
import { ANSWER_PAUSES } from "@/lib/answer-pause";

/** What is happening now, in one line, with a hint below it. */
export function LiveStatus({
  session,
  listening,
  muted,
  pause,
  onPauseChange,
}: {
  session: LessonSession;
  listening: LiveListening;
  muted: boolean;
  /** Seconds of silence after which an answer is sent. */
  pause: number;
  onPauseChange: (seconds: number) => void;
}) {
  const { speaker, draft, ending, queuedAnswers } = session;
  let title: string;
  let detail: React.ReactNode = null;
  let problem = false;

  if (ending) {
    title = "Writing your lesson summary…";
  } else if (listening.status === "unavailable") {
    title = "The microphone is not available";
    detail = "Allow it in your browser settings, or type your answers.";
    problem = true;
  } else if (speaker.playing) {
    title = "Tutor is speaking";
    detail = muted ? "Your microphone is off." : "Talk any time to interrupt.";
  } else if (listening.transcribing > 0 || (draft !== null && queuedAnswers === 0)) {
    title = "Thinking…";
  } else if (queuedAnswers > 0) {
    title = "Thinking…";
    detail = "Your last answer goes to the tutor next.";
  } else if (muted) {
    title = "Microphone off";
    detail = "Turn it on to answer, or type.";
  } else if (listening.problem) {
    title = "Say that again";
    detail = listening.problem;
    problem = true;
  } else if (listening.status === "starting" || !listening.listening) {
    title = "Getting the microphone ready…";
  } else if (listening.status === "hearing") {
    title = "Hearing you…";
  } else if (listening.status === "waiting") {
    title = "Take your time";
    detail = (
      <>
        {/* Counts every second: too much for a screen reader to read out. */}
        <span className="tabular-nums" aria-hidden>
          Sending in {listening.secondsLeft} s. Keep talking to add more.
        </span>
        <span className="sr-only">Keep talking to add more.</span>
      </>
    );
  } else {
    title = "Listening";
    detail = (
      <>
        Pause for <PauseSelect value={pause} onChange={onPauseChange} /> to send.
      </>
    );
  }

  return (
    <div className="flex flex-col items-center gap-1 text-center" aria-live="polite">
      <p className={`text-[17px] font-bold ${problem ? "text-danger" : ""}`}>{title}</p>
      <p className="min-h-5 text-sm text-muted">{detail}</p>
    </div>
  );
}

function PauseSelect({
  value,
  onChange,
}: {
  value: number;
  onChange: (seconds: number) => void;
}) {
  return (
    <select
      value={value}
      onChange={(event) => onChange(Number(event.target.value))}
      aria-label="Silence before your answer is sent, in this lesson"
      className="cursor-pointer appearance-none rounded-sm bg-transparent font-semibold text-ink underline decoration-line decoration-2 underline-offset-4 hover:decoration-ink"
    >
      {ANSWER_PAUSES.map((seconds) => (
        <option key={seconds} value={seconds}>
          {seconds} s
        </option>
      ))}
    </select>
  );
}

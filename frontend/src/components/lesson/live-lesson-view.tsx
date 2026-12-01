"use client";

import { useEffect, useRef, useState } from "react";

import {
  CaptionsIcon,
  CheckIcon,
  KeyboardIcon,
  MicIcon,
  MicOffIcon,
  SendIcon,
} from "@/components/icons";
import {
  EndLessonDialog,
  LessonHeader,
  LessonNotes,
  TimeUpNotice,
  useNotesSheet,
} from "@/components/lesson/lesson-chrome";
import { buttonPrimary, errorText } from "@/components/ui";
import type { LessonSession } from "@/hooks/use-lesson";
import { useLiveListening, type LiveListening } from "@/hooks/use-live-listening";
import { ANSWER_PAUSES, DEFAULT_ANSWER_PAUSE } from "@/lib/answer-pause";
import { setLiveCaptions, useLiveCaptions } from "@/lib/voice-settings";

type AudioReady = { context: AudioContext; running: boolean } | null;

/**
 * A live lesson: a spoken conversation without buttons to press. The microphone listens,
 * an answer is sent after a long pause (or with "Send now"), and talking over the tutor
 * interrupts it.
 */
export function LiveLessonView({ session }: { session: LessonSession }) {
  const audio = useAudioContext();
  return (
    <LiveFrame session={session}>
      {audio?.running ? (
        <LiveConversation session={session} audioContext={audio.context} />
      ) : (
        <StartPrompt
          ready={audio !== null}
          onStart={() => {
            void audio?.context.resume();
            // A reloaded page could not play the tutor's last words; say them again.
            const last = session.messages.at(-1);
            if (last?.role === "assistant") session.speaker.speak(last.content);
          }}
        />
      )}
    </LiveFrame>
  );
}

/**
 * One audio context for the lesson's microphone. Browsers start it only after the
 * learner interacted with the page: coming from "Start lesson" counts, a reload does not,
 * and then the learner taps once to start.
 */
function useAudioContext(): AudioReady {
  const [audio, setAudio] = useState<AudioReady>(null);

  useEffect(() => {
    const context = new AudioContext();
    let closed = false;
    const sync = () => {
      if (!closed) setAudio({ context, running: context.state === "running" });
    };
    context.addEventListener("statechange", sync);
    context.resume().then(sync, sync);
    // A resume that needs a tap never settles; show the prompt meanwhile.
    const timer = window.setTimeout(sync, 400);
    return () => {
      closed = true;
      window.clearTimeout(timer);
      context.removeEventListener("statechange", sync);
      void context.close();
    };
  }, []);

  return audio;
}

function LiveConversation({
  session,
  audioContext,
}: {
  session: LessonSession;
  audioContext: AudioContext;
}) {
  const { lesson, isActive, draft, ending, speaker } = session;
  const [muted, setMuted] = useState(false);
  const [typing, setTyping] = useState(false);
  // Changed in the status line, for this lesson only; the profile has the lasting one.
  const [changedPause, setChangedPause] = useState<number | null>(null);
  const pause = changedPause ?? lesson?.answer_pause_seconds ?? DEFAULT_ANSWER_PAUSE;
  const captions = useLiveCaptions();
  const levelRef = useRef<HTMLDivElement>(null);

  const listening = useLiveListening({
    audioContext,
    enabled: isActive && !ending,
    muted,
    pauseMs: pause * 1000,
    tutorSpeaking: speaker.playing,
    onSpeech: speaker.stop,
    onSend: session.send,
    levelRef,
  });

  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col items-center gap-6 overflow-y-auto px-5 pb-4 pt-8 sm:pt-16">
        <VoiceRing
          levelRef={levelRef}
          state={ringState(session, listening, muted)}
          answer={
            listening.answering ? (listening.status === "waiting" ? "waiting" : "hearing") : null
          }
        />
        <LiveStatus
          session={session}
          listening={listening}
          muted={muted}
          pause={pause}
          onPauseChange={setChangedPause}
        />
        {captions ? <Captions session={session} /> : null}
        <LatestCorrection session={session} />
      </div>

      <div className="mx-auto flex w-full max-w-xl flex-col gap-3 px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        {listening.answering ? (
          <button
            type="button"
            className={`${buttonPrimary} self-center`}
            onClick={listening.sendNow}
          >
            Send now
            <SendIcon className="size-4" />
          </button>
        ) : null}
        {session.error ? (
          <p className={`${errorText} text-center`} role="alert">
            {session.error}
          </p>
        ) : null}
        {isActive && session.timeUp && draft === null && !ending ? (
          <TimeUpNotice
            text="Time's up. Say one last thing to hear the tutor's goodbye, or end the lesson now."
            onEndNow={() => void session.finishLesson()}
          />
        ) : null}
        {typing ? (
          <TypedAnswer
            onSend={(text) => {
              speaker.stop();
              session.send(text);
            }}
            onClose={() => setTyping(false)}
          />
        ) : null}
        <div className="flex items-center justify-center gap-6 pt-1">
          <RoundToggle
            label="Type"
            pressed={typing}
            onClick={() => setTyping((open) => !open)}
            icon={<KeyboardIcon />}
          />
          <button
            type="button"
            onClick={() => setMuted((value) => !value)}
            aria-pressed={muted}
            aria-label={muted ? "Turn the microphone on" : "Mute the microphone"}
            className={`inline-flex size-16 items-center justify-center rounded-full transition-colors ${
              muted ? "border-2 border-ink text-ink" : "bg-fern text-paper hover:opacity-90"
            }`}
          >
            {muted ? <MicOffIcon className="size-6" /> : <MicIcon className="size-6" />}
          </button>
          <RoundToggle
            label="Captions"
            pressed={captions}
            onClick={() => setLiveCaptions(!captions)}
            icon={<CaptionsIcon />}
          />
        </div>
      </div>
    </>
  );
}

/** Header, notes and the end dialog around the live conversation. */
function LiveFrame({ session, children }: { session: LessonSession; children: React.ReactNode }) {
  const notes = useNotesSheet(session);
  const [confirmingEnd, setConfirmingEnd] = useState(false);
  return (
    <main className="flex h-dvh flex-col">
      <LessonHeader session={session} notes={notes} onEnd={() => setConfirmingEnd(true)} />
      <div className="mx-auto grid min-h-0 w-full max-w-6xl flex-1 lg:grid-cols-[minmax(0,1fr)_360px]">
        <section className="flex min-h-0 flex-col" aria-busy={session.draft !== null}>
          {children}
        </section>
        <LessonNotes session={session} notes={notes} />
      </div>
      <EndLessonDialog
        open={confirmingEnd}
        answering={session.draft !== null}
        onCancel={() => setConfirmingEnd(false)}
        onConfirm={() => {
          setConfirmingEnd(false);
          session.end();
        }}
      />
    </main>
  );
}

function StartPrompt({ ready, onStart }: { ready: boolean; onStart: () => void }) {
  return (
    <div className="m-auto flex max-w-sm flex-col items-center gap-5 px-6 text-center">
      <div className="size-36 rounded-full bg-surface sm:size-52" aria-hidden />
      <p className="text-[17px] text-muted">
        {ready ? "Your browser needs a tap before the tutor can hear you." : "Getting ready…"}
      </p>
      {ready ? (
        <button type="button" className={buttonPrimary} onClick={onStart}>
          Start talking
        </button>
      ) : null}
    </div>
  );
}

type RingState = "muted" | "listening" | "thinking" | "speaking" | "unavailable" | "idle";

function ringState(session: LessonSession, listening: LiveListening, muted: boolean): RingState {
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
function VoiceRing({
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

function LiveStatus({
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

/** What was just said: the learner's last answer and the tutor's reply. */
function Captions({ session }: { session: LessonSession }) {
  const { messages, draft } = session;
  const last = messages.at(-1);
  const lastAnswer = messages.findLast((message) => message.role === "user");
  const tutorText = draft ? draft : last?.role === "assistant" ? last.content : null;

  return (
    <div className="flex w-full max-w-xl flex-col items-center gap-3 text-center">
      {lastAnswer ? (
        <p className="text-[15px] text-muted">
          <span className="font-semibold text-ink">You: </span>
          {lastAnswer.content}
        </p>
      ) : null}
      {tutorText ? (
        <p className="text-[21px] leading-[1.45] tracking-[-0.005em] sm:text-2xl">{tutorText}</p>
      ) : null}
    </div>
  );
}

/** The newest correction, on small screens (wide ones show the notes column). */
function LatestCorrection({ session }: { session: LessonSession }) {
  const mistake = session.mistakes.at(-1);
  if (!mistake) return null;
  return (
    <div className="flex max-w-xl flex-col items-center gap-0.5 rounded-2xl bg-fern-soft px-4 py-2.5 text-center lg:hidden">
      <span className="text-sm text-muted line-through decoration-muted/70">
        {mistake.original}
      </span>
      <span className="flex items-start gap-1.5 text-[15px] font-semibold text-fern">
        <CheckIcon className="mt-[3px] size-4 shrink-0" />
        {mistake.corrected}
      </span>
    </div>
  );
}

function TypedAnswer({
  onSend,
  onClose,
}: {
  onSend: (text: string) => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState("");
  const text = value.trim();
  return (
    <form
      className="flex items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!text) return;
        onSend(text);
        setValue("");
      }}
    >
      <input
        className="min-h-12 min-w-0 flex-1 rounded-[24px] border border-line bg-paper px-4 text-base outline-none placeholder:text-muted/80 focus:border-fern focus:ring-3 focus:ring-fern/15"
        value={value}
        maxLength={4000}
        aria-label="Your answer"
        placeholder="Type your answer"
        autoFocus
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") onClose();
        }}
      />
      <button
        type="submit"
        className="inline-flex size-12 shrink-0 items-center justify-center rounded-full bg-ink text-paper transition-opacity hover:opacity-80 disabled:cursor-not-allowed disabled:opacity-25"
        disabled={!text}
        aria-label="Send"
      >
        <SendIcon />
      </button>
    </form>
  );
}

function RoundToggle({
  label,
  pressed,
  onClick,
  icon,
}: {
  label: string;
  pressed: boolean;
  onClick: () => void;
  icon: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={pressed}
      aria-label={label}
      title={label}
      className={`inline-flex size-12 items-center justify-center rounded-full transition-colors ${
        pressed ? "bg-ink text-paper" : "bg-surface text-ink hover:bg-line"
      }`}
    >
      {icon}
    </button>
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

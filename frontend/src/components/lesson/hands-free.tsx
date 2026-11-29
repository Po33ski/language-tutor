"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { useHandsFree } from "@/hooks/use-hands-free";
import { api } from "@/lib/api/client";
import {
  HANDS_FREE_PAUSES,
  setHandsFreePause,
  useHandsFreePause,
  type HandsFreePause,
} from "@/lib/voice-settings";

/** Turns hands-free mode on and off. */
export function HandsFreeSwitch({
  on,
  disabled,
  onToggle,
}: {
  on: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      disabled={disabled}
      onClick={onToggle}
      title="Talk without pressing Speak: your answer is sent when you pause"
      className="inline-flex min-h-9 shrink-0 items-center gap-2.5 rounded-full py-1 pl-3 pr-1.5 text-sm font-semibold transition-colors hover:bg-surface disabled:cursor-not-allowed disabled:opacity-40"
    >
      Hands-free
      <span
        className={`flex h-6 w-10 items-center rounded-full border p-0.5 transition-colors ${
          on ? "border-fern bg-fern" : "border-muted/60"
        }`}
        aria-hidden
      >
        <span
          className={`size-[18px] rounded-full transition-transform motion-reduce:transition-none ${
            on ? "translate-x-4 bg-paper" : "bg-muted"
          }`}
        />
      </span>
    </button>
  );
}

interface HandsFreeStatusProps {
  audioContext: AudioContext;
  /** The lesson takes answers now (it is loaded and not being summarized). */
  canAnswer: boolean;
  tutorAnswering: boolean;
  tutorSpeaking: boolean;
  /** Spoken answers waiting until the tutor finishes its reply. */
  queuedAnswers: number;
  /** The learner started talking, e.g. to stop the tutor's voice. */
  onSpeech: () => void;
  onSend: (content: string) => void;
}

/**
 * Listens while mounted and says what is happening. Finished answers are transcribed one
 * at a time, so they reach the tutor in the order they were spoken.
 */
export function HandsFreeStatus({
  audioContext,
  canAnswer,
  tutorAnswering,
  tutorSpeaking,
  queuedAnswers,
  onSpeech,
  onSend,
}: HandsFreeStatusProps) {
  const pause = useHandsFreePause();
  const visible = usePageVisible();
  const levelRef = useRef<HTMLSpanElement>(null);
  const [transcribing, setTranscribing] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  // The latest `onSend`: an answer is sent after its transcription, a render or two later.
  const onSendRef = useRef(onSend);
  useEffect(() => {
    onSendRef.current = onSend;
  });

  function handleAnswer(audio: Blob) {
    setProblem(null);
    setTranscribing((count) => count + 1);
    queueRef.current = queueRef.current.then(async () => {
      try {
        const text = await api.transcribe(audio);
        // No words: a noise the detector took for speech, not worth a message.
        if (text) onSendRef.current(text);
      } catch {
        setProblem("That answer could not be understood. Please say it again.");
      } finally {
        setTranscribing((count) => count - 1);
      }
    });
  }

  // Not listening in a hidden tab: the learner may be talking to someone else.
  const active = canAnswer && visible;
  const status = useHandsFree({
    audioContext,
    active,
    pauseMs: pause,
    tutorSpeaking,
    onSpeech: () => {
      setProblem(null);
      onSpeech();
    },
    onAnswer: handleAnswer,
    levelRef,
  });

  const listening = active && (status === "listening" || status === "hearing");
  let message: React.ReactNode;
  let isProblem = false;
  if (status === "unavailable") {
    message = "The microphone is not available. Allow it in your browser settings.";
    isProblem = true;
  } else if (!active) {
    message = "Paused.";
  } else if (status === "starting") {
    message = "Getting the microphone ready…";
  } else if (status === "hearing") {
    message = "Hearing you…";
  } else if (transcribing > 0) {
    message = "Sending your answer…";
  } else if (problem) {
    message = problem;
    isProblem = true;
  } else if (queuedAnswers > 0) {
    message = "Your answer goes to the tutor when it finishes.";
  } else if (tutorSpeaking) {
    message = "Talk any time to interrupt.";
  } else if (tutorAnswering) {
    message = "The tutor is answering…";
  } else {
    message = (
      <>
        Listening. Pause for <PauseSelect value={pause} /> to send.
      </>
    );
  }

  return (
    <div className="flex min-w-0 items-center gap-3 pl-1">
      <span className="relative flex size-3 shrink-0 items-center justify-center" aria-hidden>
        {/* Grows with the speech the detector hears, so the learner sees it is listening. */}
        <span
          ref={levelRef}
          className={`absolute inset-0 rounded-full bg-fern/30 transition-[transform,opacity] duration-100 [transform:scale(calc(1+var(--level,0)*0.9))] motion-reduce:[transform:none] ${
            listening ? "opacity-100" : "opacity-0"
          }`}
        />
        <span
          className={`relative size-2.5 rounded-full ${
            isProblem ? "bg-danger" : status === "hearing" && active ? "bg-fern" : "bg-muted"
          }`}
        />
      </span>
      <p
        className={`min-w-0 text-sm leading-snug ${isProblem ? "text-danger" : "text-muted"}`}
        aria-live="polite"
      >
        {message}
      </p>
    </div>
  );
}

function PauseSelect({ value }: { value: HandsFreePause }) {
  return (
    <select
      value={value}
      onChange={(event) => setHandsFreePause(Number(event.target.value) as HandsFreePause)}
      aria-label="Silence before your answer is sent"
      className="cursor-pointer appearance-none rounded-sm bg-transparent font-semibold text-ink underline decoration-line decoration-2 underline-offset-4 hover:decoration-ink"
    >
      {HANDS_FREE_PAUSES.map((pause) => (
        <option key={pause} value={pause}>
          {pause / 1000} s
        </option>
      ))}
    </select>
  );
}

function subscribeToVisibility(onChange: () => void) {
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}

function usePageVisible(): boolean {
  return useSyncExternalStore(
    subscribeToVisibility,
    () => document.visibilityState === "visible",
    () => true,
  );
}

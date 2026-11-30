"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";

import { useHandsFree, type ListeningStatus } from "@/hooks/use-hands-free";
import { api } from "@/lib/api/client";
import { useHandsFreePause, type HandsFreePause } from "@/lib/voice-settings";

interface LiveListeningOptions {
  audioContext: AudioContext;
  /** The lesson takes answers and the learner has not muted the microphone. */
  enabled: boolean;
  /** The tutor's voice is playing: speech must be clearer to count. */
  tutorSpeaking: boolean;
  /** The learner started talking, e.g. to stop the tutor's voice. */
  onSpeech: () => void;
  onSend: (content: string) => void;
  /** Gets the detector's speech probability as the CSS variable `--level`. */
  levelRef: RefObject<HTMLElement | null>;
}

export interface LiveListening {
  status: ListeningStatus;
  /** Listening now: enabled, the tab is visible and the microphone is open. */
  listening: boolean;
  /** Answers being transcribed. */
  transcribing: number;
  /** The last answer could not be transcribed. */
  problem: string | null;
  pause: HandsFreePause;
}

/**
 * The microphone side of a live lesson: finds the learner's answers, transcribes them
 * one at a time (so they reach the tutor in the order they were spoken) and sends them.
 */
export function useLiveListening({
  audioContext,
  enabled,
  tutorSpeaking,
  onSpeech,
  onSend,
  levelRef,
}: LiveListeningOptions): LiveListening {
  const pause = useHandsFreePause();
  const visible = usePageVisible();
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
  const active = enabled && visible;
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

  return {
    status,
    listening: active && (status === "listening" || status === "hearing"),
    transcribing,
    problem,
    pause,
  };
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

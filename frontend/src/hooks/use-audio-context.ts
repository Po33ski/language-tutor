"use client";

import { useEffect, useState } from "react";

export type AudioReady = { context: AudioContext; running: boolean } | null;

/**
 * One audio context for the lesson's microphone. Browsers start it only after the
 * learner interacted with the page: coming from "Start lesson" counts, a reload does not,
 * and then the learner taps once to start.
 */
export function useAudioContext(): AudioReady {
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
      // A hidden page keeps its state: without this it would come back with the closed
      // context, and the speech detector would start on it.
      setAudio(null);
      void context.close();
    };
  }, []);

  return audio;
}

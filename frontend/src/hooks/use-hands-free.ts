"use client";

import type { MicVAD } from "@ricky0123/vad-web";
import { useEffect, useEffectEvent, useRef, useState, type RefObject } from "react";

/** Where the detector's files are served from (copied by scripts/copy-vad-assets.mjs). */
const ASSET_PATH = "/vad/";

// Thresholds on Silero's speech probability, judged every 32 ms frame. While the tutor's
// voice plays, speech must be clearer and longer to count, so what is left of the tutor's
// voice after the browser's echo cancellation is not taken for the learner interrupting.
const NORMAL = { positiveSpeechThreshold: 0.5, negativeSpeechThreshold: 0.35, minSpeechMs: 250 };
const STRICT = { positiveSpeechThreshold: 0.8, negativeSpeechThreshold: 0.6, minSpeechMs: 400 };

export type ListeningStatus = "starting" | "listening" | "hearing" | "unavailable";

interface HandsFreeOptions {
  /** Created in the click that turned hands-free on, so the browser lets it run. */
  audioContext: AudioContext;
  /** Listen now. While false the microphone is released. */
  active: boolean;
  /** Silence that ends an answer, in ms. */
  pauseMs: number;
  /** The tutor's voice is playing: detect speech more strictly. */
  tutorSpeaking: boolean;
  /** The learner started talking (clear speech, not a click or a cough). */
  onSpeech: () => void;
  /** One finished answer, as a 16 kHz mono WAV file. */
  onAnswer: (audio: Blob) => void;
  /** Gets each frame's speech probability (0–1) as the CSS variable `--level`. */
  levelRef: RefObject<HTMLElement | null>;
}

/**
 * Hands-free listening: finds where the learner starts and stops talking with the Silero
 * speech detector, which runs in the browser (ONNX Runtime, WebAssembly). Nothing is sent
 * anywhere until an answer is finished; then `onAnswer` gets its audio.
 */
export function useHandsFree({
  audioContext,
  active,
  pauseMs,
  tutorSpeaking,
  onSpeech,
  onAnswer,
  levelRef,
}: HandsFreeOptions): ListeningStatus {
  const [status, setStatus] = useState<ListeningStatus>("starting");
  const vadRef = useRef<MicVAD | null>(null);

  const options = useEffectEvent(() => ({
    redemptionMs: pauseMs,
    ...(tutorSpeaking ? STRICT : NORMAL),
  }));
  const speechStarted = useEffectEvent(() => {
    setStatus("hearing");
    onSpeech();
  });
  const answerFinished = useEffectEvent((audio: Blob) => {
    setStatus("listening");
    onAnswer(audio);
  });
  // Straight to the DOM: a re-render every 32 ms would be wasted work.
  const showLevel = useEffectEvent((probability: number) => {
    levelRef.current?.style.setProperty("--level", probability.toFixed(2));
  });

  useEffect(() => {
    if (!active) return;
    const levelElement = levelRef.current;
    let cancelled = false;
    let vad: MicVAD | null = null;
    let started: Promise<void> | null = null;

    void (async () => {
      try {
        // Loaded on first use only: the detector and its runtime are large.
        const { MicVAD, utils } = await import("@ricky0123/vad-web");
        const created = await MicVAD.new({
          model: "v6",
          baseAssetPath: ASSET_PATH,
          onnxWASMBasePath: ASSET_PATH,
          audioContext,
          startOnLoad: false,
          preSpeechPadMs: 400,
          ...options(),
          ortConfig: (ort) => {
            ort.env.logLevel = "error";
            // Threads need cross-origin isolation, which this site does not set up.
            ort.env.wasm.numThreads = 1;
          },
          onFrameProcessed: (probabilities) => showLevel(probabilities.isSpeech),
          onSpeechRealStart: () => speechStarted(),
          onVADMisfire: () => setStatus("listening"),
          onSpeechEnd: (audio) => {
            // 16-bit PCM: half the size of the library's default float WAV.
            const wav = utils.encodeWAV(audio, 1, 16000, 1, 16);
            answerFinished(new Blob([wav], { type: "audio/wav" }));
          },
        });
        if (cancelled) return;
        vad = created;
        started = created.start();
        await started;
        if (cancelled) return;
        created.setOptions(options()); // in case they changed while loading
        vadRef.current = created;
        setStatus("listening");
      } catch {
        if (!cancelled) setStatus("unavailable");
      }
    })();

    return () => {
      cancelled = true;
      vadRef.current = null;
      levelElement?.style.setProperty("--level", "0");
      // Wait for a start in progress, or the microphone it opens would stay on.
      void (async () => {
        if (!vad || !started) return;
        await started.catch(() => {});
        await vad.destroy().catch(() => {});
      })();
    };
  }, [active, audioContext, levelRef]);

  useEffect(() => {
    vadRef.current?.setOptions({ redemptionMs: pauseMs, ...(tutorSpeaking ? STRICT : NORMAL) });
  }, [pauseMs, tutorSpeaking]);

  return status;
}

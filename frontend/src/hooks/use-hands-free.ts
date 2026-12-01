"use client";

import type { MicVAD } from "@ricky0123/vad-web";
import { useCallback, useEffect, useEffectEvent, useRef, useState, type RefObject } from "react";

/** Where the detector's files are served from (copied by scripts/copy-vad-assets.mjs). */
const ASSET_PATH = "/vad/";

/** One frame the detector judges: 512 samples at 16 kHz. */
const FRAME_SAMPLES = 512;
const FRAME_MS = 32;

// Thresholds on Silero's speech probability, judged every frame. While the tutor's
// voice plays, speech must be clearer and longer to count, so what is left of the tutor's
// voice after the browser's echo cancellation is not taken for the learner interrupting.
const NORMAL = { positiveSpeechThreshold: 0.5, negativeSpeechThreshold: 0.35, minSpeechMs: 250 };
const STRICT = { positiveSpeechThreshold: 0.8, negativeSpeechThreshold: 0.6, minSpeechMs: 400 };

/** The silence that ends what was heard before it is clearly an answer, or while the
 * tutor's voice plays. Kept short: the detector adds up all speech-like frames until
 * such a silence, so with a long one a few clicks would add up to "the learner talks". */
const NOISE_PAUSE_MS = 1500;

/** Silence after which the learner sees the countdown. Gaps between words are shorter. */
const WAITING_AFTER_MS = 1000;

/** The silence kept at the end of an answer's audio; the rest is not worth uploading. */
const KEPT_SILENCE_MS = 1500;

/** With these the detector takes any frame for the silence that ends an answer. */
const END_NOW = { positiveSpeechThreshold: 2, negativeSpeechThreshold: 2, redemptionMs: 0 };

/** `hearing`: the learner is talking. `waiting`: they went quiet, the answer is not sent yet. */
export type ListeningStatus = "starting" | "listening" | "hearing" | "waiting" | "unavailable";

/** What the detector has heard since the last answer, counted in frames. */
interface HeardSpeech {
  speechFrames: number;
  /** Since the last speech frame. */
  silentFrames: number;
  /** Enough speech to be an answer, not a click or a cough. */
  isAnswer: boolean;
}

function nothingHeard(): HeardSpeech {
  return { speechFrames: 0, silentFrames: 0, isAnswer: false };
}

interface HandsFreeOptions {
  /** Created in the click that turned hands-free on, so the browser lets it run. */
  audioContext: AudioContext;
  /** Listen now. While false the microphone is released. When it turns false, what the
   * learner has said so far still counts as an answer; leaving the page drops it. */
  active: boolean;
  /** Silence that ends an answer, in ms. */
  pauseMs: number;
  /** The tutor's voice is playing: detect speech more strictly. */
  tutorSpeaking: boolean;
  /** The learner started talking (clear speech, not a click or a cough). */
  onSpeech: () => void;
  /** One finished answer, as a 16 kHz mono WAV file. */
  onAnswer: (audio: Blob) => void;
  /** Gets each frame's speech probability (0–1) as the CSS variable `--level`, and the
   * part of the countdown that is left (1–0) as `--wait`. */
  levelRef: RefObject<HTMLElement | null>;
}

interface HandsFree {
  status: ListeningStatus;
  /** While `waiting`: seconds until the answer is sent. */
  secondsLeft: number;
  /** Ends the current answer without waiting for the rest of the silence. */
  sendNow: () => void;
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
}: HandsFreeOptions): HandsFree {
  const [status, setStatus] = useState<ListeningStatus>("starting");
  const [secondsLeft, setSecondsLeft] = useState(0);
  const vadRef = useRef<MicVAD | null>(null);
  const answering = status === "hearing" || status === "waiting";

  const options = useEffectEvent(() => ({
    ...(tutorSpeaking ? STRICT : NORMAL),
    redemptionMs: answering && !tutorSpeaking ? pauseMs : NOISE_PAUSE_MS,
  }));
  const answerFinished = useEffectEvent((audio: Blob) => onAnswer(audio));
  const isActive = useEffectEvent(() => active);

  /** Follows the detector frame by frame, counting like it does, to show what it waits for. */
  const followFrame = useEffectEvent((heard: HeardSpeech, probability: number) => {
    // Straight to the DOM: a re-render every frame would be wasted work.
    const style = levelRef.current?.style;
    style?.setProperty("--level", probability.toFixed(2));

    const thresholds = tutorSpeaking ? STRICT : NORMAL;
    if (probability >= thresholds.positiveSpeechThreshold) {
      heard.speechFrames += 1;
      heard.silentFrames = 0;
      // Not the detector's own `onSpeechRealStart`: it compares for equality, so it never
      // fires when the thresholds change partway (the tutor stops as the learner starts).
      if (!heard.isAnswer && heard.speechFrames >= Math.floor(thresholds.minSpeechMs / FRAME_MS)) {
        heard.isAnswer = true;
        onSpeech();
      }
    } else if (probability < thresholds.negativeSpeechThreshold) {
      heard.silentFrames += 1;
    }
    if (!heard.isAnswer) return;

    const silentMs = heard.silentFrames * FRAME_MS;
    if (silentMs < WAITING_AFTER_MS || tutorSpeaking) {
      setStatus("hearing");
      return;
    }
    const leftMs = Math.max(0, pauseMs - silentMs);
    style?.setProperty("--wait", (leftMs / (pauseMs - WAITING_AFTER_MS)).toFixed(3));
    setStatus("waiting");
    setSecondsLeft(Math.ceil(leftMs / 1000));
  });

  useEffect(() => {
    if (!active) return;
    const levelElement = levelRef.current;
    let cancelled = false;
    let vad: MicVAD | null = null;
    let started: Promise<void> | null = null;
    let heard = nothingHeard();

    // The detector finished an answer, or what it heard was too short to be one.
    const segmentEnded = () => {
      heard = nothingHeard();
      if (cancelled) return;
      vad?.setOptions(options()); // undoes `END_NOW`
      setStatus("listening");
    };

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
          onFrameProcessed: (probabilities) => {
            if (!cancelled) followFrame(heard, probabilities.isSpeech);
          },
          onVADMisfire: segmentEnded,
          onSpeechEnd: (audio) => {
            const keptFrames = Math.floor(KEPT_SILENCE_MS / FRAME_MS);
            const extra = Math.max(0, heard.silentFrames - keptFrames) * FRAME_SAMPLES;
            const answer = audio.subarray(0, audio.length - extra);
            // 16-bit PCM: half the size of the library's default float WAV.
            const wav = utils.encodeWAV(answer, 1, 16000, 1, 16);
            segmentEnded();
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
      setStatus("starting");
      // Muted or in a hidden tab, `active` is false by now and an unfinished answer is
      // finished; it is still true when the page itself goes away.
      vad?.setOptions({ submitUserSpeechOnPause: !isActive() });
      // Wait for a start in progress, or the microphone it opens would stay on.
      void (async () => {
        if (!vad || !started) return;
        await started.catch(() => {});
        await vad.destroy().catch(() => {});
      })();
    };
  }, [active, audioContext, levelRef]);

  useEffect(() => {
    vadRef.current?.setOptions(options());
  }, [pauseMs, tutorSpeaking, answering]);

  const sendNow = useCallback(() => vadRef.current?.setOptions(END_NOW), []);

  return { status, secondsLeft, sendNow };
}

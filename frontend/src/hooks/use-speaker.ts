"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { api } from "@/lib/api/client";
import { speechChunks, splitSentences } from "@/lib/sentences";
import { markTutorAudioLocked, tutorAudio, unlockTutorAudio } from "@/lib/tutor-audio";

/** A reply read aloud while it is still being written, one sentence at a time. */
export interface SpeechStream {
  /** Queue one complete sentence. It plays after the sentences queued before it. */
  push: (sentence: string) => void;
  /** No more sentences. `text` is the whole reply; its message shows as playing. */
  finish: (text: string) => void;
}

/**
 * Plays text with the tutor's voice, sentence by sentence: the first sentence starts
 * playing as soon as it is synthesized, while the next ones are synthesized behind it.
 * Only one text plays at a time; starting another or calling `stop` cancels it.
 *
 * The browser may refuse to play without a tap (iOS Safari does when a lesson is opened
 * again without one; see `lib/tutor-audio.ts`). Then the part of the text that was not
 * heard is kept as `unheard`, and `playUnheard`, called from a tap, plays it.
 */
export function useSpeaker() {
  const [speakingText, setSpeakingText] = useState<string | null>(null);
  // True from the first clip of a text until that text has finished or was stopped,
  // including the short gaps while the next sentence is synthesized.
  const [playing, setPlaying] = useState(false);
  // What the browser refused to play because it wants a tap first.
  const [unheard, setUnheard] = useState<string | null>(null);
  // The clip this hook put on the shared audio element. Only that clip is ever paused
  // here, so a hidden lesson page never stops the voice of the one on screen.
  const urlRef = useRef<string | null>(null);
  // Ends the wait for the clip that is playing now (used by `stop`).
  const endClipRef = useRef<(() => void) | null>(null);
  // Incremented on every new text and on stop, so work for a cancelled text is dropped.
  const generationRef = useRef(0);

  const releaseClip = useCallback(() => {
    const url = urlRef.current;
    if (url) {
      const audio = tutorAudio();
      if (audio.src === url) audio.pause();
      URL.revokeObjectURL(url);
    }
    urlRef.current = null;
    endClipRef.current?.();
    endClipRef.current = null;
  }, []);

  const stop = useCallback(() => {
    generationRef.current += 1;
    releaseClip();
    setSpeakingText(null);
    setPlaying(false);
    setUnheard(null);
  }, [releaseClip]);

  /** Resolves when the clip ends or is stopped; rejects if the browser blocks playback. */
  const playClip = useCallback(
    async (blob: Blob) => {
      releaseClip();
      const audio = tutorAudio();
      const url = URL.createObjectURL(blob);
      urlRef.current = url;
      const ended = new Promise<void>((resolve) => {
        endClipRef.current = resolve;
        audio.onended = () => resolve();
        audio.onerror = () => resolve();
      });
      audio.src = url;
      await audio.play();
      setPlaying(true);
      await ended;
    },
    [releaseClip],
  );

  const startStream = useCallback((): SpeechStream => {
    stop();
    const generation = generationRef.current;
    const isCurrent = () => generation === generationRef.current;
    // Synthesis requests run one after another, so the server always works on the
    // earliest sentence first; playback follows in the same order.
    let synthesis: Promise<unknown> = Promise.resolve();
    let playback: Promise<void> = Promise.resolve();
    // Every sentence of this text, and the first one the browser refused to play.
    const sentences: string[] = [];
    let refusedAt: number | null = null;
    const keepUnheard = () => {
      if (refusedAt !== null) setUnheard(sentences.slice(refusedAt).join(" "));
    };

    /** Synthesizes and plays one piece of text after the pieces queued before it. */
    const queue = (piece: string) => {
      const index = sentences.push(piece) - 1;
      // Playback was refused: what comes next waits for the tap, unsynthesized.
      if (refusedAt !== null) {
        keepUnheard();
        return;
      }
      const clip = synthesis
        .then(() => (isCurrent() && refusedAt === null ? api.synthesizeSpeech(piece) : null))
        .catch(() => null); // a failed piece is skipped
      synthesis = clip;
      playback = playback.then(async () => {
        const blob = await clip;
        if (!blob || !isCurrent() || refusedAt !== null) return;
        try {
          await playClip(blob);
        } catch (error) {
          if (!isCurrent()) return; // stopped while starting
          releaseClip();
          if (error instanceof DOMException && error.name === "NotAllowedError") {
            // The browser wants a tap first. Keep the rest of the text for that tap.
            markTutorAudioLocked();
            refusedAt = index;
            setPlaying(false);
            keepUnheard();
          }
          // Anything else (a clip that cannot be decoded) skips this piece only.
        }
      });
    };

    return {
      push(sentence) {
        if (!isCurrent()) return;
        // An overlong "sentence" (no punctuation) would exceed the request limit.
        for (const chunk of speechChunks(sentence)) queue(chunk);
      },
      finish(text) {
        if (!isCurrent()) return;
        setSpeakingText(text);
        playback = playback.then(() => {
          if (isCurrent()) {
            releaseClip();
            setSpeakingText(null);
            setPlaying(false);
          }
        });
      },
    };
  }, [playClip, releaseClip, stop]);

  /** Reads a finished text aloud (e.g. the replay button). */
  const speak = useCallback(
    (text: string) => {
      const stream = startStream();
      for (const sentence of splitSentences(text)) stream.push(sentence);
      stream.finish(text);
    },
    [startStream],
  );

  /** Plays what the browser refused. Call it from a tap, which unlocks playback. */
  const playUnheard = useCallback(() => {
    if (unheard === null) return;
    unlockTutorAudio();
    speak(unheard);
  }, [unheard, speak]);

  useEffect(() => stop, [stop]);

  return { speak, startStream, stop, speakingText, playing, unheard, playUnheard };
}

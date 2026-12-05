"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { useSpeaker } from "@/hooks/use-speaker";
import { api, ApiError } from "@/lib/api/client";
import { streamTutorTurn } from "@/lib/api/stream";
import type { ChatMessage, Lesson, Mistake, VocabularyItem } from "@/lib/api/types";
import { takeSentences } from "@/lib/sentences";
import { useVoiceEnabled } from "@/lib/voice-settings";

// Lessons whose opening turn was already requested in this page session. Module-level so
// React's development double-mount does not start the lesson twice.
const kickoffRequested = new Set<string>();

/**
 * One lesson's state and actions, shared by the chat and the live view: loading, the
 * tutor's turns (streamed and read aloud), answers that wait for the current turn, the
 * clock and ending. Views only decide how it looks.
 */
export function useLesson(lessonId: string) {
  const [lesson, setLesson] = useState<Lesson | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [mistakes, setMistakes] = useState<Mistake[]>([]);
  const [vocabulary, setVocabulary] = useState<VocabularyItem[]>([]);
  // The tutor reply being streamed: "" while waiting for the first token, null when idle.
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ending, setEnding] = useState(false);
  // Set when the learner ends the lesson while the tutor is still answering. The server
  // does not end a lesson mid-turn, so the lesson ends as soon as that reply is finished.
  const endAfterTurnRef = useRef(false);
  // Notes (corrections + words) from before this page load, which are not news.
  const [loadedNotes, setLoadedNotes] = useState(0);
  // When the lesson's time runs out (this device's clock, from the server's count);
  // null for lessons without a planned length.
  const [deadline, setDeadline] = useState<number | null>(null);
  const [timeUp, setTimeUp] = useState(false);
  const voiceEnabled = useVoiceEnabled();
  const speaker = useSpeaker();
  const { startStream, stop: stopSpeaking } = speaker;
  // Set while a turn (or a run of turns) is in progress.
  const turnRunningRef = useRef(false);
  // Spoken answers that came while the tutor was answering; they go next, as one message.
  const queuedRef = useRef<string[]>([]);
  const [queuedAnswers, setQueuedAnswers] = useState(0);

  // Read through a ref so toggling the voice does not recreate `runTurn` (which would
  // re-run the lesson loading effect). A live lesson is always read aloud.
  const speakAloudRef = useRef(voiceEnabled);
  useEffect(() => {
    speakAloudRef.current = voiceEnabled || lesson?.mode === "live";
  }, [voiceEnabled, lesson?.mode]);

  const clearQueue = useCallback(() => {
    queuedRef.current = [];
    setQueuedAnswers(0);
  }, []);

  /** End the lesson and show its summary. Asking first is up to the caller. */
  const finishLesson = useCallback(async () => {
    setEnding(true);
    setError(null);
    try {
      setLesson(await api.endLesson(lessonId));
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "Could not end the lesson.");
    } finally {
      setEnding(false);
    }
  }, [lessonId]);

  /** One tutor reply. Resolves with true when it was the tutor's goodbye (time is over). */
  const streamReply = useCallback(
    async (content: string | null): Promise<boolean> => {
      setError(null);
      setDraft("");
      let reply = "";
      // Set when this reply is the tutor's closing message (the time is over).
      let closing = false;
      // Set when moderation stopped the learner's message.
      let blocked: string | null = null;
      // Read the reply aloud while it streams: each finished sentence is queued at once.
      const voice = speakAloudRef.current ? startStream() : null;
      let unspoken = "";
      try {
        await streamTutorTurn(lessonId, content, {
          onToken: (text) => {
            reply += text;
            setDraft(reply);
            if (voice) {
              const { sentences, rest } = takeSentences(unspoken + text);
              sentences.forEach(voice.push);
              unspoken = rest;
            }
          },
          onMistake: (mistake) => setMistakes((previous) => [...previous, mistake]),
          onVocabulary: (item) => setVocabulary((previous) => [...previous, item]),
          onTimeUp: () => {
            closing = true;
          },
          onBlocked: (message) => {
            blocked = message;
          },
        });
      } catch (caught) {
        setError(caught instanceof ApiError ? caught.message : "The tutor could not answer.");
      } finally {
        if (reply) setMessages((previous) => [...previous, { role: "assistant", content: reply }]);
        if (blocked !== null) {
          // The message was not sent: take its bubble back out and say why.
          setMessages((previous) => previous.slice(0, -1));
          setError(blocked);
        }
        setDraft(null);
        if (voice) {
          voice.push(unspoken);
          voice.finish(reply);
        }
      }
      return closing;
    },
    [lessonId, startStream],
  );

  /** A turn, then one more for any spoken answers that arrived during it. */
  const runTurn = useCallback(
    async (content: string | null) => {
      turnRunningRef.current = true;
      let next = content;
      try {
        for (;;) {
          const closing = await streamReply(next);
          // The tutor said goodbye, or the learner asked to end during this reply: end
          // the lesson now, so its summary appears.
          if (closing || endAfterTurnRef.current) {
            endAfterTurnRef.current = false;
            clearQueue();
            void finishLesson();
            return;
          }
          const queued = queuedRef.current.splice(0);
          if (queued.length === 0) return;
          setQueuedAnswers(0);
          const message = queued.join(" ");
          setMessages((previous) => [...previous, { role: "user", content: message }]);
          next = message;
        }
      } finally {
        turnRunningRef.current = false;
      }
    },
    [streamReply, finishLesson, clearQueue],
  );

  useEffect(() => {
    let cancelled = false;
    api
      .getLesson(lessonId)
      .then((detail) => {
        if (cancelled) return;
        setLesson(detail.lesson);
        setMessages(detail.messages);
        setMistakes(detail.mistakes);
        setVocabulary(detail.vocabulary);
        setLoadedNotes(detail.mistakes.length + detail.vocabulary.length);
        const timeLeft = detail.time_left_seconds;
        setDeadline(timeLeft == null ? null : Date.now() + timeLeft * 1000);
        setTimeUp(timeLeft === 0);
        const isNew = detail.messages.length === 0 && detail.lesson.status === "active";
        if (isNew && !kickoffRequested.has(lessonId)) {
          kickoffRequested.add(lessonId);
          // Set here too: the effect that keeps it in sync runs after this turn starts.
          if (detail.lesson.mode === "live") speakAloudRef.current = true;
          void runTurn(null);
        }
      })
      .catch(() => {
        if (!cancelled) setError("Could not load this lesson.");
      });
    return () => {
      cancelled = true;
    };
  }, [lessonId, runTurn]);

  const isActive = lesson?.status === "active";

  /** Send the learner's answer. One that comes while the tutor answers goes next. */
  function send(content: string) {
    // A spoken answer can arrive after the learner chose to end the lesson.
    if (ending || !isActive) return;
    if (turnRunningRef.current) {
      queuedRef.current.push(content);
      setQueuedAnswers(queuedRef.current.length);
      return;
    }
    setMessages((previous) => [...previous, { role: "user", content }]);
    void runTurn(content);
  }

  /** The learner confirmed ending. Mid-reply, the lesson ends when the reply is done. */
  function end() {
    stopSpeaking();
    clearQueue();
    if (draft !== null) {
      endAfterTurnRef.current = true;
      setEnding(true);
      return;
    }
    void finishLesson();
  }

  const handleTimeUp = useCallback(() => setTimeUp(true), []);

  return {
    lesson,
    isActive,
    messages,
    mistakes,
    vocabulary,
    loadedNotes,
    draft,
    error,
    ending,
    deadline,
    timeUp,
    queuedAnswers,
    speaker,
    send,
    end,
    finishLesson,
    handleTimeUp,
  };
}

export type LessonSession = ReturnType<typeof useLesson>;

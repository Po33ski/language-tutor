"use client";

import { useRef, useState } from "react";

import { CaptionsIcon, KeyboardIcon, MicIcon, MicOffIcon, SendIcon } from "@/components/icons";
import { TimeUpNotice, UnheardNotice } from "@/components/lesson/lesson-chrome";
import { Captions } from "@/components/lesson/live/captions";
import { LatestCorrection } from "@/components/lesson/live/latest-correction";
import { LiveStatus } from "@/components/lesson/live/live-status";
import { RoundToggle } from "@/components/lesson/live/round-toggle";
import { TypedAnswer } from "@/components/lesson/live/typed-answer";
import { ringState, VoiceRing } from "@/components/lesson/live/voice-ring";
import { buttonPrimary, errorText } from "@/components/ui";
import type { LessonSession } from "@/hooks/use-lesson";
import { useLiveListening } from "@/hooks/use-live-listening";
import { DEFAULT_ANSWER_PAUSE } from "@/lib/answer-pause";
import { setLiveCaptions, useLiveCaptions } from "@/lib/voice-settings";

/** The conversation itself, once the browser lets the microphone run. */
export function LiveConversation({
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
        {speaker.unheard !== null ? <UnheardNotice onPlay={speaker.playUnheard} /> : null}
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

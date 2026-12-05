"use client";

import { useState } from "react";

import { SpeakerIcon, SpeakerOffIcon } from "@/components/icons";
import {
  EndLessonDialog,
  LessonEndedNote,
  LessonHeader,
  LessonNotes,
  TimeUpNotice,
  UnheardNotice,
} from "@/components/lesson/lesson-chrome";
import { LessonSummaryCard } from "@/components/lesson/lesson-summary-card";
import { MessageComposer } from "@/components/lesson/message-composer";
import { MessageList } from "@/components/lesson/message-list";
import { errorText, iconButton } from "@/components/ui";
import type { LessonSession } from "@/hooks/use-lesson";
import { useNotesSheet } from "@/hooks/use-notes-sheet";
import { unlockTutorAudio } from "@/lib/tutor-audio";
import { setVoiceEnabled, useVoiceEnabled } from "@/lib/voice-settings";

/**
 * The chat: message bubbles, a composer with the Speak button, and the notes column.
 * Also shows every lesson that is over, live ones included, as its transcript.
 */
export function ClassicLessonView({ session }: { session: LessonSession }) {
  const { lesson, isActive, messages, draft, error, ending, timeUp, speaker } = session;
  const notes = useNotesSheet(session);
  const [confirmingEnd, setConfirmingEnd] = useState(false);
  const voiceEnabled = useVoiceEnabled();

  function toggleVoice() {
    if (voiceEnabled) speaker.stop();
    setVoiceEnabled(!voiceEnabled);
  }

  return (
    // Every tap or key press in the lesson lets the tutor's voice play (iOS Safari).
    <main
      className="flex h-dvh flex-col"
      onClickCapture={unlockTutorAudio}
      onKeyDownCapture={unlockTutorAudio}
    >
      <LessonHeader session={session} notes={notes} onEnd={() => setConfirmingEnd(true)}>
        <button
          type="button"
          className={`${iconButton} sm:w-auto sm:gap-2 sm:px-3.5 sm:text-[15px] sm:font-semibold`}
          onClick={toggleVoice}
          aria-pressed={voiceEnabled}
          aria-label={voiceEnabled ? "Voice on" : "Voice off"}
          title="Read the tutor's replies aloud"
        >
          {voiceEnabled ? <SpeakerIcon /> : <SpeakerOffIcon className="size-5 text-muted" />}
          <span className="hidden sm:inline">{voiceEnabled ? "Voice on" : "Voice off"}</span>
        </button>
      </LessonHeader>

      <div className="mx-auto grid min-h-0 w-full max-w-6xl flex-1 lg:grid-cols-[minmax(0,1fr)_360px]">
        <section className="flex min-h-0 flex-col" aria-busy={draft !== null}>
          <MessageList
            messages={messages}
            draft={draft}
            speakingText={speaker.speakingText}
            onPlay={speaker.speak}
            onStop={speaker.stop}
            scrollKey={`${ending}-${lesson?.status}`}
          >
            {ending ? (
              <p className="rounded-3xl bg-surface p-5 text-muted" role="status">
                Writing your lesson summary…
              </p>
            ) : lesson?.summary ? (
              <LessonSummaryCard summary={lesson.summary} />
            ) : null}
          </MessageList>
          {error ? (
            <p className={`${errorText} mx-auto w-full max-w-2xl px-4 pb-2 sm:px-6`} role="alert">
              {error}
            </p>
          ) : null}
          {speaker.unheard !== null ? (
            <div className="mx-auto w-full max-w-2xl px-3 pb-2 sm:px-6">
              <UnheardNotice onPlay={speaker.playUnheard} />
            </div>
          ) : null}
          {isActive && timeUp && draft === null && !ending ? (
            <div className="mx-auto w-full max-w-2xl px-3 pb-2 sm:px-6">
              <TimeUpNotice
                text="Time's up. Send one last answer to hear the tutor's goodbye, or end the lesson now."
                onEndNow={() => void session.finishLesson()}
              />
            </div>
          ) : null}
          {lesson && !isActive ? (
            <LessonEndedNote discarded={lesson.status === "discarded"} />
          ) : (
            <MessageComposer
              disabled={draft !== null || ending || !lesson}
              onSend={session.send}
              onRecordingStart={speaker.stop}
            />
          )}
        </section>
        <LessonNotes session={session} notes={notes} />
      </div>

      <EndLessonDialog
        open={confirmingEnd}
        answering={draft !== null}
        onCancel={() => setConfirmingEnd(false)}
        onConfirm={() => {
          setConfirmingEnd(false);
          session.end();
        }}
      />
    </main>
  );
}

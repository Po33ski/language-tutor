"use client";

import { useState } from "react";

import { EndLessonDialog, LessonHeader, LessonNotes } from "@/components/lesson/lesson-chrome";
import { LiveConversation } from "@/components/lesson/live/live-conversation";
import { buttonPrimary } from "@/components/ui";
import { useAudioContext } from "@/hooks/use-audio-context";
import type { LessonSession } from "@/hooks/use-lesson";
import { useNotesSheet } from "@/hooks/use-notes-sheet";
import { unlockTutorAudio } from "@/lib/tutor-audio";

/**
 * A live lesson: a spoken conversation without buttons to press. The microphone listens,
 * an answer is sent after a long pause (or with "Send now"), and talking over the tutor
 * interrupts it. Its parts are in `components/lesson/live/`.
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

/** Header, notes and the end dialog around the live conversation. */
function LiveFrame({ session, children }: { session: LessonSession; children: React.ReactNode }) {
  const notes = useNotesSheet(session);
  const [confirmingEnd, setConfirmingEnd] = useState(false);
  return (
    // Every tap or key press in the lesson lets the tutor's voice play (iOS Safari).
    <main
      className="flex h-dvh flex-col"
      onClickCapture={unlockTutorAudio}
      onKeyDownCapture={unlockTutorAudio}
    >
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

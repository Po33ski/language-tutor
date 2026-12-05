"use client";

import { useCallback, useState } from "react";

import type { LessonSession } from "@/hooks/use-lesson";

export type NotesSheet = ReturnType<typeof useNotesSheet>;

/** Which notes (corrections + words) the learner has seen in the notes sheet. */
export function useNotesSheet(session: LessonSession) {
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState(0);
  const count = session.mistakes.length + session.vocabulary.length;
  const close = useCallback(() => setOpen(false), []);
  return {
    open,
    count,
    // Notes from before this page load are not news.
    unseen: count > Math.max(seen, session.loadedNotes),
    show: () => {
      setSeen(count);
      setOpen(true);
    },
    close,
  };
}

"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { ChevronLeftIcon, CloseIcon, NotesIcon } from "@/components/icons";
import { FeedbackPanel } from "@/components/lesson/feedback-panel";
import { LessonTimer } from "@/components/lesson/lesson-timer";
import { buttonPrimary, buttonSecondary, iconButton } from "@/components/ui";
import type { LessonSession } from "@/hooks/use-lesson";

// The parts both lesson views share: the header, the notes sheet, the end dialog and the
// notes shown when a lesson is over.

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

export function LessonHeader({
  session,
  notes,
  onEnd,
  children,
}: {
  session: LessonSession;
  notes: ReturnType<typeof useNotesSheet>;
  /** Opens the end dialog. */
  onEnd: () => void;
  /** Extra buttons before the notes button. */
  children?: ReactNode;
}) {
  const { lesson, isActive, deadline, ending } = session;
  return (
    // relative: the timer's progress bar runs along the header's bottom edge.
    <header className="relative border-b border-line">
      <div className="mx-auto flex h-16 w-full max-w-6xl items-center gap-1 px-2 sm:gap-2 sm:px-4">
        <Link href="/" className={iconButton} aria-label="Back to your lessons">
          <ChevronLeftIcon />
        </Link>
        <div className="flex min-w-0 flex-1 flex-col">
          <h1 className="truncate text-[17px] font-bold leading-tight tracking-[-0.01em]">
            {lesson?.topic ?? "Lesson"}
          </h1>
          <p className="truncate text-sm text-muted">
            {lesson === null ? (
              " "
            ) : isActive && deadline !== null && lesson.duration_minutes ? (
              <LessonTimer
                deadline={deadline}
                durationMinutes={lesson.duration_minutes}
                onTimeUp={session.handleTimeUp}
              />
            ) : isActive ? (
              "Lesson in progress"
            ) : lesson.status === "summarized" ? (
              "Lesson completed"
            ) : (
              "Lesson ended"
            )}
          </p>
        </div>
        {children}
        <button
          type="button"
          className={`${iconButton} relative lg:hidden`}
          onClick={notes.show}
          aria-label={`Corrections and vocabulary (${notes.count})`}
        >
          <NotesIcon />
          {notes.unseen ? (
            <span className="absolute right-2 top-2 size-2.5 rounded-full bg-fern ring-2 ring-paper" />
          ) : null}
        </button>
        {isActive ? (
          <button
            type="button"
            className={`${buttonSecondary} min-h-10 px-3.5 text-sm sm:px-4`}
            onClick={onEnd}
            // Not disabled while the tutor answers: ending then waits for the reply.
            disabled={ending}
            aria-label={ending ? "Summarizing…" : "End lesson"}
          >
            {/* Short label on phones, so the lesson title keeps some room. */}
            {ending ? (
              "Summarizing…"
            ) : (
              <>
                <span className="sm:hidden" aria-hidden>
                  End
                </span>
                <span className="hidden sm:inline" aria-hidden>
                  End lesson
                </span>
              </>
            )}
          </button>
        ) : null}
      </div>
    </header>
  );
}

/** The feedback column on wide screens and the bottom sheet on small ones. */
export function LessonNotes({
  session,
  notes,
}: {
  session: LessonSession;
  notes: ReturnType<typeof useNotesSheet>;
}) {
  return (
    <>
      <aside className="hidden min-h-0 overflow-y-auto border-l border-line lg:block">
        <FeedbackPanel mistakes={session.mistakes} vocabulary={session.vocabulary} />
      </aside>
      <NotesSheet open={notes.open} onClose={notes.close}>
        <FeedbackPanel mistakes={session.mistakes} vocabulary={session.vocabulary} />
      </NotesSheet>
    </>
  );
}

/** Shown once the time is over and nobody is talking. */
export function TimeUpNotice({ onEndNow, text }: { onEndNow: () => void; text: string }) {
  return (
    <div className="flex flex-col gap-3 rounded-2xl bg-surface px-4 py-3 sm:flex-row sm:items-center">
      <p className="flex-1 text-left text-[15px]" role="status">
        {text}
      </p>
      <button
        type="button"
        className={`${buttonPrimary} min-h-10 shrink-0 px-4 text-sm`}
        onClick={onEndNow}
      >
        End lesson now
      </button>
    </div>
  );
}

/**
 * Asks before ending: a lesson cannot be continued once its summary is written.
 *
 * Our own dialog rather than `window.confirm`: browsers may block native dialogs (some
 * in-app browsers always do, Chrome after "prevent additional dialogs"), and a blocked
 * confirm returns false at once, so the button silently did nothing.
 */
export function EndLessonDialog({
  open,
  answering,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  answering: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      // Escape and the backdrop both mean "keep practicing".
      onClose={onCancel}
      onClick={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
      aria-labelledby="end-lesson-title"
      aria-describedby="end-lesson-text"
      className="mb-0 mt-auto w-full max-w-none rounded-t-3xl bg-paper text-ink backdrop:bg-black/40 sm:m-auto sm:max-w-md sm:rounded-3xl"
    >
      <div className="px-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-6">
        <h2 id="end-lesson-title" className="text-xl font-bold tracking-[-0.01em]">
          End this lesson?
        </h2>
        <p id="end-lesson-text" className="mt-2 text-[15px] leading-relaxed text-muted">
          {answering
            ? "The tutor will finish this reply, then write a summary of what you practiced. You can't continue the lesson after that."
            : "The tutor will write a summary of what you practiced. You can't continue the lesson after that."}
        </p>
        {/* The safe choice comes first, so it gets the focus when the dialog opens. */}
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" className={buttonSecondary} onClick={onCancel}>
            Keep practicing
          </button>
          <button type="button" className={buttonPrimary} onClick={onConfirm}>
            End lesson
          </button>
        </div>
      </div>
    </dialog>
  );
}

/** Corrections and vocabulary on small screens: a bottom sheet over the conversation. */
function NotesSheet({
  open,
  onClose,
  children,
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  // On wide screens the notes have their own column and the sheet is hidden; an open
  // modal dialog would still block the page, so close it when the window gets wide.
  useEffect(() => {
    if (!open) return;
    const wide = window.matchMedia("(min-width: 64rem)");
    const closeIfWide = () => {
      if (wide.matches) onClose();
    };
    closeIfWide();
    wide.addEventListener("change", closeIfWide);
    return () => wide.removeEventListener("change", closeIfWide);
  }, [open, onClose]);

  return (
    <dialog
      ref={dialogRef}
      onClose={onClose}
      // A click on the backdrop lands on the dialog element itself.
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      aria-labelledby="notes-title"
      className="mb-0 mt-auto max-h-[85dvh] w-full max-w-none rounded-t-3xl bg-paper text-ink backdrop:bg-black/40 lg:hidden"
    >
      <div className="sticky top-0 flex items-center justify-between border-b border-line bg-paper py-2 pl-5 pr-2">
        <h2 id="notes-title" className="text-[17px] font-bold">
          Your notes
        </h2>
        <button type="button" className={iconButton} onClick={onClose} aria-label="Close">
          <CloseIcon />
        </button>
      </div>
      <div className="pb-[env(safe-area-inset-bottom)]">{children}</div>
    </dialog>
  );
}

export function LessonEndedNote({ discarded }: { discarded: boolean }) {
  return (
    <div className="border-t border-line lg:border-t-0">
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-3 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <p className="text-muted">
          {discarded
            ? "This lesson ended before you answered, so there is no summary."
            : "This lesson has ended. Its summary is saved for your next lessons."}
        </p>
        <Link href="/" className={`${buttonPrimary} shrink-0`}>
          Start a new lesson
        </Link>
      </div>
    </div>
  );
}

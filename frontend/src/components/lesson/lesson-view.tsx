"use client";

import { use } from "react";

import { ClassicLessonView } from "@/components/lesson/classic-lesson-view";
import { LiveLessonView } from "@/components/lesson/live-lesson-view";
import { useLesson } from "@/hooks/use-lesson";

/**
 * A lesson. Its mode is fixed when it is created (from the profile setting): a chat, or a
 * live spoken conversation. The lesson state lives here, so the views only render it. A
 * live lesson that is over is shown as its transcript, in the chat view.
 */
export function LessonView({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const session = useLesson(id);
  const { lesson } = session;

  // The mode is known only once the lesson is loaded.
  if (lesson === null && session.error === null) {
    return (
      <main className="flex h-dvh">
        <p className="m-auto text-sm text-muted">Loading lesson…</p>
      </main>
    );
  }
  if (lesson?.mode === "live" && lesson.status === "active") {
    return <LiveLessonView session={session} />;
  }
  return <ClassicLessonView session={session} />;
}

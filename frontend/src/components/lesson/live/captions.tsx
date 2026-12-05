import type { LessonSession } from "@/hooks/use-lesson";

/** What was just said: the learner's last answer and the tutor's reply. */
export function Captions({ session }: { session: LessonSession }) {
  const { messages, draft } = session;
  const last = messages.at(-1);
  const lastAnswer = messages.findLast((message) => message.role === "user");
  const tutorText = draft ? draft : last?.role === "assistant" ? last.content : null;

  return (
    <div className="flex w-full max-w-xl flex-col items-center gap-3 text-center">
      {lastAnswer ? (
        <p className="text-[15px] text-muted">
          <span className="font-semibold text-ink">You: </span>
          {lastAnswer.content}
        </p>
      ) : null}
      {tutorText ? (
        <p className="text-[21px] leading-[1.45] tracking-[-0.005em] sm:text-2xl">{tutorText}</p>
      ) : null}
    </div>
  );
}

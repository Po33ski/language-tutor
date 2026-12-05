import { CheckIcon } from "@/components/icons";
import type { LessonSession } from "@/hooks/use-lesson";

/** The newest correction, on small screens (wide ones show the notes column). */
export function LatestCorrection({ session }: { session: LessonSession }) {
  const mistake = session.mistakes.at(-1);
  if (!mistake) return null;
  return (
    <div className="flex max-w-xl flex-col items-center gap-0.5 rounded-2xl bg-fern-soft px-4 py-2.5 text-center lg:hidden">
      <span className="text-sm text-muted line-through decoration-muted/70">
        {mistake.original}
      </span>
      <span className="flex items-start gap-1.5 text-[15px] font-semibold text-fern">
        <CheckIcon className="mt-[3px] size-4 shrink-0" />
        {mistake.corrected}
      </span>
    </div>
  );
}

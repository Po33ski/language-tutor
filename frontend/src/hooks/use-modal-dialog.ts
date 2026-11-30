"use client";

import { useLayoutEffect, useRef } from "react";

import { useResetWhenHidden } from "@/hooks/use-reset-when-hidden";

/**
 * Shows a `<dialog>` as a modal while `open` is true; spread the result on the element.
 * Escape closes it through `onClose`.
 *
 * It also closes when the learner leaves the page. Next.js hides a page instead of
 * unmounting it (see `useResetWhenHidden`), and a modal left open on a hidden page either
 * blocks the page shown instead, or is there again, no longer modal, when the learner
 * comes back.
 *
 * Render the `<dialog>` all the time and only its content while open: Strict Mode runs
 * the effects of a newly mounted component twice, which would close it at once.
 */
export function useModalDialog(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDialogElement>(null);

  // A layout effect: its cleanup runs as the page is being hidden.
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!open || !dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, [open]);

  useResetWhenHidden(onClose);

  return { ref, onClose };
}

"use client";

import { useEffectEvent, useLayoutEffect } from "react";

/**
 * Runs `reset` when the learner leaves the page. With Cache Components, Next.js does not
 * unmount a page on navigation: it hides it with React's `<Activity>` and shows it again,
 * state included, when the learner comes back. Use this for state that must not survive
 * that, such as a "Starting…" button or a "Saved." message. A layout effect's cleanup
 * runs synchronously as the page is hidden, so the stale state never shows.
 */
export function useResetWhenHidden(reset: () => void) {
  const onHide = useEffectEvent(reset);
  useLayoutEffect(() => () => onHide(), []);
}

/**
 * Live lessons send an answer after this much silence (seconds). Learners need time to
 * think and find words, so even the shortest one is long; "Send now" skips the wait.
 * Within the backend's limits (5–10 seconds).
 */
export const ANSWER_PAUSES = [5, 7, 10];
export const DEFAULT_ANSWER_PAUSE = 5;

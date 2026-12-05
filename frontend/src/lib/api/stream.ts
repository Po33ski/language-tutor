import { apiFetch, ApiError } from "@/lib/api/client";
import type { Mistake, VocabularyItem } from "@/lib/api/types";

export interface TutorTurnHandlers {
  onToken: (text: string) => void;
  onMistake: (mistake: Mistake) => void;
  onVocabulary: (item: VocabularyItem) => void;
  /** The reply was the tutor's closing message: the lesson's time is over. */
  onTimeUp: () => void;
  /** Moderation stopped the learner's message; the tutor never saw it. */
  onBlocked: (message: string) => void;
}

/**
 * Runs one tutor turn and streams its server-sent events to the handlers.
 * `content: null` starts the lesson (the tutor speaks first).
 */
export async function streamTutorTurn(
  lessonId: string,
  content: string | null,
  handlers: TutorTurnHandlers,
): Promise<void> {
  const response = await apiFetch(`/lessons/${lessonId}/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content }),
  });
  if (!response.ok || !response.body) {
    const body = await response.json().catch(() => null);
    throw new ApiError(response.status, body?.detail ?? "The tutor could not answer.");
  }

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += value;
    let boundary = buffer.indexOf("\n\n");
    while (boundary !== -1) {
      handleEvent(buffer.slice(0, boundary), handlers);
      buffer = buffer.slice(boundary + 2);
      boundary = buffer.indexOf("\n\n");
    }
  }
}

function handleEvent(block: string, handlers: TutorTurnHandlers): void {
  let event = "";
  let data = "";
  for (const line of block.split("\n")) {
    if (line.startsWith("event: ")) event = line.slice(7);
    else if (line.startsWith("data: ")) data = line.slice(6);
  }
  const payload = data ? JSON.parse(data) : {};
  switch (event) {
    case "token":
      handlers.onToken(payload.text);
      break;
    case "mistake":
      handlers.onMistake(payload);
      break;
    case "vocabulary":
      handlers.onVocabulary(payload);
      break;
    case "time_up":
      handlers.onTimeUp();
      break;
    case "blocked":
      handlers.onBlocked(payload.message);
      break;
    case "error":
      throw new ApiError(500, payload.message);
  }
}

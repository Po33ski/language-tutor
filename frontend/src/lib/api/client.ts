import type {
  Account,
  AuthResponse,
  Lesson,
  LessonDetail,
  Profile,
  ProfileCreate,
  Progress,
  Schemas,
} from "@/lib/api/types";
import { readSessionToken, setSessionToken } from "@/lib/session";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** `fetch` against the backend, with the session token attached. */
export async function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  const token = readSessionToken();
  const response = await fetch(`${API_URL}/api${path}`, {
    ...init,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...init?.headers },
  });
  // The session expired or was ended elsewhere: forget it, so the sign-in screen shows.
  if (response.status === 401 && token) setSessionToken(null);
  return response;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await apiFetch(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  if (!response.ok) throw await errorFrom(response, response.statusText);
  return response.json() as Promise<T>;
}

/** An ApiError with the backend's message (`detail`) when it sent a readable one. */
async function errorFrom(response: Response, fallback: string): Promise<ApiError> {
  const body = await response.json().catch(() => null);
  const detail = body?.detail;
  // Validation errors come as a list: [{ msg: "value is not a valid email address: …" }].
  const message =
    typeof detail === "string"
      ? detail
      : Array.isArray(detail) && typeof detail[0]?.msg === "string"
        ? detail[0].msg
        : fallback;
  return new ApiError(response.status, message);
}

export const api = {
  getHealth: (signal?: AbortSignal) => request<Schemas["HealthResponse"]>("/health", { signal }),

  signUp: (email: string, password: string) =>
    request<AuthResponse>("/auth/signup", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),
  signIn: (email: string, password: string) =>
    request<AuthResponse>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),
  signOut: async () => {
    await apiFetch("/auth/logout", { method: "POST" });
  },
  getAccount: (signal?: AbortSignal) => request<Account>("/auth/me", { signal }),
  changePassword: async (currentPassword: string, newPassword: string) => {
    const response = await apiFetch("/auth/password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
    });
    if (!response.ok) throw await errorFrom(response, "Could not change the password.");
  },
  /** Delete the account and all its learning data. `email` is the account on the screen:
   * the backend refuses if the session belongs to another one (signed in in another tab). */
  deleteAccount: async (email: string, password: string) => {
    const response = await apiFetch("/auth/me", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    if (!response.ok) throw await errorFrom(response, "Could not delete your account.");
  },

  getProfile: () => request<Profile>("/profile"),
  createProfile: (data: ProfileCreate) =>
    request<Profile>("/profile", { method: "POST", body: JSON.stringify(data) }),
  /** Replace the main preferences; lessons in progress keep their settings. */
  updateProfile: (data: ProfileCreate) =>
    request<Profile>("/profile", { method: "PUT", body: JSON.stringify(data) }),
  getProgress: () => request<Progress | null>("/profile/progress"),
  listLessons: () => request<Lesson[]>("/lessons"),
  getLesson: (lessonId: string) => request<LessonDetail>(`/lessons/${lessonId}`),
  endLesson: (lessonId: string) =>
    request<Lesson>(`/lessons/${lessonId}/end`, { method: "POST" }),
  createLesson: (topic?: string) =>
    request<Lesson>("/lessons", {
      method: "POST",
      body: JSON.stringify({ topic: topic || null }),
    }),

  /** Speech to text (Whisper). */
  transcribe: async (audio: Blob): Promise<string> => {
    const form = new FormData();
    form.append("audio", audio, "answer");
    // No JSON Content-Type here: the browser sets the multipart boundary itself.
    const response = await apiFetch("/speech/transcribe", {
      method: "POST",
      body: form,
    });
    if (!response.ok) throw new ApiError(response.status, "Could not transcribe the recording.");
    const body: Schemas["TranscriptionResponse"] = await response.json();
    return body.text;
  },

  /** Text to speech (Kokoro); resolves with a WAV file. */
  synthesizeSpeech: async (text: string): Promise<Blob> => {
    const response = await apiFetch("/speech/synthesize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
    if (!response.ok) throw new ApiError(response.status, "Could not generate speech.");
    return response.blob();
  },
};

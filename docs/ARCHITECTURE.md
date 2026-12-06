# Architecture

English tutor: Next.js frontend, FastAPI backend, LangGraph agent on Claude Haiku 5.5, self-hosted speech models (Whisper for STT, Kokoro for TTS). Developed locally (speech on the GPU); deployed to Vercel + an Oracle Cloud ARM VM (speech on the CPU), see [DEPLOYMENT.md](DEPLOYMENT.md).

## Overview

```
┌──────────────── Next.js (localhost:3000) ────────────────┐
│ /  (profiles, lessons, progress)  /onboarding  /lesson/[id] │
│ chat + microphone (MediaRecorder; live mode: Silero VAD  │
│ in the browser) + audio playback                         │
└───────────────┬──────────────────────────────────────────┘
                │ REST + SSE (streamed replies)
┌───────────────▼──────── FastAPI (localhost:8000) ────────┐
│ api/      routers, HTTP schemas, SSE, sessions, limits   │
│ domain/   lessons · learners · accounts · moderation     │
│           use cases and ports (plain Python + Pydantic)  │
│ infra/    agent (LangGraph tutor + summarizer)           │
│           persistence (SQLite: checkpointer + store)     │
│           speech (Whisper + Kokoro) · moderation model   │
└───────────────┬──────────────────────────────────────────┘
                ▼
        Anthropic API (claude-haiku-5-5)
```

## Backend layers

Dependencies point inward: `api` → `domain` ← `infra`.

- **`domain`** holds the rules and use cases (`LessonService`, `AccountService`, the lesson clock, the password and moderation policies) and declares what it needs from outside as protocols in `domain/ports.py`. It imports no web, agent or database library. Pydantic models are allowed there, because they are also the API's schemas and the stored format.
- **`infra`** implements those ports: `LangGraphTutor`, `LlmSummarizer`, `LearnerMemoryStore`, `UserStore`, `LocalModerator`, `DefaultSpeechService`, `Argon2Hasher`, `HibpBreachChecker`.
- **`api`** handles HTTP only: routing, schemas, sessions, rate limits, SSE, and mapping domain errors to status codes. It never imports `infra`.
- **`main.py`** and **`cli.py`** are the only places that connect the layers. `tests/test_architecture.py` fails if a boundary is crossed.

## Accounts and authentication

Open signup with email and password; **one account = one learner profile**. Chosen after comparing the usual options (research: OWASP Password Storage and Session Management cheat sheets, NIST SP 800-63B-4, FastAPI's security docs).

```
signup/login ──► Argon2id check ──► session token (random 256 bit) ──► client keeps it in localStorage
every request: Authorization: Bearer <token> ──► SHA-256(token) looked up in users.db ──► User
```

| Decision | Why |
|---|---|
| **Opaque session tokens in the database, not JWT** | One backend: a DB lookup is cheap, and logout, password change or expiry revoke a session instantly by deleting its row. JWTs stay valid until they expire unless you add blocklists and refresh tokens. |
| **Bearer header, not a cookie** | The frontend (`*.vercel.app`) and the API (`*.sslip.io`) are different sites, so a session cookie would be a third-party cookie, which Safari blocks outright (even `SameSite=None`). The same header also suits a future mobile app. With an own domain (`app.` + `api.`), an `HttpOnly` cookie would become possible. |
| **Only the token's hash is stored** | A copy of `users.db` contains no working tokens. |
| **Argon2id via `pwdlib`** | OWASP's first choice; pwdlib's defaults (m=64 MiB, t=3, p=4) exceed OWASP's minimum (19 MiB, t=2, p=1). Hashes are rehashed on login if the parameters ever change. Hashing runs in a thread. |
| **NIST password rules** | At least 15 characters (single-factor), up to 128, NFKC-normalized, no composition rules, rejected if breached (Have I Been Pwned range API: only 5 hex characters of the SHA-1 hash are sent; skipped if the service is down), too repetitive, or containing the email's local part. |
| **No user enumeration at login** | Same 401 message for an unknown email and a wrong password, and an unknown email still verifies a dummy hash so the timing matches. Signup does say "email taken" (unavoidable without email verification). |
| **Ownership checks** | Every profile and lesson endpoint works on the signed-in account's `profile_id`; another account's lesson answers 404 (not 403), so ids cannot be probed. |

- **Sessions:** expire after `SESSION_IDLE_DAYS` (30) without use and after `SESSION_MAX_DAYS` (90) in any case; using a session slides its expiry (written at most hourly). Logout deletes the session; a password change deletes all other sessions of the account.
- **Abuse limits** (signup is open, and each turn costs LLM tokens):
  - per account and per UTC day: tutor turns (`USER_DAILY_TUTOR_TURNS`, 200) and transcriptions (`USER_DAILY_TRANSCRIPTIONS`, 200); for the whole app: `DAILY_TUTOR_TURNS_TOTAL` (2000). Counted atomically in `users.db` (`daily_usage`);
  - in memory per IP: `SIGNUPS_PER_IP_PER_HOUR` (5, successful signups), 30 failed logins per 15 min; per email: 10 failed logins per 15 min (also guards the password checks before a password change and an account deletion);
  - per account per minute and endpoint group (`RATE_LIMIT_PER_MINUTE`, 30; not per IP, so people on one network do not share a budget): tutor turns (`/messages`, `/end`), `/speech/transcribe`, `/speech/synthesize`.
- **No email yet:** no verification and no reset links. A forgotten password is reset with an admin command on the server (`python -m app.cli reset-password EMAIL`), which sets a temporary password and signs out every session.
- **Profiles from before accounts** stay in the store unlinked; `python -m app.cli claim-profile EMAIL` links the most recently used one (with its lessons and progress) to an account.
- **Deleting an account** (`DELETE /api/auth/me`, the last section of `/account`): the dialog shows the account's email and asks for its password, like a password change (wrong ones count as failed logins). The client also sends the email it shows and the server compares it, because the stored token may belong to another account than the one on screen (a second tab signed in as someone else). `AccountService.delete` then removes, in this order:
  1. every lesson: its conversation (checkpointer thread), then its store record (the record is the only way to find the conversation);
  2. the progress text and the profile;
  3. the account with its sessions and usage counters. It goes last, so a failure halfway leaves an account that can sign in and try again, never data without an owner.

  `LessonService.delete_learner_data` takes the locks of all the lessons first and refuses (409) if one is running: a turn or a summary that finishes later would write its data back. For the same reason `run_turn` and `end_stale` re-read the lesson under its lock and stop if it is gone. Backups keep the data until they rotate (see DEPLOYMENT.md).
- **Frontend:** `AuthGate` (in the root layout) shows the sign-in / create-account screen until a stored token is confirmed by `GET /api/auth/me`, then provides the account through `useAccount()`. A new account goes straight to onboarding. Any 401 clears the token, which brings the sign-in screen back. `/account` changes the password, signs out and deletes the account.
- **Browser hardening:** a Content-Security-Policy (`next.config.ts`) whose `connect-src` allows only the site and the API, so even injected script could not send the token elsewhere; no nonces, because nonces need fully dynamic rendering and Partial Prerendering is on. React escapes all rendered text.

## Onboarding questionnaire

- A form, filled once per profile: name, English level, main topic, lesson length (5–30 minutes), lesson mode, thinking time (for live lessons), goal, optional preferences.
- The same form, prefilled, is the edit-profile page (`/profile`, `PUT /api/profile`). It also lists the preferences the tutor saved during lessons, so the learner can remove them. Changes apply from the next lesson.
- Starting a new lesson only asks for the lesson topic (defaults to the main topic).

## Topics

Lessons are grouped by topic, and each topic has its own history.

- **No topic record.** A topic is the lessons' `topic` text. Topics that differ only in letter case or spacing are the same (`topic_key` in `app/domain/lessons/topics.py`, mirrored by `topicKey` in `frontend/src/lib/topics.ts`). `LessonService.create` gives a new lesson on a known topic the spelling of its latest lesson, so a topic keeps one name. This needs no migration and no extra storage to delete with an account. Renaming or merging topics would need a topic record; that is not done.
- **What is per topic:** the earlier lessons the tutor sees. At lesson start `LessonService._context` copies the 3 most recent summaries and what up to 20 earlier lessons practiced (`PRACTICED_LESSONS_LIMIT`), from lessons on the same topic only.
- **What is shared:** the profile with its preferences, and the progress text. The progress text describes the learner's English (level, strengths, persistent problems, skills to work on), not lesson content, so it fits every topic.
- **Lesson start** (`_lesson_start` in `app/infra/agent/prompts.py`, chosen in code from the topic's history):
  - first lesson on the topic: greet and start;
  - the latest lesson had recurring mistakes: greet and ask whether to review them first or go straight to something new; the tutor waits for the answer, and an unclear answer means something new;
  - otherwise: greet and start a part of the topic that is not in "Already practiced".
- **Building on earlier lessons:** the prompt calls them background, not today's plan. The tutor does not repeat an earlier scenario, role-play or question unless the learner asks, takes the topic one step further each lesson, and goes back to old mistakes only when the learner chooses a review (a repeated mistake is still corrected).
- **Home screen:** pills for the learner's topics (most recently practiced first; the main topic is always there) and "New topic". The chosen topic's lessons are listed below it, each titled by its summary's `title`.

## Agent (LangGraph)

### Lesson state (short-term memory)

| Field | Description |
|---|---|
| `messages` | conversation history (`add_messages` reducer) |
| `user_id` | owner of the lesson (used by `save_preference`) |
| `profile` | snapshot of name, level, preferences, loaded at lesson start |
| `topic` | lesson topic |
| `lesson_minutes` | planned length, copied from the lesson (missing for lessons from before lesson lengths) |
| `progress` | progress profile text, loaded at lesson start |
| `previous_summaries` | the last N summaries of lessons on the same topic, loaded at lesson start |
| `practiced_before` | what up to 20 earlier lessons on the topic practiced, loaded at lesson start (missing for lessons from before topics had their own history) |
| `mistakes` | append-only list of recorded mistakes |
| `vocabulary` | append-only list of new vocabulary |

### Turn flow

```
START → tutor ──(tool calls?)──► tools ──► tutor → END
```

- **`tutor`** — Haiku with a system prompt built from profile, topic and previous summaries. Drives the lesson; reply is streamed.
- **Tools:**
  - `record_mistake(original, corrected, explanation)` — appends to `mistakes`.
  - `add_vocabulary(word, meaning, example)` — appends to `vocabulary`.
  - `save_preference(key, value)` — writes to the long-term profile.
- **Middleware:** `tutor_prompt` builds the system prompt from lesson state; `LessonClockNotes` puts each learner message's clock note in front of it for the model (see "Lesson length" below); `end_turn_if_already_replied` skips the model call after tool results when the tutor already wrote its reply together with the tool calls (otherwise Haiku sometimes repeats the reply, or ends with an empty one).
- **Failed and interrupted tool calls:** the API requires a result for every tool call, in the message right after it. Two layers keep that true:
  - A tool that raises does not end the turn: `ToolErrorMiddleware` turns the exception into an error result, the tutor goes on, and the exception is logged. The model is told only that nothing was saved, not why.
  - A turn can also stop while its tools run: the learner closes the page (the server cancels the turn) or the server restarts. The call then stays in the lesson state without a result. The `MissingToolResults` middleware adds an error result for it in the model's view (`app/infra/agent/tool_results.py`); the state is not changed, so lessons saved that way earlier work again too. The reply of the interrupted turn is still lost.
- **Turn limit:** one turn may take 16 graph steps (`TURN_STEP_LIMIT`), which is 4 model calls with tools; a normal turn needs 1 or 2. A tutor that keeps calling tools is stopped there, because each call costs money and the daily limits count turns, not model calls. The learner gets an `error` event ("The tutor could not answer. Try again."), what the tools recorded stays saved, and the next turn works. With compaction off there is one step less per call, so the limit allows 5.
- **Correction quality:** rules in the prompt (one natural version, smallest change, check prepositions/articles/collocations, ask instead of guessing) were checked on 15 typical learner sentences, 7 of them not mentioned in the prompt and 1 already correct.
- **Corrections UX:** the tutor mentions a correction briefly and naturally in its reply; full details (original, corrected, explanation) are shown in a side panel fed by `mistakes`.

### Long lessons (compaction)

A normal lesson starts at about 2,400 input tokens and grows by about 290 per turn, so a 30-minute lesson of 45 turns reaches about 15,000. Compaction exists for unusually long lessons and for abuse: signup is open, and without it 200 maximum-length messages in one lesson would reach about 260,000 tokens per call. Haiku 5.5 input also costs five times more above 100,000 tokens.

- **Trigger:** at the start of a turn, `LessonCompaction` (`app/infra/agent/compaction.py`) estimates the next call from the last call's real `input_tokens` plus the newer messages. At `LESSON_COMPACT_TOKENS` (30,000) it summarizes the oldest turns with Haiku at low effort, and keeps about `LESSON_KEEP_TOKENS` (10,000) word for word. Each new summary builds on the previous one.
- **Only the model's view changes.** `messages` in the state stays complete, because the chat and the side panel read it. The state adds `earlier_summary` and `compacted_messages` (how many leading messages the summary replaces). LangChain's `SummarizationMiddleware` is not used because it deletes messages from state.
- **Prompt stability:** the summary is a message, so the system prompt stays byte-identical. Thinking blocks from before a new summary are dropped by the API (`prefix_mismatch_behavior: drop_block`).
- **Safe cuts:** a cut is always at a learner message, so tool calls stay with their results, and the current message is always kept.
- **Failure:** if a summary fails, the turn continues with the full history and the next turn tries again.
- **End of lesson:** the lesson summary reads the compacted summary plus the later turns, so that call stays bounded too.

### Lesson length (the lesson clock)

The learner picks a lesson length (5–30 minutes, default 15) in the onboarding form and can change it later on the edit-profile page. A new lesson copies it into `Lesson.duration_minutes`; the clock runs from `Lesson.created_at` (the tutor's opening turn follows at once) on wall-clock time, with no pause.

- **The tutor's view.** The system prompt must stay byte-identical for the whole lesson (thinking-block binding), so it holds only the fixed part: "This lesson lasts N minutes" and the rules for each phase. The ticking time travels with the learner's messages instead: `LessonService.run_turn` passes a clock note to `LangGraphTutor`, which stores it in each `HumanMessage.additional_kwargs["lesson_clock"]` (e.g. `[Lesson clock: 6 of 15 minutes used, about 9 left.]`), and the `LessonClockNotes` middleware shows it to the model in front of the message. The note is stored with its message, so earlier turns look the same on every call; the chat, `to_chat_messages` and the summarizer never see it. Logic: `app/domain/lessons/clock.py`, rendering: `app/infra/agent/clock_notes.py`.
- **Phases** (computed by the server when a turn runs):
  - on track: normal lesson;
  - wrap up, the last 20% of the lesson (1–3 minutes): no new topics, finish the exchange, one thing done well and one to practice, at most one short final question;
  - time up: the tutor's reply is its goodbye (thanks, a one-sentence recap, no question). The stream then sends a `time_up` event, and the client ends the lesson, which writes the summary.
- **If the learner is silent** when the time runs out, the tutor does not interrupt. The lesson page shows "Time's up" with an "End lesson now" button; the next answer gets the goodbye.
- **The countdown** in the lesson header starts from `LessonDetail.time_left_seconds`, counted by the server, so a wrong device clock does not matter. The page uses the same wrap-up rule as the backend to show "time to wrap up".
- Lessons created before lesson lengths existed have no clock: the prompt says the lesson has no fixed length.

### End of lesson (summarization)

Done by the same model (Claude Haiku 5.5, effort `medium`) in `app/infra/agent/summarizer.py`, orchestrated by `LessonService` (`app/domain/lessons/service.py`); ≈ 10 s and ≈ $0.003 per lesson.

**Triggers**
- The user clicks "End lesson" → `POST /api/lessons/{id}/end` (idempotent; returns the updated lesson).
- The lesson's time is over: after the tutor's goodbye (`time_up` event) the client calls the same endpoint.
- Fallback: at startup a background task ends every active lesson idle for more than `STALE_LESSON_HOURS` (default 6; last activity = the lesson's latest checkpoint). The threshold keeps `uvicorn --reload` restarts from closing lessons that are in progress.
- A lesson where the learner never wrote anything gets status `discarded` and no summary (no LLM call).
- If the summary call fails, the lesson stays `active` (502) so it can be retried. A failed progress update is logged and does not undo the saved summary.

**Input**
- The full lesson transcript (checkpointer state).
- `mistakes` and `vocabulary` already recorded by the tutor's tools — the summarizer does not have to re-extract them.

**Output 1 — lesson summary** (Pydantic `LessonSummary`):
`summary` (2–3 sentences), `title` (2–6 words, shown in the lesson list), `practiced`, `recurring_mistakes`, `vocabulary`, `next_steps` (ideas for the next lesson on the topic: situations not practiced yet and at most one skill to keep practicing). The stored lesson adds `topic` and the dates. Summaries from before titles load with an empty `title`.

**Output 2 — progress profile update.** A short cumulative text describing the learner's English (strengths, persistent problems, estimated level, skills to work on), never lesson topics or role-plays, because every topic reads it. After each lesson Haiku *updates* the previous version with the new summary instead of rewriting it from scratch.

**What the tutor sees at lesson start** (prompt size has an upper bound regardless of lesson count):
- profile (name, level, preferences),
- progress profile,
- the 3 most recent summaries of lessons on the same topic,
- "Already practiced": what up to 20 earlier lessons on the topic practiced.

**Implementation note:** Haiku 5.5 uses adaptive thinking by default, and Anthropic rejects forced tool use together with thinking. LangChain's default `with_structured_output` relies on forced tool use, so use the native structured output mode (`with_structured_output(..., method="json_schema")`) and cover it with a test.

## Memory

| Type | Storage | Key |
|---|---|---|
| Short-term | checkpointer (`data/checkpoints.db`) | `thread_id = lesson_id` |
| Long-term: profiles | Store (`data/memory.db`) | namespace `("profiles",)`, key `user_id` |
| Long-term: lessons | Store | namespace `("lessons",)`, key `lesson_id`; value has `user_id`, `topic`, `status` (`active` / `summarized` / `discarded`), `ended_at`, `summary` |
| Long-term: progress profile | Store | namespace `("users", user_id)`, key `"progress"` |
| Accounts | `data/users.db` (plain SQLite, `app/infra/persistence/users.py`) | tables `users` (email, Argon2id hash, `profile_id`), `sessions` (SHA-256 of the token, expiry), `daily_usage` |

The store's `user_id` is the account's `profile_id`, so the learning data did not change shape when accounts were added.

Checkpointer and store use separate SQLite files so their writes never contend for the same lock. Moving to Postgres = swapping to `PostgresSaver` / `PostgresStore`.

**Changing a profile** reads it and then writes all of it back, so `LearnerMemoryStore` allows one change at a time per profile (`save_preference`, `update_profile`, `delete_learner`). Without this, two `save_preference` calls in one tutor message lost one preference (LangGraph runs a message's tool calls in parallel), a profile edit during a lesson could be undone, and an edit at the moment the account was deleted brought the profile back. The locks are shared by every `LearnerMemoryStore` object, because the tool creates its own, and live in the process, like the per-lesson locks: with several backend processes they would have to move into the database. They do not help with a profile form that was opened before the tutor saved a preference: the form sends every preference it loaded, so saving it removes the new one.

A saved preference is in the profile at once, but a lesson's prompt uses the copy made when the lesson started, so it applies from the next lesson that starts. Within the lesson, the tutor follows the learner's request because it is in the conversation.

## Lesson API

| Endpoint | Purpose |
|---|---|
| `POST /api/lessons` | create a lesson (topic defaults to the profile's main topic) |
| `GET /api/lessons?user_id=` | list a user's lessons, newest first |
| `GET /api/lessons/{id}` | visible chat history + mistakes + vocabulary |
| `POST /api/lessons/{id}/messages` | run one tutor turn, streamed as SSE: `token`, `mistake`, `vocabulary`, `error`, `done` |
| `POST /api/lessons/{id}/end` | end the lesson: summary + progress profile update |
| `GET /api/profile/progress` | the learner's progress profile (null before the first summary) |

- `content: null` starts the lesson: learner context is copied from long-term memory into the lesson state together with a hidden `[START_LESSON]` message, and the tutor speaks first.
- One turn at a time per lesson (per-lesson lock; a second request gets 409).
- The system prompt is built from lesson state, so it stays byte-identical for the whole lesson (required by Haiku's thinking-block binding, and good for prompt caching). The model runs with `prefix_mismatch_behavior: "drop_block"` so a lesson survives code changes to the prompt or tools.

## Moderation

Every learner message (typed, or a voice transcript) goes through `Moderator.check` in `POST /api/lessons/{id}/messages` before the agent runs. The kickoff is not checked.

- **Classifier:** `LocalModerator` in `app/infra/moderation/classifier.py` runs `unitary/unbiased-toxic-roberta` (the "unbiased" Detoxify model) through a Hugging Face `transformers` pipeline on the CPU: about 30 ms per message, loaded in a background task at startup (≈ 500 MB from Hugging Face on the first start; on the server it lands in the `tutor-models` volume). Messages longer than ~1,000 characters are scored in chunks; the highest score per label counts.
- **Policy (`decide`):** quoted words are removed first, because a quoted word is mentioned, not used ("what does 'damn' mean?"). Then, in this order: threat ≥ 0.7, identity attack ≥ 0.5 (hate), severe toxicity ≥ 0.5 or insult ≥ 0.9 in a message that addresses someone ("you are…", "…, you idiot"), sexual ≥ 0.2. The first match names the category. The insult score alone cannot tell "this exercise is stupid" from "you are stupid", hence the addressing rule. Thresholds were picked on 37 typical learner messages.
- **Blocked:** the endpoint answers with SSE `blocked` {message, category} and `done`; the agent is not called and nothing is stored. The client removes the message's bubble and shows the reason. A blocked attempt still counts toward the daily turn quota. The log line has the account, lesson, category and scores, not the text.
- **Let through on purpose:** swearing out of frustration, insults not aimed at anyone, rude words being asked about. The tutor's prompt tells it to answer rudeness calmly and explain rude words neutrally.
- **Failures fail open:** if the check raises (e.g. the model is still downloading), the message goes through and the error is logged.
- **Alternative:** an LLM classifier (e.g. Claude Haiku with structured output) implementing the same `Moderator` protocol: better with context and other languages, but ≈ 0.5–1 s more delay per message and a small cost.
- `MODERATION_ENABLED=false` turns it off. Tests use `FakeModerator` (blocks messages containing "BLOCK-ME").

## Voice flow

1. The learner clicks **Speak**; the browser records with MediaRecorder (webm/opus) until **Stop**. In a live lesson the answer is found automatically instead (see below).
2. `POST /api/speech/transcribe` (multipart `audio`) → Whisper `large-v3-turbo`, English, no prompt → `{text}`. Where it runs depends on `STT_PROVIDER`:
   - `local`: `faster-whisper` in the backend process (VAD on);
   - `groq`: Groq's hosted Whisper (`app/infra/speech/groq_stt.py`), ≈ 1 s instead of 4–6 s on the server's CPU. If a Groq request fails, local Whisper (`WHISPER_MODEL`, `small` on the server) transcribes instead. Groq picks the format from the file name, so the upload is named after its magic bytes (`.webm` from Chrome/Android, `.mp4` from Safari/iOS).
3. The text is sent immediately as a chat message (no confirmation step).
4. `POST /api/lessons/{id}/messages` → tutor reply streamed via SSE.
5. With **Voice on**, the reply is read aloud **while it streams**: the frontend splits the streamed text into sentences (`lib/sentences.ts`) and `useSpeaker` sends each finished sentence to `POST /api/speech/synthesize` → Kokoro (`af_heart`) → WAV. Synthesis requests run one at a time, in order, so the server always works on the earliest sentence; playback follows in the same order through one `<audio>` element shared by the whole app (`lib/tutor-audio.ts`). The first sentence plays about a second after it is written instead of after the whole reply is synthesized. Every tutor message also has a replay button (same sentence pipeline).
6. **Permission to play.** iOS Safari lets an audio element play on its own only after that element once started playing during a tap; the permission belongs to the element. A new lesson gets it from the "Start lesson" tap, because the tutor speaks first. A lesson opened again does not: the tutor speaks only after the learner's next answer, and in a live lesson the learner only talks. iOS Safari often reloads a tab that was in the background, so the lesson page came back with a new element and every reply stayed silent while its text appeared (seen in production; reproduced in headless Chromium with `--autoplay-policy=user-gesture-required`, which locks elements the same way). Therefore:
   - The element is shared, so the permission survives lesson pages and navigation until the page reloads.
   - `unlockTutorAudio()` plays a tenth of a second of silence during a tap: on "Start lesson", on a lesson in the home list and on any tap or key press inside a lesson page (`onClickCapture` / `onKeyDownCapture` on its `<main>`). It does nothing once unlocked or while a clip plays. Taps elsewhere in the app do not unlock it, because on iOS playing even silence may pause music from another app.
   - If playback is still refused (`NotAllowedError`), `useSpeaker` keeps the unheard part of the reply as `unheard`, stops synthesizing the rest, and both views show "Your browser needs a tap before it plays the tutor's voice" with a "Hear the tutor" button that unlocks and plays it. The notice goes away when the next reply starts or the learner starts talking.

- A text input is always available as an alternative to the microphone.
- **Lesson modes.** The profile's `lesson_mode` (`classic` / `live`) is copied into each new lesson as `Lesson.mode` and into its state (`TutorState.mode`), just like the lesson length. A lesson never changes mode, so anything built from it, such as future live-specific rules in the system prompt, stays byte-identical for the whole lesson. The frontend keeps one hook for the lesson's state and turns (`useLesson`) and two views over it: the chat (`classic-lesson-view.tsx`, which also shows every ended lesson as its transcript) and the live conversation (`live-lesson-view.tsx`). The backend treats both modes the same today; the tutor's prompt does not use the mode yet.
- **Live mode** (a full-screen spoken conversation: a voice ring that turns green and swells while the learner speaks and black with spreading rings while the tutor speaks, a status line, optional captions of the last answer and reply, the newest correction, and buttons to mute the microphone, type an answer and turn captions off; replies are always read aloud):
  - The Silero speech detector (`@ricky0123/vad-web`, model v6, ONNX Runtime in WebAssembly) runs in the browser on every 32 ms frame (`hooks/use-hands-free.ts`). Audio leaves the browser only when an answer is finished: the speech plus 0.4 s before it, as a 16 kHz 16-bit WAV, to the same `POST /api/speech/transcribe`.
  - An answer ends after a pause the learner picks in the profile: 5 (default), 7 or 10 s. A new lesson copies it into `Lesson.answer_pause_seconds`, like the lesson length; the status line ("Listening. Pause for 5 s to send.") changes it for that lesson only. It is a field of its own (`Profile.answer_pause_seconds`), not one of the preferences, because those are part of the tutor's prompt; the tutor does not know the pause. Learners need time to think and find words, so it is much longer than in voice assistants. After 1 s of silence the status line counts down ("Take your time. Sending in 4 s.") and an arc around the voice ring shrinks; talking again cancels the countdown, and "Send now" (shown for the whole answer) ends the answer at once.
  - The long pause applies only to an answer in progress: after 250 ms of clear speech, and while the tutor is silent. Anything else ends after 1.5 s (`NOISE_PAUSE_MS`), because the detector adds up all speech-like frames until a pause of that length. With 5 s everywhere, a 64 ms noise every 2 s added up to an answer and interrupted the tutor (measured with the library's frame processor).
  - The silence at the end of an answer is cut to 1.5 s before the upload.
  - **Interrupting:** when the learner starts talking (400 ms of clear speech), the tutor's voice stops at once (`useSpeaker.stop`). While the tutor's voice plays, the detector's thresholds are stricter (speech probability 0.8 instead of 0.5), so what the browser's echo cancellation leaves of the tutor's voice is not taken for the learner. Headphones avoid echo entirely.
  - The server takes one turn at a time (409 otherwise), so answers finished while the tutor is still writing wait in `useLesson` and go next, joined into one message. Transcriptions run one at a time, so answers keep their order.
  - The microphone is released when the learner mutes it, while the lesson is being summarized, while the tab is hidden and when the lesson ends. What the learner has said by then is still sent when they mute the microphone or hide the tab; it is dropped when the lesson ends or they leave the page. The audio context is created when the live view opens. Browsers run it only after the learner interacted with the page: arriving from "Start lesson" counts; after a reload the view asks for one tap ("Start talking"), which also replays the tutor's last message. A running audio context does not mean the tutor's voice may play: on iOS that is a separate, per-element permission (see step 6). When the page is hidden, the closed context is also dropped from state, so a page shown again waits for its new context instead of starting the detector on the closed one.
  - The detector files (the model, the audio worklet and ONNX Runtime's `.wasm`, ≈ 17 MB, ≈ 6 MB gzipped) load only when a live lesson first opens. `scripts/copy-vad-assets.mjs` copies them from `node_modules` to `public/vad/` before `next dev` and `next build`, so they come from the site itself (the CSP allows no CDN) and match the installed versions. The CSP's `script-src` includes `'wasm-unsafe-eval'` for the WebAssembly; it allows no JavaScript `eval`.
  - Tested in headless Chromium with a looped recording as the microphone (automatic sending, interrupting, queued answers, muting and releasing the microphone, ending a live lesson). Not yet tried on real devices: echo cancellation with loudspeakers and iOS Safari, which may play the tutor's voice more quietly while the microphone is open.
- Whisper keeps learner mistakes verbatim (tested: "I am work as developer since five years", "she have", "I have went"). An `initial_prompt` made it correct grammar, so none is used.
- Both models run in the backend process on the GPU (`app/infra/speech/`); blocking calls run in threads, and the models load in a background task at startup (first run downloads them from Hugging Face, ≈ 2 GB). Speed on an RTX 5070 Ti: ≈ 0.05 s to synthesize a reply, ≈ 1 s to transcribe an answer. Moderation and Kokoro take turns loading (`MODEL_LOAD_LOCK` in `app/infra/model_loading.py`), because their `transformers` imports once collided when both warmed up at the same time.
- CUDA: PyTorch (Kokoro) ships CUDA 13 libraries, but CTranslate2 (Whisper) needs CUDA 12 cuBLAS, provided by `nvidia-cublas-cu12` and preloaded in `app/infra/speech/cuda.py`. `av` is pinned below 16 for `faster-whisper` 1.2.
- **Synthesis queue:** Kokoro handles one sentence at a time, so `DefaultSpeechService` gives it a single worker thread (`ThreadPoolExecutor(max_workers=1)`). The executor's queue is first-in, first-out and lives in the backend process's memory. The browser sends a user's next sentence only after the previous one returns, so users take turns. A request carries at most 1000 characters (`MAX_SYNTHESIS_CHARS`, about a minute of speech), so one account cannot hold the queue with long texts; the browser cuts an overlong "sentence" (`speechChunks` in `lib/sentences.ts`). A waiting sentence holds no thread of the shared pool, which moderation and password hashing also use. Queued sentences are lost on restart; the browser skips them.
- **Synthesis engine:** `TTS_ENGINE=torch` (default) runs the full Kokoro model. `TTS_ENGINE=onnx` runs its quantized build in ONNX Runtime (`app/infra/speech/tts_onnx.py`), with the same phonemes and voice. The file comes from the community repository `onnx-community/Kokoro-82M-v1.0-ONNX`, pinned to one revision and verified by SHA-256. Measured on the server (4 ARM cores, a 4.5 s sentence): 1.12 s instead of 2.57 s, and 233 MB instead of 717 MB of model memory. On the x86 development CPU it was not faster, and locally the GPU runs the full model anyway. `model_q8f16.onnx` from the same repository produces broken audio.
- **Hosted synthesis (optional, paid):** `TTS_ENGINE=deepinfra` sends sentences to Kokoro-82M on DeepInfra (`app/infra/speech/deepinfra_tts.py`, OpenAI-compatible endpoint, $0.99 per million characters). `SpeechService.synthesize` uses it only with `allow_hosted=True`, which the endpoint sets after `HostedSpeechBudget` has counted the characters against the per-account and app-wide daily limits. Past a limit, or when the API fails, the sentence goes through the local queue. Warm-up never calls the paid API. Not yet exercised with a real key.
- `SPEECH_ENABLED=false` turns speech off (the endpoints return 503).

## Deployment

```
Vercel (Next.js) ──HTTPS + Bearer key──► Oracle VM: Caddy :443 ──► backend container :8000
                                                                    ├─ volume tutor-data (SQLite)
                                                                    └─ volume tutor-models (HF cache)
```

- The backend image is CPU-only (`uv sync --extra cpu`, ≈ 0.6 s TTS / ≈ 1 s STT per turn on a desktop CPU with Whisper `small`) and is built on the ARM server itself, so no registry is needed.
- GitHub Actions: path-filtered `backend.yml` / `frontend.yml` run the checks on every push and PR, then deploy `main` (SSH + `deploy/deploy.sh`; `vercel build` + `vercel deploy --prebuilt`).
- Full setup: [DEPLOYMENT.md](DEPLOYMENT.md).

## Repo layout

```
backend/   app/{api, agent, speech, storage, config.py, main.py}, tests/, Dockerfile   (uv, ruff, pytest)
frontend/  src/{app/{onboarding, lesson/[id]}, components, hooks, lib/api}  (Next.js 16, Tailwind 4)
deploy/    compose.yaml, Caddyfile, deploy.sh, backup.sh, .env.example     (server side)
.github/   workflows/{backend,frontend}.yml                                 (CI/CD)
docs/      ARCHITECTURE.md, DEPLOYMENT.md
```

- Frontend calls the backend (`NEXT_PUBLIC_API_URL`) directly with CORS enabled (no Next.js proxy, which can buffer SSE).
- TypeScript API types are generated from the FastAPI OpenAPI schema (`openapi-typescript`).

## Environment notes

- Python 3.12+ via `uv` (system Python is 3.9).
- GPU: RTX 5070 Ti (Blackwell) — needs recent PyTorch/CUDA builds; verify on first speech model run.

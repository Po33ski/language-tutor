# Language Tutor — Project Guidelines

An English-learning app, developed locally and deployed to Vercel (frontend) and an Oracle Cloud VM (backend). An AI tutor (a LangGraph agent on Claude Haiku 5.5) holds a spoken or written conversation lesson on a topic the learner chose, such as job interview preparation. During the lesson it corrects mistakes, teaches vocabulary and raises difficulty gradually. It remembers each learner across lessons through long-term memory.

More detail lives in other docs:
- `docs/ARCHITECTURE.md`: the design (agent, memory layout, voice flow). Update it whenever the design changes.
- `docs/DEPLOYMENT.md`: hosting, Docker, CI/CD, server setup and backups. Update it whenever deployment changes.
- `README.md`: setup instructions and the full API reference (endpoints, SSE events, models, error codes). Update it whenever the API changes.

## Working rules

- **Language:** every project file is in English: code, comments, docstrings, commit messages, docs, UI copy, file names. Chat with the developer happens in **Polish**.
- **Secrets:** API keys go only in `backend/.env`, which is never committed. Never ask the developer to paste a key into chat. Every new setting goes into `.env.example` with its name only.
- **Git:** commit and push only when the developer asks. Before every push, check that no `.env`, `*.db` or `sk-ant-` string is tracked.
- **Verify before reporting done:** run the backend and frontend checks (see Commands). For UI changes, also run the app and test the flow in a browser.
- **Skills:** use `.claude/skills/langgraph` for agent code and `.claude/skills/vercel-react-best-practices` for React/Next code (both in the repo, pinned in `skills-lock.json`). For CI/CD work (`.github/workflows/`, `deploy/`, `backend/Dockerfile`) use the `building-cicd-pipelines` skill.
  - `building-cicd-pipelines` is installed globally on the developer's machine (`~/.claude/skills/`), not in the repo: `npx skills add jeremylongshore/claude-code-plugins-plus-skills --skill building-cicd-pipelines --agent claude-code --copy --global`.
  - It is generic (it suggests staging, registries, Slack and so on). The settled design in `docs/DEPLOYMENT.md` wins: no staging, images built on the VM, no registry, deploy only from `main` after the checks pass.
  - For FastAPI backend design, use the `fastapi-clean-architecture` skill, also installed globally: `npx skills add rafaelkamimura/claude-tools --skill fastapi-clean-architecture --agent claude-code --copy --global`.
  - Take only its general principles from it: thin routers, business logic outside endpoints, domain exceptions, dependencies that point inward, tests with swapped dependencies. This file's decisions win: keep FastAPI `Depends` (`api/deps.py`) and Pydantic models in the domain, the LangGraph store and checkpointer on SQLite, and opaque session tokens. Do not add `dependency-injector`, SQLAlchemy, JWT or Redis, and never copy its `CORS_ORIGINS=["*"]` example.
  - The backend uses its `api` / `domain` / `infra` layering inside `backend/app/` (not `src/`); see the module map.
- **Visual design** (styling, layout, typography of the frontend): use the `frontend-design` skill (Anthropic), also installed globally: `npx skills add anthropics/claude-plugins-official --skill frontend-design --agent claude-code --copy --global`. It guides the look; `vercel-react-best-practices` still governs the React code.

## Product decisions (settled; do not re-ask)

| Topic | Decision |
|---|---|
| Users | Accounts with email + password, **open signup**, **one account = one learner profile** (`users.profile_id` = the store's `user_id`). No email sending yet: no verification, password reset via an admin command. Profiles from before accounts are linked with `claim-profile`. A learner can delete their account (`/account`, confirmed with the password; the email is shown, not typed): the account and all its learning data are removed at once, with no undo. |
| Onboarding | A form, filled once per profile: name, CEFR level (A1–C2), main topic, lesson length (5–30 min, default 15), lesson mode (Chat or Live conversation, default Chat), thinking time (5/7/10 s, default 5 s; shown only for Live conversation), goal, optional preferences. A new lesson asks only for its topic, which defaults to the main topic. The same form, prefilled, is the edit-profile page (`/profile`); it also lets the learner remove preferences the tutor saved. Changes apply from the next lesson. |
| Topics | Lessons are grouped by topic: the lesson's `topic` text, letter case and spacing ignored, with no separate record; a new lesson on a known topic takes its latest lesson's spelling. Each topic has its own history for the tutor (the 3 latest summaries and an "Already practiced" list, from that topic only); the profile, preferences and progress text are shared by all topics. The tutor never repeats an earlier lesson unless asked: when the topic's latest lesson had recurring mistakes, it first asks whether to review them or do something new; otherwise it starts a part of the topic not practiced yet. The home screen has topic pills plus "New topic" and lists the chosen topic's lessons. Details: `docs/ARCHITECTURE.md` → Topics. |
| Lesson | The tutor speaks first. It drives the topic with role-play, asks one question at a time and keeps replies to 2–4 sentences of plain text, because replies are read aloud. |
| Moderation | Every learner message is checked by a local Hugging Face classifier (`unitary/unbiased-toxic-roberta`, CPU, ~30 ms) before the tutor sees it. Blocked: threats, hate, sexual messages, insults aimed at someone. Let through: frustration swearing, untargeted insults, quoted words; the tutor answers rudeness calmly. An LLM classifier is a documented alternative (better context, +0.5–1 s per message). Details: `docs/ARCHITECTURE.md` → Moderation. |
| Lesson length | A countdown in the lesson header (wall clock from `Lesson.created_at`, no pause). The tutor knows the time: it wraps up in the last 20% (1–3 min); after the time is over, its next reply is a goodbye and the lesson ends by itself (summary). A silent learner is not interrupted: the page shows "Time's up" with "End lesson now". Details: `docs/ARCHITECTURE.md` → Lesson length. |
| Corrections | Mentioned briefly and naturally in the reply. Full details (original → corrected + explanation) appear in a side panel. Each correction gives one natural version, never "A / B". |
| Voice | Mic button (Speak/Stop). The transcript is **sent immediately**, with no edit step. Tutor replies are read aloud when "Voice on" is set (the default). Every tutor message has a replay button. Typing is always available too. |
| Lesson mode | Set in the profile (`lesson_mode`: `classic` / `live`) and copied into each new lesson (`Lesson.mode`); a lesson keeps its mode, and a change applies from the next lesson. There is no switch inside a lesson. **Chat** (`classic`): the bubbles, Speak/Stop and typing above. **Live conversation** (`live`): a full-screen spoken conversation like a phone call. A speech detector in the browser listens all the time, sends each answer after a long pause, so the learner has time to think (`answer_pause_seconds` in the profile: 5/7/10 s, default 5 s, never less; copied into `Lesson.answer_pause_seconds`; the status line changes it for the current lesson only; a countdown shows it, "Send now" skips it), and stops the tutor's voice when the learner starts talking; replies are always read aloud; captions, typing and mute are optional. An ended live lesson is shown as its transcript in the chat view. The tutor's prompt does not depend on the mode yet (planned: live-specific rules, after evals). Details: `docs/ARCHITECTURE.md` → Voice flow. |
| Lesson end | An "End lesson" button triggers a summary and a progress update. Lessons left open are ended automatically at backend startup. |
| Framework | Stay on LangGraph via LangChain's `create_agent`, not a hand-written graph and not plain LangChain. |
| Hosting | Frontend on Vercel Hobby; backend in Docker (CPU only) on an Oracle Cloud Always Free ARM VM behind Caddy (HTTPS). GitHub Actions deploys `main` after tests pass. Details: `docs/DEPLOYMENT.md`. |
| Auth | Opaque session tokens (not JWT) sent as `Authorization: Bearer`, kept in localStorage (cookies would be third-party across vercel.app/sslip.io and Safari blocks them); only SHA-256 hashes in `users.db`. Argon2id passwords, NIST SP 800-63B-4 rules (≥ 15 chars, breach check). Everything except health/signup/login needs a session. Daily cost limits per account and app-wide, because signup is open. Details: `docs/ARCHITECTURE.md` → Accounts. |

## Backend (`backend/`)

### Stack

| Area | Technology |
|---|---|
| Language / tooling | Python 3.12 (`uv`; the system Python is 3.9, so always use `uv run`), ruff (line length 100), pytest |
| Web | FastAPI, uvicorn, Pydantic v2, pydantic-settings (`app/config.py` reads `.env`) |
| Agent | LangGraph 1.2.x + LangChain 1.4.x (`create_agent`, middleware, tools), `langchain-anthropic` |
| Persistence | SQLite: `AsyncSqliteSaver` (checkpointer) + `AsyncSqliteStore` (store), from `langgraph-checkpoint-sqlite`. Planned for prod: `PostgresSaver` / `PostgresStore`. |
| Speech | `faster-whisper` (STT), `kokoro` + spaCy `en_core_web_sm` (TTS), torch (extra `gpu`: CUDA build, local dev; extra `cpu`: CPU-only build, server and CI), `soundfile`, `av` |

### AI models

| Role | Model | Runs | Settings |
|---|---|---|---|
| Tutor (each lesson turn) | Claude Haiku 5.5, `anthropic:claude-haiku-5-5` | Anthropic API | `LLM_MODEL`, `TUTOR_EFFORT=low` (fast replies; an eval of 15 sentences showed `low` corrects well) |
| Lesson summary + progress profile | Claude Haiku 5.5 | Anthropic API | `SUMMARY_EFFORT=medium`; ≈ 10 s and ≈ $0.003 per lesson |
| Speech to text | Whisper `large-v3-turbo`: locally with faster-whisper / CTranslate2, on the server hosted by Groq (local `small` as fallback) | local GPU, float16; server: Groq API, fallback CPU int8 | `STT_PROVIDER` (`local` / `groq`), `GROQ_API_KEY`, `GROQ_STT_MODEL`, `WHISPER_MODEL`, `WHISPER_DEVICE=auto` (`cpu` in the image) |
| Moderation | `unitary/unbiased-toxic-roberta` (Detoxify "unbiased", Hugging Face `transformers`) | local and server CPU, ~30 ms per message | `MODERATION_ENABLED`, `MODERATION_MODEL` |
| Text to speech | Kokoro-82M (`hexgrad/Kokoro-82M`), 24 kHz WAV, one request per sentence | local GPU; server CPU (≈ 1 s per sentence) | `TTS_VOICE=af_heart` (first letter = accent: `a` American, `b` British), `TTS_ENGINE=torch` (default, the full model), `onnx` (quantized, optional) or `deepinfra` (hosted, paid, optional) |

- The LLM is created with `init_chat_model("provider:model")`, so the provider can change through configuration alone. Haiku was chosen for cost; it may be replaced later.
- The speech models download from Hugging Face on first run (≈ 2 GB). They load in a background task at startup. Calls block, so they run through `asyncio.to_thread`.

### Module map (`backend/app/`)

Three layers, with dependencies pointing inward: `api` → `domain` ← `infra`. `domain` is plain Python plus Pydantic models: no FastAPI, LangChain, LangGraph, SQLite or HTTP clients, and no `app.config`. `api` never imports `infra`. Only `main.py` and `cli.py` wire the layers together. `tests/test_architecture.py` enforces this.

| Path | Responsibility |
|---|---|
| `main.py` | Composition root: `create_app(settings, model, summarizer, speech_service, moderator)`. The lifespan opens persistence, builds the adapters and the services (`AccountService`, `LessonService`) and starts the background tasks (end stale lessons, warm up speech and moderation). Tests inject fakes through its parameters. |
| `config.py` | `Settings` + `get_settings()`. Data lives in `data/checkpoints.db`, `data/memory.db` and `data/users.db`. |
| `cli.py` | Admin commands: `list-users`, `reset-password`, `claim-profile` (`python -m app.cli`) |
| `api/deps.py` | FastAPI `Depends` aliases: `SettingsDep`, `MemoryDep`, `LessonsDep`, `AccountsDep`, `UsersDep`, `SpeechDep` (503 when speech is disabled). Endpoints never build resources themselves. |
| `api/security.py` | `CurrentSessionDep` / `CurrentUserDep` (session from the Bearer token; 401 otherwise), `daily_quota(kind)` (per-account and app-wide daily limits in `users.db`), `HostedSpeechBudget` (daily characters for the paid speech engine), the in-memory `RateLimiter` (`allow`, or `is_limited` + `record` for failed logins) and `rate_limited(group)` per account: `tutor`, `transcribe`, `synthesize` |
| `api/auth.py` | signup, login, logout, me, password change, account deletion; `AuthLimiters` (signups per IP, failed logins per IP and per email) |
| `api/{health,profiles,lessons,speech}.py` | Routers, all under the `/api` prefix: HTTP schemas and mapping domain errors to status codes. `lessons.py` turns the domain's turn events into SSE. |
| `domain/ports.py` | Protocols the domain needs: `LearnerMemory`, `Tutor`, `Summarizer`, `Moderator`, `SpeechService`, `AccountStore`, `PasswordHasher`, `BreachChecker` |
| `domain/lessons/models.py` | `Lesson`, `LessonStatus`, `LessonSummary`, `Mistake`, `VocabularyItem`, `ChatMessage`, `LessonContext`, `LessonConversation`, `LessonView`, `TurnRequest` |
| `domain/lessons/events.py` | Turn events: `TutorToken`, `MistakeRecorded`, `VocabularyAdded`, `TurnFailed`, `LessonTimeUp`, `TurnDone` (`TutorEvent`, `TurnEvent`) |
| `domain/lessons/errors.py` | Lesson errors (`LessonNotFoundError`, `LessonBusyError`, …), mapped to status codes by `api/lessons.py` |
| `domain/lessons/transcript.py` | `format_transcript`, `lesson_transcript`: a conversation as plain text for the summaries |
| `domain/lessons/topics.py` | `topic_key` (case and spacing ignored), `clean_topic`, `lessons_on_topic` |
| `domain/lessons/service.py` | `LessonService`: create (a known topic keeps its spelling), view, `request_turn` (ownership, 409 cases, moderation), `run_turn` (per-lesson lock, clock), `end` (idempotent; discards a lesson with no learner messages), `end_stale`, `delete_learner_data` (all locks first; 409 while a lesson is running); `_context` copies long-term memory into a new lesson (earlier lessons from the same topic only) |
| `domain/lessons/clock.py` | `LessonClock` (phases `on_track` / `wrap_up` / `time_up`, the clock note) |
| `domain/learners/models.py` | `Profile`, `ProfileCreate`, `Progress`, `EnglishLevel`, `LessonMode`, lesson length limits |
| `domain/accounts/` | `models.py` (`User`, `UserCredentials`), `errors.py` (account errors, `PasswordPolicyError`), `passwords.py` (NIST policy), `service.py` (`AccountService`: register, verify credentials, change password, delete) |
| `domain/moderation/` | `models.py` (`ModerationCategory`, `ModerationVerdict`), `policy.py` (`decide`: thresholds, insults blocked only when addressed; `strip_quoted`, `BLOCKED_MESSAGES`) |
| `infra/agent/graph.py` | `build_model`, `build_tutor_agent` (`create_agent` + middleware `tutor_prompt`, `LessonCompaction`, `MissingToolResults`, `LessonClockNotes`, `end_turn_if_already_replied` and `ToolErrorMiddleware(tool_failed)`) |
| `infra/agent/tutor.py` | `LangGraphTutor` (the `Tutor` port): the initial lesson state, learner messages with clock notes, graph stream → domain events |
| `infra/agent/state.py` | `TutorState(AgentState)`: `user_id`, `profile`, `topic`, `progress`, `previous_summaries`, `mode` (fixed for the lesson, so a prompt built from it stays byte-identical), plus append-only `mistakes` and `vocabulary` lists, and `earlier_summary` + `compacted_messages` for long lessons |
| `infra/agent/prompts.py` | `TUTOR_SYSTEM_PROMPT`, `build_system_prompt(state)` (includes the fixed lesson length and the phase rules), and `KICKOFF_MESSAGE = "[START_LESSON]"` |
| `infra/agent/compaction.py` | `LessonCompaction`: above `LESSON_COMPACT_TOKENS` the oldest turns reach the model as a rolling summary; the state keeps every message |
| `infra/agent/clock_notes.py` | `CLOCK_NOTE_KEY`, `with_clock_notes` and the `LessonClockNotes` middleware that uses it |
| `infra/agent/tool_results.py` | `with_missing_tool_results` and the `MissingToolResults` middleware that uses it: an error result, in the model's view only, for every interrupted tool call |
| `infra/agent/tools.py` | `record_mistake` and `add_vocabulary` return `Command(update=...)` with a `ToolMessage`. `save_preference` writes to the store. |
| `infra/agent/transcript.py` | `thread_config(lesson_id)` and `to_chat_messages`, which hides the kickoff and tool messages and merges consecutive assistant texts |
| `infra/agent/summarizer.py` | `LlmSummarizer`, which produces a structured `LessonSummary` and a progress text of at most 120 words |
| `infra/moderation/classifier.py` | `LocalModerator` (Hugging Face classifier, loaded in the background at startup; fails open) |
| `infra/model_loading.py` | `MODEL_LOAD_LOCK`: models that import `transformers` load one at a time |
| `infra/persistence/` | `connections.py` (`open_persistence`: checkpointer + store), `learner_memory.py` (`LearnerMemoryStore`: profiles, lessons, progress), `users.py` (`UserStore`: aiosqlite on `data/users.db`, users / sessions / daily_usage, schema via `PRAGMA user_version`) |
| `infra/security/passwords.py` | `Argon2Hasher` (Argon2id via pwdlib), `HibpBreachChecker` |
| `infra/speech/` | `stt.py` (`WhisperTranscriber`, local), `groq_stt.py` (`GroqTranscriber`, hosted), `tts.py` (`KokoroSynthesizer`, full PyTorch model), `tts_onnx.py` (`OnnxKokoroSynthesizer`, quantized, opt-in), `deepinfra_tts.py` (`DeepInfraSynthesizer`, hosted and paid, opt-in), `service.py` (`DefaultSpeechService`: Groq or local STT with local fallback, plus Kokoro behind a single-thread FIFO queue), `cuda.py` (CUDA 12 preload) |

### Memory

| Type | Storage | Key | Contents |
|---|---|---|---|
| Short-term | checkpointer, `data/checkpoints.db` | `thread_id = lesson_id` | Full lesson state after every graph step: messages, mistakes, vocabulary |
| Long-term: profile | store, `data/memory.db` | `("profiles",)` / `user_id` | Name, level, main topic, goal, preferences |
| Long-term: lesson | store | `("lessons",)` / `lesson_id` | `user_id`, `topic`, `status` (`active` / `summarized` / `discarded`), `mode` (`classic` / `live`), dates, `summary` |
| Long-term: progress | store | `("users", user_id)` / `"progress"` | A cumulative learner description, rewritten by Haiku after each lesson |

- **Reads:** when a lesson starts (`content: null`), `LessonService._context` copies the profile, the progress text, the 3 most recent summaries of lessons on the same topic and what up to 20 of them practiced into the lesson state. The agent never searches the store mid-lesson.
- **Writes:**
  - The onboarding form creates the profile.
  - The `save_preference` tool writes during a lesson.
  - `LessonService.end` writes the summary, then the progress update.
- The checkpointer and the store use separate SQLite files so their writes never compete for the same lock. `backend/data/` is gitignored. To reset all data, stop the backend and delete that folder.

### API conventions

- One lesson turn is `POST /api/lessons/{id}/messages`. It streams SSE events: `token`, `mistake`, `vocabulary`, `error`, `done`. `content: null` starts the lesson.
- Only one turn runs per lesson at a time, enforced by an `asyncio.Lock` per lesson. A request while the tutor is still answering, or for an ended lesson, gets 409.
- The frontend calls the backend at `NEXT_PUBLIC_API_URL` directly (`localhost:8000` in dev, the production API in prod), with CORS enabled. There is no Next.js proxy, because a proxy can buffer SSE.
- Every endpoint except health, signup and login needs `Authorization: Bearer <session token>`; the frontend adds it in `apiFetch` (`lib/api/client.ts`). Profile endpoints are `/api/profile` (singular, the account's own); lessons are filtered and checked by the account's `profile_id` (someone else's lesson → 404).
- After changing any Pydantic model or endpoint, regenerate the frontend types with `npm run gen:api` while the backend is running. Also update `README.md`.

### Gotchas (hard-won; do not regress)

- **Thinking-block binding (Haiku 5.5):**
  - The system prompt must stay byte-identical for a whole lesson. That is why it is built from lesson state, never from live store reads.
  - `build_model` sets `thinking.block_binding.prefix_mismatch_behavior = "drop_block"` and passes the beta header `thinking-binding-controls-2026-08-01`. Without them, any change to the prompt or tools breaks lessons that are already in progress with a 400 error.
- **Interrupted tool calls:** the API rejects a conversation in which a `tool_use` has no `tool_result` in the next message, so one interrupted call would break the lesson for good. `MissingToolResults` adds the missing results in the model's view; keep it after `LessonCompaction` (which counts messages by their position in the state). `ToolErrorMiddleware(tool_failed)` turns an exception in a tool into an error result, so the learner still gets a reply; the details go to the log, never to the model. Tests: `tests/test_tool_results.py`.
- **Turn limit:** `TURN_STEP_LIMIT` (16, in `graph.py`) is LangGraph's `recursion_limit`: it counts graph steps, not model calls. A model call with tools takes 4 steps, so 16 allows 4 model calls; `create_agent` alone would allow 9,999 steps. Every new `before_model` or `after_model` middleware adds a step per call: raise the limit with it, and keep it a multiple of the steps per call (at 15 a turn fails right after a complete reply). Tests: `tests/test_turn_limit.py`.
- **Lesson clock:** never put the ticking time in the system prompt (it must stay byte-identical). The time goes into each learner message's `additional_kwargs["lesson_clock"]`, rendered for the model by `LessonClockNotes`; keep the rendering deterministic so earlier turns never change.
- **Structured output:** use `with_structured_output(..., method="json_schema")`. The default method forces tool use, and the API rejects forced tool use when thinking is on.
- **Duplicate or empty replies:** Haiku sometimes writes its reply alongside the tool calls and then again after the tool results. The `end_turn_if_already_replied` middleware jumps to the end in that case. Keep it, and keep its test.
- **Kickoff:** a hidden `HumanMessage("[START_LESSON]")` whose id starts with `kickoff-`. `to_chat_messages` removes it from everything the UI shows.
- **Whisper:** use `language="en"`, `vad_filter=True` and **no `initial_prompt`**. A prompt made Whisper fix the learner's grammar, and the mistakes must be kept verbatim.
- **CUDA:** torch (Kokoro) ships CUDA 13, but CTranslate2 (Whisper) needs CUDA 12 cuBLAS. That library comes from `nvidia-cublas-cu12` and is preloaded with `RTLD_GLOBAL` in `infra/speech/cuda.py`.
- **torch extras:** install with `uv sync --extra gpu` (local) or `--extra cpu` (server, CI); they conflict by design. A bare `uv sync` drops cuBLAS. In CI, `uv run` needs `UV_NO_SYNC=1`, or it re-syncs to the CUDA build.
- **espeak-ng path limit:** Kokoro's espeak-ng fails when its data path (inside the venv) is longer than ~160 characters. Keep venvs at short paths (the image uses `/app/.venv`).
- **ONNX Kokoro:** the full PyTorch model stays the default until the developer decides otherwise. `tts_onnx.py` pins the community model's revision and SHA-256. Use only `model_quantized.onnx`: `model_q8f16.onnx` produces broken audio.
- **Paid hosted speech:** the local model stays the default. `SpeechService.synthesize` may call DeepInfra only with `allow_hosted=True`, set by the endpoint after `HostedSpeechBudget` accepts the characters. Never call it from warm-up or without that budget: one account could otherwise send 30 × 1000 characters a minute (`MAX_SYNTHESIS_CHARS`). DeepInfra is not free, and a successful call has not been tested with a real key yet.
- **Model loading:** moderation and Kokoro (PyTorch and ONNX) load their models under `MODEL_LOAD_LOCK` (`infra/model_loading.py`), so their `transformers` imports never run at the same moment. Once, at a production startup, Kokoro failed with `cannot import name 'AlbertModel' from 'transformers'` while both warmed up in parallel threads (likely cause; not reproduced locally). A new model that imports `transformers` should take the same lock.
- **Pinned dependencies:**
  - `av` is pinned `>=14,<16`, because version 16+ breaks faster-whisper 1.2.
  - `en-core-web-sm` is a URL dependency in `pyproject.toml`, because otherwise misaki pip-installs it at runtime.
- **Long lessons:** never delete old messages from state, and do not use LangChain's `SummarizationMiddleware` (it removes them): the chat, the side panel and `to_chat_messages` read the whole conversation from state. `LessonCompaction` changes only the model's view. The summary is a message, never part of the system prompt. Cuts happen only at a learner message, so a tool call is never separated from its result. A failed summary must not cost the learner a reply.
- **Deleting an account:** code that writes learner data under a lesson's lock must re-read the lesson under that lock first and stop if it is gone (`run_turn`, `end`, `end_stale` do); otherwise it brings deleted data back. New per-learner storage must be added to `LessonService.delete_learner_data` (or `UserStore.delete_user`) and to `tests/test_account_deletion.py`, which searches all three databases for leftovers.
- **Changing a profile:** every read-then-write of a profile goes inside `_profile_lock(user_id)` in `learner_memory.py`, because the tutor's tool calls run in parallel and would overwrite each other. The locks are module-level on purpose: the tool creates its own `LearnerMemoryStore`. Do not move the tools into a factory function to share one object: the docstring's indentation is part of the tool description sent to the API, so it changes the request and drops the thinking blocks of lessons in progress. Tests: `tests/test_learner_memory.py`.
- **Auto-ending stale lessons:** lessons are ended automatically only after `STALE_LESSON_HOURS` (6) of inactivity. The threshold keeps `uvicorn --reload` restarts from closing lessons that are in progress.

### Tests (`backend/tests/`)

- Tests never call paid APIs or load real speech models. `conftest.py` provides these fakes:
  - `FakeTutorModel`: a `GenericFakeChatModel` subclass with `bind_tools` returning self and `disable_streaming=True`;
  - `FakeSummarizer`;
  - `FakeSpeech`;
  - `FakeModerator` (blocks messages containing "BLOCK-ME"; always passed, so tests never download the real classifier);
  - the `make_client` fixture, which uses a temporary data dir and signs in a fresh account (`signed_in=False` for an anonymous client; `sign_up(client, email)` switches the client to another account). It turns the breached-password network check off.
- The SSE token filter must accept both `AIMessageChunk` and `AIMessage`, because the fake model does not stream.
- `backend/evals/` holds the paid evals of the tutor (41 cases; code checks plus a Haiku judge). They run the real `LessonService` and agent. `tests/test_evals.py` tests the harness with a fake model. Run them before changing the tutor's prompt, tools, model or effort. DeepEval is not used: its 4.x releases cannot be installed next to `transformers>=5.23`.

## Frontend (`frontend/`)

### Stack

| Area | Technology |
|---|---|
| Framework | **Next.js 16.4.6** (App Router, Turbopack, `cacheComponents` and `partialPrefetching` on). `next` and `eslint-config-next` are pinned to exact versions. |
| UI | React 19.3, TypeScript 5 (`strict`), Tailwind CSS 4. No component library: shared class names live in `src/components/ui.ts`. |
| Visual design | Black, white, grey and one green. Colors are CSS variables in `app/globals.css` (`paper`, `ink`, `surface`, `line`, `muted`, `fern`, `fern-soft`, `danger`, `danger-fill`) with a dark-mode set; use them as Tailwind colors (`bg-surface`, `text-fern`), never raw palette classes like `zinc-*`. Green means practice and progress only: the speak button, corrected wording, the progress note, a completed lesson. Red is for errors (`danger`, text) and for what cannot be undone (`buttonDanger`, `danger-fill`). Font: Atkinson Hyperlegible Next (`next/font`, chosen for letter legibility). Sentence-case labels, no uppercase eyebrows; hairlines and grey surfaces instead of shadowed cards; pills for actions, `rounded-xl` for fields, `rounded-3xl` for large surfaces. |
| API types | `openapi-typescript` generates `src/lib/api/schema.d.ts` from the backend's OpenAPI schema. Never hand-write API types. |
| Browser APIs | `MediaRecorder` (webm/opus, mp4 fallback) for the mic; an `Audio` element for TTS playback; live mode: `@ricky0123/vad-web` (Silero VAD v6 in ONNX Runtime Web, AudioWorklet), pinned to an exact version |
| Runtime | Node 22 |

### Structure (`frontend/src/`)

| Path | Responsibility |
|---|---|
| `app/page.tsx`, `app/onboarding/page.tsx`, `app/lesson/[id]/page.tsx` | Routes: home (the account's profile, progress, lessons), onboarding form, lesson |
| `components/home/`, `components/onboarding/` | Home screen (topic pills, "New topic", the chosen topic's lessons) and onboarding form |
| `lib/topics.ts` | `topicKey` (mirrors the backend's `topic_key`) and `groupByTopic` |
| `components/lesson/` | `lesson-view` (calls `useLesson`, picks the view from `lesson.mode`), `classic-lesson-view` (the chat; also every ended lesson), `live-lesson-view` (the live lesson's frame; starts its `AudioContext` with `useAudioContext`, with a "Start talking" tap when the browser needs one), `live/` (its parts: `live-conversation` with the mute/type/captions controls, `voice-ring`, `live-status` with the pause choice, `captions`, `latest-correction`, `typed-answer`, `round-toggle`), `lesson-chrome` (header, notes column/sheet, `EndLessonDialog`, time-up notice, ended note), `lesson-timer` (countdown + header progress bar; re-renders only itself every second; `wrapUpSeconds` mirrors the backend rule), `message-list` (bubbles + replay), `message-composer` (textarea, Speak/Stop, Send), `feedback-panel` (corrections + vocabulary), `lesson-summary-card` |
| `components/backend-status.tsx` | A warning on the home screen, shown only when the server cannot be reached |
| `components/brand.tsx`, `components/icons.tsx` | The logo (`Wordmark`), the top bar of regular pages (`AppHeader`), inline SVG icons |
| Lesson layout | Wide screens (both modes): conversation + notes column. Below `lg`: the notes open as a bottom sheet (`<dialog>`) from the header, with a green dot for unseen notes. The lesson summary is shown at the end of the conversation. |
| `hooks/use-recorder.ts`, `hooks/use-speaker.ts` | Mic recording; TTS playback. `useSpeaker` reads text sentence by sentence (`startStream().push/finish` while a reply streams, `speak` for replay): synthesis requests run one at a time in order, playback follows through the app's one `<audio>` element (`lib/tutor-audio.ts`), and a generation counter drops cancelled work. `playing` is true while the tutor's voice plays; `unheard` holds what the browser refused to play, and `playUnheard` (from a tap) plays it |
| `hooks/use-lesson.ts` | `useLesson(lessonId)`: one lesson's state and actions for both views (load, kickoff, streamed turns read aloud, queue of answers that arrive mid-turn, clock, ending). A live lesson is always read aloud |
| `hooks/use-modal-dialog.ts` | `useModalDialog(open, onClose)`: the only way to open a modal `<dialog>`; closes it when the page is hidden |
| `hooks/use-notes-sheet.ts`, `hooks/use-audio-context.ts`, `hooks/use-page-visible.ts` | Which notes the learner has seen (the green dot); the live lesson's `AudioContext` and whether it runs; whether the tab is visible |
| `hooks/use-live-listening.ts` | `useLiveListening`: `useHandsFree` plus transcribing finished answers one at a time and sending them; pauses while the tab is hidden |
| `hooks/use-hands-free.ts` | `useHandsFree`: loads the speech detector (dynamic import), opens the mic while `active`, reports `starting / listening / hearing / waiting / unavailable` and the `secondsLeft` of the countdown, calls `onSpeech` (the learner started talking) and `onAnswer` (a finished answer as WAV); `sendNow` ends the answer at once; stricter thresholds while the tutor speaks |
| `scripts/copy-vad-assets.mjs` | Copies the detector's model, worklet and ONNX Runtime `.wasm` from `node_modules` to `public/vad/` (gitignored); runs before `next dev` and `next build` |
| `lib/tutor-audio.ts` | `tutorAudio()` (the one `<audio>` element for the tutor's voice) and `unlockTutorAudio()` (plays silence during a tap so later replies may play; iOS Safari) |
| `lib/sentences.ts` | `takeSentences` (split finished sentences off streamed text; skips short fragments and abbreviations like "Mr.") and `splitSentences` |
| `lib/api/` | `types.ts` (names for the generated `schema.d.ts` types), `client.ts` (`apiFetch`, the `api` object with the REST calls, `ApiError`), `stream.ts` (`streamTutorTurn`, the SSE parser) |
| `lib/stored-value.ts` | `createStoredValue(key)`: localStorage plus `useSyncExternalStore`. Used by `session.ts` and `voice-settings.ts`. |
| `components/auth/auth-gate.tsx`, `lib/session.ts` | `AuthGate` wraps the app in `layout.tsx`: sign-in / create-account screen (`auth-screen.tsx`) until `GET /api/auth/me` confirms the stored session token; then `useAccount()` gives `{account, refresh, signOut, deleteAccount}`. Any 401 clears the token. A new account goes to `/onboarding`. |
| `app/account/page.tsx`, `components/account/` | Change password, sign out, link to the learning profile; `delete-account.tsx`: the delete section and its confirmation dialog |
| `app/profile/page.tsx`, `components/profile/` | `ProfileForm` (shared by onboarding and editing), `ProfileEditor` (loads the profile, `PUT /api/profile`) |

### Conventions and gotchas

- **Next 16 differs from older versions.** Read `frontend/AGENTS.md` and the guides in `frontend/node_modules/next/dist/docs/` before writing Next code. `next dev` rewrites `frontend/AGENTS.md`, so commit that file as it is.
- **Route params:** with `cacheComponents`, the page passes `props.params` (a Promise) into a client component rendered inside `<Suspense>`, which reads it with `use(params)`. Reading params outside Suspense fails with a "runtime data during prerendering" error.
- **Pages are hidden, not unmounted:** with `cacheComponents`, Next keeps the last 3 routes mounted inside React `<Activity>`. State survives navigation, while effects are cleaned up and run again when the page shows, so data loaded in effects refreshes. Pending or status state set before a `router.push` (a "Starting…" button, a "Saved." message) would come back stale: reset it with `useResetWhenHidden` (`hooks/use-reset-when-hidden.ts`, a `useLayoutEffect` cleanup; see Next's "Preserving UI state" guide).
- **Data access:** everything is client-side (`"use client"`) and talks to the backend at `NEXT_PUBLIC_API_URL` (`frontend/.env.local`). There are no Server Actions or route handlers.
- **No native dialogs:** do not use `window.confirm`, `alert` or `prompt`. Browsers may block them (some in-app browsers always do, Chrome after "prevent additional dialogs"), and a blocked `confirm` returns `false` at once, so the action silently does nothing. Use a `<dialog>` with `useModalDialog` (`hooks/use-modal-dialog.ts`), like `EndLessonDialog` in `lesson-chrome.tsx`; do not call `showModal()` yourself. The hook also closes the dialog when its page is hidden. Without that, a dialog open when the learner presses Back either freezes the page shown next (after a reload of the first page) or comes back non-modal. Keep the `<dialog>` mounted and render only its content while open.
- **Overlay placement:** the Next dev overlay and security toast sit at the bottom left, so keep important controls on the right side of the composer.
- **Live mode:**
  - The detector files come from `public/vad/`, filled by `scripts/copy-vad-assets.mjs` (`npm run dev` / `npm run build` run it; plain `next dev` does not). After upgrading `@ricky0123/vad-web` or `onnxruntime-web`, check that the copied file names still match.
  - The CSP needs `'wasm-unsafe-eval'` in `script-src` for the WebAssembly runtime.
  - The `AudioContext` is created when the live view mounts. Coming from "Start lesson" (a client-side navigation after a click) lets it run; after a reload the browser keeps it suspended, so the view shows "Start talking", whose tap resumes it and replays the tutor's last message.
  - **Permission to play the tutor's voice (iOS Safari):** separate from the `AudioContext` and per `<audio>` element: the element must once start playing during a tap. Keep the single shared element (`lib/tutor-audio.ts`) and the `unlockTutorAudio()` calls (home "Start lesson" and lesson links, `onClickCapture` / `onKeyDownCapture` on both lesson views' `<main>`). Without them, a lesson opened again after Safari reloaded the tab in the background was silent while its text appeared. A refused clip shows the "Hear the tutor" notice (`UnheardNotice`) instead of being dropped. Test with Chromium's `--autoplay-policy=user-gesture-required`, and never call `page.evaluate` or locator checks while waiting: Playwright runs them as user gestures, which unlocks playback and hides the problem.
  - The server allows one turn per lesson at a time, so `useLesson().send` queues spoken answers that finish while the tutor is answering and sends them, joined, after the turn.
  - The microphone is released when the learner mutes it, while the lesson is being summarized, while the tab is hidden and when the lesson ends. An unfinished answer is sent on mute and when the tab is hidden, and dropped when the lesson ends or the page is left.
  - The long pause applies only once the detector heard clear speech and while the tutor is silent; otherwise 1.5 s (`NOISE_PAUSE_MS`). The detector adds up speech-like frames until a pause that long, so with 5 s everywhere a few clicks or echoes of the tutor's voice add up to an answer and interrupt the tutor (measured with the library's frame processor).
  - The pause is a profile field, not one of the `preferences`: those go into the tutor's prompt, and this is only for the frontend. The choices are in `lib/answer-pause.ts`; the backend accepts 5–10.
  - `useHandsFree` counts speech frames itself instead of using `onSpeechRealStart`: the library compares the count for equality, so the event never fires when the thresholds change while the learner is starting to talk.
  - Tested only in headless Chromium with a fake microphone (`--use-file-for-fake-audio-capture`). Echo cancellation with loudspeakers and iOS Safari still need checking on real devices.
- **npm audit:** the remaining audit findings are dev-only, in the lint dependencies. Do not run `npm audit fix --force`: it downgrades `eslint-config-next`.
- **No frontend test suite yet.** To verify UI flows, use an ad-hoc `playwright-core` script with headless Chromium. Chromium flags `--use-fake-device-for-media-stream` and `--use-file-for-fake-audio-capture=<wav>` stand in for the microphone. These scripts are not committed.

## Commands

| Task | Command |
|---|---|
| Backend dev server | `cd backend && uv run uvicorn app.main:app --reload --port 8000` |
| Backend checks | `cd backend && uv run ruff check . && uv run ruff format --check . && uv run pytest` |
| Frontend dev server | `cd frontend && npm run dev` (http://localhost:3000) |
| Backend setup | `cd backend && uv sync --extra gpu` (`--extra cpu` without an NVIDIA GPU) |
| Frontend checks | `cd frontend && npm run lint && npx tsc --noEmit` (on a clean checkout run `npx next typegen` first) |
| Regenerate API types (backend running) | `cd frontend && npm run gen:api` |
| Interactive API docs | http://localhost:8000/docs |
| Tutor evals (real model, **paid**; never in CI) | `cd backend && uv run python -m evals.run` (`--list` and `--export-cases` are free; see `backend/evals/README.md`) |

## Production deployment

Full setup guide: `docs/DEPLOYMENT.md`. Live state:

| What | Where |
|---|---|
| Frontend | https://language-tutor-sigma.vercel.app (Vercel Hobby, project `language-tutor`, scope `tutor-16ad`). Per-deployment URLs change every deploy; always use this alias. |
| Backend | https://92-5-78-54.sslip.io (Caddy → backend container). Health, signup and login are public; everything else needs a session. |
| Server | Oracle Cloud Always Free, `VM.Standard.A1.Flex` (ARM, 4 OCPU, 12 GB, 100 GB disk), Ubuntu 24.04 aarch64, IP `92.5.78.54`, user `ubuntu`. Network: VCN `tutor-vcn`, public subnet; ports 80/443 open in its *Default Security List* and in iptables. |
| Code on the server | `~/language-tutor`, a clone over a read-only deploy key (`~/.ssh/github_deploy`). CI checks out the deployed commit detached. |
| Server secrets | `~/language-tutor/deploy/.env` (mode 600): `API_DOMAIN`, `ANTHROPIC_API_KEY`, `CORS_ORIGINS=["https://language-tutor-sigma.vercel.app"]`, `STT_PROVIDER=groq`, `GROQ_API_KEY`, `WHISPER_MODEL=small` (fallback). Never print it or read secrets from it into the chat. |
| Data | Docker volumes `tutor-data` (SQLite: checkpoints, memory, users) and `tutor-models` (HF cache); `caddy-data` holds the TLS certificate (Let's Encrypt, auto-renewed). |
| GitHub Actions | Secrets `SSH_PRIVATE_KEY`, `SSH_KNOWN_HOSTS`, `SSH_HOST`, `SSH_USER`, `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`; variable `API_URL`. Vercel env: `NEXT_PUBLIC_API_URL` (production). |

- **Flow:** push to `main` → path-filtered `backend.yml` (`backend/**`, `deploy/**`) / `frontend.yml` (`frontend/**`) run the checks, then deploy. PRs and other branches only run the checks. Manual redeploy: Actions → Run workflow on `main`.
- **Server access from this machine:** `ssh -i ~/.ssh/language-tutor-ci -o IdentitiesOnly=yes ubuntu@92.5.78.54` works non-interactively (the CI key). The developer's own key (`~/.ssh/id_ed25519`) has a passphrase. Ask before changing anything on the server.
- **Account admin on the server:** `docker compose exec backend python -m app.cli list-users | reset-password EMAIL | claim-profile EMAIL` (see `docs/DEPLOYMENT.md` → Accounts).
- **Manual on the server:** changes to `deploy/.env` (then `cd ~/language-tutor/deploy && docker compose up -d`), OS updates, a new setting that needs a value. Logs: `docker compose logs -f backend`.
- **Not set up yet:** the nightly backup cron (`deploy/backup.sh`) and an Anthropic spend limit.
- **Gotchas:**
  - `NEXT_PUBLIC_API_URL` is inlined at build time: change it in Vercel, then redeploy the frontend.
  - `CORS_ORIGINS` must list the Vercel production alias, not a per-deployment URL.
  - Oracle's instance wizard cannot give a public IP when it creates the VCN itself: create the VCN first ("Create VCN with Internet Connectivity"), then pick its public subnet.
  - Ingress rules go into the public subnet's *Default Security List*; the wizard also creates a private-subnet list that looks similar (SSH only from `10.0.0.0/16`).
  - iptables: the `REJECT` rule is at a different position on different image builds; insert the HTTP/HTTPS rules above it (see `docs/DEPLOYMENT.md`).
  - Free Oracle accounts reclaim instances idle (CPU, network and memory all < 20%) for 7 days; 12 GB RAM keeps memory use above that with the speech models loaded.
  - `deploy/Caddyfile` is a single-file bind mount: after `git checkout` a running Caddy keeps the old file. `deploy.sh` validates and restarts Caddy when the file differs; keep that step if the mount or the deploy changes.
  - `astral-sh/setup-uv` has no floating major tag: pin a full version (`v10.3.3`).
  - The CSP in `frontend/next.config.ts` limits `connect-src` to the site and `NEXT_PUBLIC_API_URL`'s origin: a new external service the browser calls must be added there.
  - Groq detects the audio format from the upload's file name; `groq_stt.upload_filename` names it after the magic bytes (WebM from Chrome/Android, MP4 from Safari/iOS).

## Environment

- Windows + WSL2 (Linux). GPU: NVIDIA RTX 5070 Ti (Blackwell, sm_120), which needs recent torch/CUDA builds.
- Speed on this machine: Whisper ≈ 1 s per answer, Kokoro ≈ 0.05 s per reply once warm. On a desktop CPU only: Kokoro ≈ 0.6 s per 5 s reply, Whisper `small` ≈ 1.1 s, `large-v3-turbo` ≈ 2.5 s; expect 2–4× slower on the server's 4 Ampere cores.

## Not done yet (ideas, only on request)

- PostgreSQL for prod
- Email: address verification and password reset links (needs an own domain + a mail service)
- Data export
- Bot protection on signup (e.g. Cloudflare Turnstile) if spam accounts appear
- A mobile app (React Native/Expo or a PWA) on top of the same API
- Prompt caching
- Retry after a failed tutor turn
- Deleting only the learning profile (deleting the whole account exists)
- Frontend tests (CI runs lint, tsc and build only)

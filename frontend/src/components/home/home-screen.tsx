"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { AppHeader } from "@/components/brand";
import { BackendStatus } from "@/components/backend-status";
import { CheckIcon, ChevronRightIcon, UserIcon } from "@/components/icons";
import {
  buttonPrimary,
  errorText,
  fieldLabel,
  hint,
  iconButton,
  input,
  pageTitle,
  panel,
  sectionTitle,
  textLink,
} from "@/components/ui";
import { useAccount } from "@/components/auth/auth-gate";
import { useResetWhenHidden } from "@/hooks/use-reset-when-hidden";
import { api } from "@/lib/api/client";
import type { Lesson, Profile, Progress } from "@/lib/api/types";
import { groupByTopic, topicKey, type TopicGroup } from "@/lib/topics";
import { unlockTutorAudio } from "@/lib/tutor-audio";

export function HomeScreen() {
  const { account } = useAccount();

  return (
    <>
      <AppHeader
        action={
          <Link
            href="/account"
            className={`${iconButton} sm:w-auto sm:gap-2 sm:px-4 sm:text-[15px] sm:font-semibold`}
            aria-label="Account"
            title={account.email}
          >
            <UserIcon />
            <span className="hidden sm:inline">Account</span>
          </Link>
        }
      />
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 pb-16 pt-8 sm:px-6 sm:pt-12">
        <BackendStatus />
        {account.has_profile ? <ProfileLoader /> : <Welcome />}
      </main>
    </>
  );
}

function Welcome() {
  return (
    <section className="flex flex-col items-start gap-4">
      <h1 className={pageTitle}>Welcome</h1>
      <p className="max-w-[60ch] text-[17px] leading-relaxed text-muted">
        Set up your profile so the tutor can plan lessons at your level and on the topics
        you need. It takes a minute.
      </p>
      <Link href="/onboarding" className={buttonPrimary}>
        Set up my profile
      </Link>
    </section>
  );
}

function ProfileLoader() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .getProfile()
      .then(setProfile)
      .catch(() => setError("Could not load your profile. Reload the page to try again."));
  }, []);

  if (error) return <p className={errorText}>{error}</p>;
  if (!profile) {
    return (
      <p className={hint} role="status">
        Loading your profile…
      </p>
    );
  }
  return <ProfileHome profile={profile} />;
}

// The "New topic" choice, next to the keys of the learner's topics.
const NEW_TOPIC = "new-topic";

function ProfileHome({ profile }: { profile: Profile }) {
  const router = useRouter();
  // A topic key or NEW_TOPIC; null until the learner picks one, which shows the latest topic.
  const [chosen, setChosen] = useState<string | null>(null);
  const [newTopic, setNewTopic] = useState("");
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // null while loading: the topics come from the lessons.
  const [lessons, setLessons] = useState<Lesson[] | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  // After "Start lesson" this page stays mounted, only hidden: start fresh on the way back.
  useResetWhenHidden(() => {
    setStarting(false);
    setNewTopic("");
    setError(null);
  });

  useEffect(() => {
    // Independent requests: run them in parallel.
    api
      .listLessons()
      // Discarded lessons were never really started, so they are not worth listing.
      .then((all) => setLessons(all.filter((lesson) => lesson.status !== "discarded")))
      .catch(() => setLessons([]));
    api
      .getProgress()
      .then(setProgress)
      .catch(() => setProgress(null));
  }, [profile.id]);

  // Each topic has its own lessons; the tutor builds on earlier lessons of the same topic.
  const topics = groupByTopic(lessons ?? [], profile.main_topic);
  const writingNewTopic = chosen === NEW_TOPIC;
  const selected =
    lessons === null || writingNewTopic
      ? null
      : (topics.find((group) => group.key === chosen) ?? topics[0]);

  async function startLesson(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Still inside the tap: lets the tutor's voice play later (iOS Safari).
    unlockTutorAudio();
    setStarting(true);
    setError(null);
    try {
      const lesson = await api.createLesson(selected ? selected.title : newTopic.trim());
      // Back on this page, show the topic just practiced, also when it is a new one.
      setChosen(topicKey(lesson.topic));
      router.push(`/lesson/${lesson.id}`);
    } catch {
      setError("Could not start the lesson. Try again.");
      setStarting(false);
    }
  }

  const startButton = (
    <button type="submit" className={`${buttonPrimary} shrink-0`} disabled={starting}>
      {starting ? "Starting…" : "Start lesson"}
    </button>
  );

  return (
    <div className="flex flex-col gap-12">
      <section className="flex flex-col gap-6">
        <header className="flex flex-col gap-2">
          <h1 className={pageTitle}>Hi, {profile.name}</h1>
          <p className="text-[17px] text-muted">What would you like to practice today?</p>
          <p className="text-sm text-muted">
            Level {profile.level}, {profile.lesson_minutes}-minute{" "}
            {profile.lesson_mode === "live" ? "live conversations" : "lessons"}.{" "}
            <Link href="/profile" className={textLink}>
              Edit profile
            </Link>
          </p>
        </header>

        {lessons === null ? (
          <p className={`${panel} ${hint}`} role="status">
            Loading your topics…
          </p>
        ) : (
          <form onSubmit={startLesson} className={`${panel} flex flex-col gap-4`}>
            <fieldset>
              <legend className={`${fieldLabel} mb-3`}>Lesson topic</legend>
              <div className="flex flex-wrap gap-2">
                {topics.map((group) => (
                  <TopicChoice
                    key={group.key}
                    label={group.title}
                    lessonCount={group.lessons.length}
                    checked={selected?.key === group.key}
                    onSelect={() => setChosen(group.key)}
                  />
                ))}
                <TopicChoice
                  label="New topic"
                  checked={writingNewTopic}
                  onSelect={() => setChosen(NEW_TOPIC)}
                />
              </div>
            </fieldset>

            {selected ? (
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-[15px] text-muted">{topicNote(selected)}</p>
                {startButton}
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                <label htmlFor="new-topic" className={fieldLabel}>
                  What do you want to practice?
                </label>
                <div className="flex flex-col gap-3 sm:flex-row">
                  <input
                    id="new-topic"
                    className={`${input} sm:flex-1`}
                    value={newTopic}
                    onChange={(event) => setNewTopic(event.target.value)}
                    placeholder="e.g. Small talk at work"
                    required
                    maxLength={200}
                  />
                  {startButton}
                </div>
                <p className={hint}>
                  A new topic gets its own lessons. Your tutor still knows your level and
                  preferences.
                </p>
              </div>
            )}
            {error ? <p className={errorText}>{error}</p> : null}
          </form>
        )}
      </section>

      {progress ? (
        <section className="flex flex-col gap-3">
          <h2 className={sectionTitle}>What your tutor has noticed</h2>
          <p className="max-w-[62ch] whitespace-pre-line border-l-2 border-fern pl-4 text-[17px] leading-relaxed">
            {progress.text}
          </p>
          <p className={`${hint} pl-[18px]`}>Updated after every lesson.</p>
        </section>
      ) : null}

      {selected ? (
        <section className="flex flex-col gap-3">
          <h2 className={sectionTitle}>Lessons on this topic</h2>
          {selected.lessons.length > 0 ? (
            <ul className="divide-y divide-line border-y border-line">
              {selected.lessons.map((lesson) => (
                <li key={lesson.id}>
                  <LessonRow lesson={lesson} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="max-w-[60ch] border-y border-line py-5 text-muted">
              No lessons on this topic yet. Start one above. When a lesson ends, the tutor
              writes a short summary and uses it to plan the next lesson on the topic.
            </p>
          )}
        </section>
      ) : null}
    </div>
  );
}

const dateFormat = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
});

function topicNote(group: TopicGroup): string {
  const count = group.lessons.length;
  if (count === 0) return "No lessons on this topic yet.";
  const last = dateFormat.format(new Date(group.lessons[0].created_at));
  return `${count} ${count === 1 ? "lesson" : "lessons"} so far, the last on ${last}. Your tutor picks up where you left off.`;
}

const topicChoice =
  "group inline-flex min-h-10 max-w-full cursor-pointer items-center gap-2 rounded-full border border-line bg-paper px-4 text-[15px] font-semibold transition-colors hover:border-ink has-checked:border-ink has-checked:bg-ink has-checked:text-paper has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-fern";

function TopicChoice({
  label,
  lessonCount = 0,
  checked,
  onSelect,
}: {
  label: string;
  lessonCount?: number;
  checked: boolean;
  onSelect: () => void;
}) {
  return (
    <label className={topicChoice}>
      <input
        type="radio"
        name="topic"
        checked={checked}
        onChange={onSelect}
        className="sr-only"
      />
      <span className="truncate">{label}</span>
      {lessonCount > 0 ? (
        <span className="text-sm font-normal text-muted group-has-checked:text-paper/75">
          {lessonCount}
          <span className="sr-only"> {lessonCount === 1 ? "lesson" : "lessons"}</span>
        </span>
      ) : null}
    </label>
  );
}

function LessonRow({ lesson }: { lesson: Lesson }) {
  const completed = lesson.status === "summarized";
  return (
    <Link
      href={`/lesson/${lesson.id}`}
      // In a lesson opened again the tutor does not speak first, so no tap comes right
      // before its next reply: this one has to let the voice play (iOS Safari).
      onClick={unlockTutorAudio}
      className="-mx-2 flex items-center gap-4 rounded-xl px-2 py-4 transition-colors hover:bg-surface"
    >
      <span
        className={`flex size-8 shrink-0 items-center justify-center rounded-full ${
          completed ? "bg-fern-soft text-fern" : "border-2 border-ink"
        }`}
        aria-hidden
      >
        {completed ? <CheckIcon /> : <span className="size-2 rounded-full bg-ink" />}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        {/* Older summaries and unfinished lessons have no title of their own. */}
        <span className="truncate font-semibold">{lesson.summary?.title || lesson.topic}</span>
        <span className="text-sm text-muted">
          {completed ? "Completed" : "In progress"}, {dateFormat.format(new Date(lesson.created_at))}
        </span>
      </span>
      <ChevronRightIcon className="size-5 shrink-0 text-muted" />
    </Link>
  );
}

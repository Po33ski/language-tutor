"""Lesson use cases: starting, running one turn at a time, ending, deleting."""

import asyncio
import logging
from collections import defaultdict
from collections.abc import AsyncIterator, Sequence
from contextlib import AsyncExitStack
from datetime import UTC, datetime, timedelta

from app.domain.lessons.clock import ClockPhase, LessonClock
from app.domain.lessons.errors import (
    EmptyMessageError,
    LessonBusyError,
    LessonEndedError,
    LessonNotFoundError,
    LessonSummaryError,
    ProfileRequiredError,
)
from app.domain.lessons.events import LessonTimeUp, TurnDone, TurnEvent, TurnFailed
from app.domain.lessons.models import (
    Lesson,
    LessonContext,
    LessonStatus,
    LessonSummary,
    LessonView,
    TurnRequest,
)
from app.domain.lessons.topics import clean_topic, lessons_on_topic
from app.domain.lessons.transcript import lesson_transcript
from app.domain.ports import LearnerMemory, Moderator, Summarizer, Tutor

logger = logging.getLogger(__name__)

# How many earlier lessons on a topic the tutor sees in its "Already practiced" list.
PRACTICED_LESSONS_LIMIT = 20


def _now() -> datetime:
    return datetime.now(UTC)


def _clock(lesson: Lesson) -> LessonClock | None:
    if lesson.duration_minutes is None:
        return None
    return LessonClock.at(lesson.created_at, lesson.duration_minutes, _now())


def _summary_entry(lesson: Lesson, summary: LessonSummary) -> dict:
    """An earlier lesson's summary, ready for the tutor's prompt."""
    return {"topic": lesson.topic, "date": lesson.created_at.date().isoformat()} | (
        summary.model_dump()
    )


def _practiced_entry(lesson: Lesson, summary: LessonSummary) -> dict:
    return {"date": lesson.created_at.date().isoformat(), "practiced": summary.practiced}


class LessonService:
    def __init__(
        self,
        memory: LearnerMemory,
        tutor: Tutor,
        summarizer: Summarizer,
        moderator: Moderator | None,
        recent_summaries_count: int,
    ) -> None:
        self._memory = memory
        self._tutor = tutor
        self._summarizer = summarizer
        self._moderator = moderator  # None when moderation is off
        self._recent_summaries_count = recent_summaries_count
        # One lock per lesson, so a lesson never runs two agent turns at once.
        self._locks: defaultdict[str, asyncio.Lock] = defaultdict(asyncio.Lock)

    async def create(self, profile_id: str, topic: str | None) -> Lesson:
        """A new lesson; its topic defaults to the profile's main topic.

        A topic practiced before keeps the spelling of its latest lesson, so all lessons on
        one topic carry the same name.
        """
        profile = await self._memory.get_profile(profile_id)
        if profile is None:
            raise ProfileRequiredError
        topic = clean_topic(topic or "") or clean_topic(profile.main_topic)
        earlier = lessons_on_topic(await self._memory.list_lessons(profile.id), topic)
        if earlier:
            topic = earlier[0].topic
        return await self._memory.create_lesson(
            profile.id,
            topic,
            profile.lesson_minutes,
            profile.lesson_mode,
            profile.answer_pause_seconds,
        )

    async def list_for_learner(self, profile_id: str) -> list[Lesson]:
        return await self._memory.list_lessons(profile_id)

    async def _owned(self, lesson_id: str, profile_id: str) -> Lesson:
        """Someone else's lesson is reported as missing, so lesson ids cannot be probed."""
        lesson = await self._memory.get_lesson(lesson_id)
        if lesson is None or lesson.user_id != profile_id:
            raise LessonNotFoundError
        return lesson

    async def view(self, lesson_id: str, profile_id: str) -> LessonView:
        lesson = await self._owned(lesson_id, profile_id)
        conversation = await self._tutor.conversation(lesson_id)
        clock = _clock(lesson) if lesson.status == LessonStatus.ACTIVE else None
        return LessonView(
            lesson=lesson,
            conversation=conversation,
            time_left_seconds=round(clock.remaining_seconds) if clock else None,
        )

    # --- One tutor turn ----------------------------------------------------------

    async def request_turn(
        self, lesson_id: str, profile_id: str, content: str | None
    ) -> TurnRequest:
        """Check that a turn can run. `content=None` asks the tutor to open the lesson."""
        lesson = await self._owned(lesson_id, profile_id)
        if lesson.status != LessonStatus.ACTIVE:
            raise LessonEndedError
        if self._locks[lesson_id].locked():
            raise LessonBusyError
        if content is None:
            return TurnRequest(lesson)
        if not content.strip():
            raise EmptyMessageError
        if self._moderator is not None:
            verdict = await self._moderator.check(content)
            if not verdict.allowed:
                return TurnRequest(lesson, blocked=verdict)
        return TurnRequest(lesson)

    async def run_turn(self, lesson: Lesson, content: str | None) -> AsyncIterator[TurnEvent]:
        """Run one turn under the lesson's lock and yield what happens."""
        is_kickoff = content is None
        async with self._locks[lesson.id]:
            # The account may have been deleted since the request was checked: running the
            # turn anyway would store a new conversation.
            if await self._memory.get_lesson(lesson.id) is None:
                yield TurnFailed("This lesson no longer exists.")
                return

            # Checked under the lock so two simultaneous kickoffs cannot both run.
            conversation = await self._tutor.conversation(lesson.id)
            if is_kickoff and conversation.started:
                yield TurnDone()
                return
            if not is_kickoff and not conversation.started:
                yield TurnFailed("The lesson has not started yet.")
                return

            # The clock is read when the turn runs, under the lock.
            clock = None if is_kickoff else _clock(lesson)
            events = (
                self._tutor.start(lesson.id, await self._context(lesson))
                if is_kickoff
                else self._tutor.reply(lesson.id, content.strip(), clock.note() if clock else None)
            )
            try:
                async for event in events:
                    yield event
            except Exception:
                logger.exception("Tutor turn failed for lesson %s", lesson.id)
                yield TurnFailed("The tutor could not answer. Try again.")
                return
            if clock is not None and clock.phase is ClockPhase.TIME_UP:
                yield LessonTimeUp()
            yield TurnDone()

    async def _context(self, lesson: Lesson) -> LessonContext:
        """Learner context copied from long-term memory into the lesson at its start.

        The profile and the progress text are the learner's; earlier lessons come from this
        lesson's topic only, because each topic has its own history.
        """
        profile = await self._memory.get_profile(lesson.user_id)
        progress = await self._memory.get_progress(lesson.user_id)
        lessons = await self._memory.list_lessons(lesson.user_id)  # newest first
        earlier = [
            (other, other.summary)
            for other in lessons_on_topic(lessons, lesson.topic)
            if other.summary is not None and other.id != lesson.id
        ][:PRACTICED_LESSONS_LIMIT]
        recent = earlier[: self._recent_summaries_count]
        return LessonContext(
            user_id=lesson.user_id,
            profile=profile,
            topic=lesson.topic,
            progress=progress.text if progress else "",
            previous_summaries=[_summary_entry(*entry) for entry in reversed(recent)],
            lesson_minutes=lesson.duration_minutes,
            mode=lesson.mode,
            practiced_before=[_practiced_entry(*entry) for entry in reversed(earlier)],
        )

    # --- Ending ------------------------------------------------------------------

    async def end(self, lesson_id: str, profile_id: str) -> Lesson:
        """End the lesson and save its summary to long-term memory. Safe to call twice."""
        await self._owned(lesson_id, profile_id)
        lock = self._locks[lesson_id]
        if lock.locked():
            raise LessonBusyError
        async with lock:
            # Re-read under the lock: a concurrent request may have ended it already.
            lesson = await self._owned(lesson_id, profile_id)
            try:
                return await self._finish(lesson)
            except Exception as error:
                logger.exception("Summarizing lesson %s failed", lesson_id)
                raise LessonSummaryError from error

    async def _finish(self, lesson: Lesson) -> Lesson:
        """Summarize a lesson into long-term memory. Ending an ended lesson is a no-op.

        A lesson where the learner never wrote anything is discarded instead of summarized.
        """
        if lesson.status != LessonStatus.ACTIVE:
            return lesson

        conversation = await self._tutor.conversation(lesson.id)
        messages = conversation.messages
        profile = await self._memory.get_profile(lesson.user_id)
        lesson.ended_at = _now()

        if profile is None or not any(message.role == "user" for message in messages):
            lesson.status = LessonStatus.DISCARDED
            await self._memory.save_lesson(lesson)
            return lesson

        lesson.summary = await self._summarizer.summarize(
            profile=profile,
            topic=lesson.topic,
            transcript=lesson_transcript(conversation),
            mistakes=conversation.mistakes,
            vocabulary=conversation.vocabulary,
        )
        lesson.status = LessonStatus.SUMMARIZED
        await self._memory.save_lesson(lesson)

        # The lesson summary is already saved; a failed progress update must not undo it.
        try:
            previous = await self._memory.get_progress(lesson.user_id)
            text = await self._summarizer.update_progress(
                profile=profile,
                previous=previous.text if previous else "",
                date=lesson.created_at.date().isoformat(),
                topic=lesson.topic,
                summary=lesson.summary,
            )
            await self._memory.set_progress(lesson.user_id, text)
        except Exception:
            logger.exception("Progress update failed after lesson %s", lesson.id)
        return lesson

    async def end_stale(self, max_idle: timedelta) -> int:
        """End lessons that were left open (e.g. the tab was closed). Returns how many."""
        now = _now()
        ended = 0
        for lesson in await self._memory.list_active_lessons():
            conversation = await self._tutor.conversation(lesson.id)
            # A lesson's last checkpoint marks its last activity.
            last_activity = conversation.last_activity or lesson.created_at
            if now - last_activity < max_idle:
                continue
            try:
                async with self._locks[lesson.id]:
                    # Re-read under the lock: it may have been ended or deleted meanwhile,
                    # and saving a deleted lesson would bring it back.
                    current = await self._memory.get_lesson(lesson.id)
                    if current is None:
                        continue
                    await self._finish(current)
                ended += 1
            except Exception:
                logger.exception("Could not end stale lesson %s", lesson.id)
        return ended

    # --- Deleting ----------------------------------------------------------------

    async def delete_learner_data(self, profile_id: str) -> None:
        """Delete everything stored about a learner: lessons with their conversations, the
        progress text and the profile. Safe to repeat after a failure.

        Raises `LessonBusyError` while the tutor is answering in, or summarizing, one of the
        lessons: what it writes at the end would otherwise outlive the deletion.
        """
        # In batches, because one listing may not hold every lesson.
        while lessons := await self._memory.list_lessons(profile_id):
            await self._delete_lessons(lessons)
        await self._memory.delete_learner(profile_id)

    async def _delete_lessons(self, lessons: Sequence[Lesson]) -> None:
        locks = [self._locks[lesson.id] for lesson in lessons]
        if any(lock.locked() for lock in locks):
            raise LessonBusyError
        async with AsyncExitStack() as held:
            # Taking a free lock does not yield to other tasks, so all of them are still free.
            for lock in locks:
                await held.enter_async_context(lock)
            for lesson in lessons:
                # The conversation first: the lesson record is the only way to find it.
                await self._tutor.forget(lesson.id)
                await self._memory.delete_lesson(lesson.id)
        for lesson in lessons:
            self._locks.pop(lesson.id, None)

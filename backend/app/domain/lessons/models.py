"""Lessons: what is stored about them and what a lesson's conversation holds."""

from dataclasses import dataclass, field
from datetime import datetime
from enum import StrEnum
from typing import Literal, TypedDict

from pydantic import BaseModel, Field, model_validator

from app.domain.learners.models import DEFAULT_ANSWER_PAUSE_SECONDS, LessonMode, Profile
from app.domain.moderation.models import ModerationVerdict


class Mistake(TypedDict):
    original: str
    corrected: str
    explanation: str


class VocabularyItem(TypedDict):
    word: str
    meaning: str
    example: str


class ChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str


class LessonStatus(StrEnum):
    ACTIVE = "active"
    SUMMARIZED = "summarized"
    # Ended before the learner said anything, so there was nothing to summarize.
    DISCARDED = "discarded"


class LessonSummary(BaseModel):
    """Structured summary of one finished lesson."""

    summary: str = Field(description="2-3 sentences describing the lesson.")
    title: str = Field(
        description=(
            "A short name for what this lesson practiced, 2-6 words, "
            "e.g. 'Talking about salary expectations'."
        )
    )
    practiced: list[str] = Field(description="Skills and situations practiced.")
    recurring_mistakes: list[str] = Field(description="Mistakes the learner made repeatedly.")
    vocabulary: list[str] = Field(description="New words and phrases introduced.")
    next_steps: list[str] = Field(
        description=(
            "Ideas for the next lesson on this topic: situations or questions not practiced "
            "yet, and at most one skill to keep practicing."
        )
    )

    @model_validator(mode="before")
    @classmethod
    def _untitled(cls, data: object) -> object:
        """Summaries saved before lessons had a title get an empty one."""
        if isinstance(data, dict) and "title" not in data:
            return {**data, "title": ""}
        return data


class Lesson(BaseModel):
    id: str
    user_id: str
    topic: str
    status: LessonStatus = LessonStatus.ACTIVE
    # The lesson clock starts here (the tutor's opening turn follows at once).
    created_at: datetime
    # Copied from the profile when the lesson is created; None for older lessons.
    duration_minutes: int | None = None
    # Copied from the profile when the lesson is created; fixed for the whole lesson.
    mode: LessonMode = LessonMode.CLASSIC
    # Copied from the profile when the lesson is created; used by live lessons.
    answer_pause_seconds: int = DEFAULT_ANSWER_PAUSE_SECONDS
    ended_at: datetime | None = None
    summary: LessonSummary | None = None


@dataclass(frozen=True)
class LessonContext:
    """Learner context copied from long-term memory into a lesson when it starts."""

    user_id: str
    profile: Profile | None
    topic: str
    progress: str
    # Earlier lessons on the same topic only, oldest first: the most recent summaries in
    # full, and what each lesson practiced.
    previous_summaries: list[dict]
    lesson_minutes: int | None
    mode: LessonMode = LessonMode.CLASSIC
    practiced_before: list[dict] = field(default_factory=list)


@dataclass(frozen=True)
class LessonConversation:
    """A lesson's conversation so far, as the tutor runtime has stored it."""

    started: bool
    messages: list[ChatMessage]
    mistakes: list[Mistake]
    vocabulary: list[VocabularyItem]
    # When the lesson's state last changed; None before the first turn.
    last_activity: datetime | None
    # Long lessons: the summary of the oldest turns, and the turns after it.
    earlier_summary: str
    recent_messages: list[ChatMessage]


@dataclass(frozen=True)
class LessonView:
    lesson: Lesson
    conversation: LessonConversation
    # Measured by the server; None for ended lessons and lessons without a planned length.
    time_left_seconds: int | None


@dataclass(frozen=True)
class TurnRequest:
    """An accepted request for a turn; `blocked` is set when moderation stopped the text."""

    lesson: Lesson
    blocked: ModerationVerdict | None = None

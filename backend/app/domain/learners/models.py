"""The learner: the profile from the onboarding form and the progress description."""

from datetime import datetime
from enum import StrEnum

from pydantic import BaseModel, Field


class EnglishLevel(StrEnum):
    A1 = "A1"
    A2 = "A2"
    B1 = "B1"
    B2 = "B2"
    C1 = "C1"
    C2 = "C2"


class LessonMode(StrEnum):
    """How lessons are held: a chat with a mic button, or a spoken conversation."""

    CLASSIC = "classic"
    LIVE = "live"


MIN_LESSON_MINUTES = 5
MAX_LESSON_MINUTES = 30
DEFAULT_LESSON_MINUTES = 15

MIN_ANSWER_PAUSE_SECONDS = 5
MAX_ANSWER_PAUSE_SECONDS = 10
DEFAULT_ANSWER_PAUSE_SECONDS = 5


class ProfileCreate(BaseModel):
    """The learner's main preferences: set in the onboarding form, editable later."""

    name: str = Field(min_length=1, max_length=50)
    level: EnglishLevel
    main_topic: str = Field(min_length=1, max_length=200)
    goal: str = Field(default="", max_length=500)
    # Free-form preferences: "notes" from the form, others saved by the tutor.
    preferences: dict[str, str] = Field(default_factory=dict)
    # Planned length of each lesson. Profiles from before this field get the default.
    lesson_minutes: int = Field(
        default=DEFAULT_LESSON_MINUTES, ge=MIN_LESSON_MINUTES, le=MAX_LESSON_MINUTES
    )
    # Mode of the next lessons; a lesson keeps the mode it started in.
    lesson_mode: LessonMode = LessonMode.CLASSIC
    # Live lessons: the silence after which the learner's answer is sent. Only the frontend
    # uses it; it is not one of the `preferences`, which the tutor's prompt contains.
    answer_pause_seconds: int = Field(
        default=DEFAULT_ANSWER_PAUSE_SECONDS,
        ge=MIN_ANSWER_PAUSE_SECONDS,
        le=MAX_ANSWER_PAUSE_SECONDS,
    )


class Profile(ProfileCreate):
    id: str
    created_at: datetime


class Progress(BaseModel):
    """Cumulative description of the learner, updated after every summarized lesson."""

    text: str
    updated_at: datetime

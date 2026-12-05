"""What happens during a tutor turn, streamed to the learner as it happens."""

from dataclasses import dataclass

from app.domain.lessons.models import Mistake, VocabularyItem


@dataclass(frozen=True)
class TutorToken:
    text: str


@dataclass(frozen=True)
class MistakeRecorded:
    mistake: Mistake


@dataclass(frozen=True)
class VocabularyAdded:
    item: VocabularyItem


@dataclass(frozen=True)
class TurnFailed:
    message: str


@dataclass(frozen=True)
class LessonTimeUp:
    """This reply was the tutor's closing message: the lesson's time is over."""


@dataclass(frozen=True)
class TurnDone:
    pass


# What the tutor produces, and what a whole turn produces around it.
TutorEvent = TutorToken | MistakeRecorded | VocabularyAdded
TurnEvent = TutorEvent | TurnFailed | LessonTimeUp | TurnDone

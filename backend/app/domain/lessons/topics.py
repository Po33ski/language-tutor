"""Lessons grouped by topic. Each topic has its own history: the tutor builds on earlier
lessons on the same topic only, and the home screen lists lessons by topic."""

from collections.abc import Iterable

from app.domain.lessons.models import Lesson


def clean_topic(topic: str) -> str:
    """The topic as typed, with extra spaces removed."""
    return " ".join(topic.split())


def topic_key(topic: str) -> str:
    """Topics that differ only in letter case or spacing are the same topic.

    The frontend groups lessons with the same rule (`topicKey` in `lib/topics.ts`).
    """
    return clean_topic(topic).lower()


def lessons_on_topic(lessons: Iterable[Lesson], topic: str) -> list[Lesson]:
    key = topic_key(topic)
    return [lesson for lesson in lessons if topic_key(lesson.topic) == key]

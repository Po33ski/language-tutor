"""A lesson's conversation as plain text, for the models that summarize it."""

from collections.abc import Sequence

from app.domain.lessons.models import ChatMessage, LessonConversation


def format_transcript(messages: Sequence[ChatMessage]) -> str:
    speakers = {"user": "Learner", "assistant": "Tutor"}
    return "\n\n".join(f"{speakers[m.role]}: {m.content}" for m in messages)


def lesson_transcript(conversation: LessonConversation) -> str:
    """For the end-of-lesson summary. In a long lesson the oldest turns come as their
    summary, so this call stays affordable too."""
    recent = format_transcript(conversation.recent_messages)
    if not conversation.earlier_summary:
        return recent
    return (
        f"Summary of the earlier part of the lesson:\n{conversation.earlier_summary}\n\n"
        f"Transcript of the rest:\n{recent}"
    )

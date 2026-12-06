import operator
from typing import Annotated, NotRequired

from langchain.agents import AgentState

from app.domain.lessons.models import Mistake, VocabularyItem


class TutorState(AgentState):
    """Short-term memory of one lesson (one LangGraph thread).

    Learner context is copied in at lesson start, so the system prompt stays the same
    for the whole lesson.
    """

    user_id: NotRequired[str]
    profile: NotRequired[dict]
    topic: NotRequired[str]
    # Planned length; missing for lessons created before lessons had a length.
    lesson_minutes: NotRequired[int]
    # "classic" or "live"; missing for lessons created before lessons had a mode.
    mode: NotRequired[str]
    progress: NotRequired[str]
    # Earlier lessons on this lesson's topic only. Lessons started before topics had
    # their own history hold the latest summaries of any topic and no `practiced_before`.
    previous_summaries: NotRequired[list[dict]]
    practiced_before: NotRequired[list[dict]]
    mistakes: NotRequired[Annotated[list[Mistake], operator.add]]
    vocabulary: NotRequired[Annotated[list[VocabularyItem], operator.add]]
    # Long lessons: the first `compacted_messages` messages reach the model only as
    # `earlier_summary`. They stay in `messages`, which the chat reads.
    earlier_summary: NotRequired[str]
    compacted_messages: NotRequired[int]

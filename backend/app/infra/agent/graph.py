import logging
from collections.abc import Awaitable, Callable
from typing import Any

from langchain.agents import AgentState, create_agent
from langchain.agents.middleware import (
    AgentMiddleware,
    ModelRequest,
    ModelResponse,
    ToolCallRequest,
    ToolErrorMiddleware,
    before_model,
    dynamic_prompt,
)
from langchain.chat_models import init_chat_model
from langchain_core.language_models import BaseChatModel
from langchain_core.messages import AIMessage, ToolMessage
from langgraph.checkpoint.base import BaseCheckpointSaver
from langgraph.runtime import Runtime
from langgraph.store.base import BaseStore

from app.config import Settings
from app.infra.agent.clock_notes import with_clock_notes
from app.infra.agent.compaction import LessonCompaction
from app.infra.agent.prompts import build_system_prompt
from app.infra.agent.state import TutorState
from app.infra.agent.tool_results import with_missing_tool_results
from app.infra.agent.tools import TUTOR_TOOLS

logger = logging.getLogger(__name__)

# Graph steps one turn may take, so a tutor that keeps calling tools cannot run up costs.
# With compaction, a model call with tools takes 4 steps (two `before_model` middlewares,
# the model and the tools), so this allows 4 model calls; a normal turn needs 1 or 2. Keep
# it a multiple of 4, so the turn stops after the tools ran. At 15, for example, it would
# stop right after the model and report an error even when the reply was complete.
TURN_STEP_LIMIT = 16


@dynamic_prompt
def tutor_prompt(request: ModelRequest) -> str:
    return build_system_prompt(request.state)


class LessonClockNotes(AgentMiddleware):
    """Shows the model the lesson clock note stored with each learner message.

    The note stays in the message metadata, so the conversation the learner sees and the
    summarizer's transcript stay clean (see `app/infra/agent/clock_notes.py`).
    """

    def wrap_model_call(
        self, request: ModelRequest, handler: Callable[[ModelRequest], ModelResponse]
    ) -> ModelResponse:
        return handler(request.override(messages=with_clock_notes(request.messages)))

    async def awrap_model_call(
        self,
        request: ModelRequest,
        handler: Callable[[ModelRequest], Awaitable[ModelResponse]],
    ) -> ModelResponse:
        return await handler(request.override(messages=with_clock_notes(request.messages)))


class MissingToolResults(AgentMiddleware):
    """Gives the model a result for every interrupted tool call.

    The API rejects a conversation without it (see `app/infra/agent/tool_results.py`).
    """

    def wrap_model_call(
        self, request: ModelRequest, handler: Callable[[ModelRequest], ModelResponse]
    ) -> ModelResponse:
        return handler(request.override(messages=with_missing_tool_results(request.messages)))

    async def awrap_model_call(
        self,
        request: ModelRequest,
        handler: Callable[[ModelRequest], Awaitable[ModelResponse]],
    ) -> ModelResponse:
        return await handler(request.override(messages=with_missing_tool_results(request.messages)))


def tool_failed(error: Exception, request: ToolCallRequest) -> str:
    """A failing tool must not cost the learner a reply: the model gets an error result."""
    logger.error("Tool %s failed", request.tool_call["name"], exc_info=error)
    return (
        "The app could not save this. Do not repeat the call now and do not tell the learner "
        "that it was saved. Continue the lesson."
    )


@before_model(can_jump_to=["end"])
def end_turn_if_already_replied(state: AgentState, runtime: Runtime) -> dict[str, Any] | None:
    """Skip the model call after tool results if the tutor already replied.

    The model sometimes writes its reply in the same message as its tool calls and then
    repeats it after the tool results, so the learner would see the reply twice.
    """
    messages = state["messages"]
    if not messages or not isinstance(messages[-1], ToolMessage):
        return None
    last_ai = next((m for m in reversed(messages) if isinstance(m, AIMessage)), None)
    if last_ai is not None and last_ai.text.strip():
        return {"jump_to": "end"}
    return None


def build_model(settings: Settings) -> BaseChatModel:
    return init_chat_model(
        settings.llm_model,
        api_key=settings.anthropic_api_key,
        max_tokens=4096,
        output_config={"effort": settings.tutor_effort},
        # Thinking blocks are bound to the exact system prompt, tools and history that
        # produced them. If those change (e.g. we edit a tool description while a lesson
        # is in progress), drop the stale thinking instead of failing the request.
        thinking={"type": "adaptive", "block_binding": {"prefix_mismatch_behavior": "drop_block"}},
        betas=["thinking-binding-controls-2026-08-01"],
    )


def build_tutor_agent(
    model: BaseChatModel,
    checkpointer: BaseCheckpointSaver,
    store: BaseStore,
    compaction: LessonCompaction | None = None,
):
    """The tutor: a tool-calling agent whose state is one lesson (thread_id = lesson id)."""
    # Compaction comes first: it counts messages by their position in the state, and the
    # missing results and the clock notes are added to the messages it keeps.
    history = [compaction] if compaction is not None else []
    return create_agent(
        model,
        tools=TUTOR_TOOLS,
        middleware=[
            tutor_prompt,
            *history,
            MissingToolResults(),
            LessonClockNotes(),
            end_turn_if_already_replied,
            ToolErrorMiddleware(tool_failed),
        ],
        state_schema=TutorState,
        checkpointer=checkpointer,
        store=store,
        name="tutor",
    ).with_config({"recursion_limit": TURN_STEP_LIMIT})

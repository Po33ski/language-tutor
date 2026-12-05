"""Completes interrupted tool calls in what the model sees.

The API rejects a conversation in which a tool call has no result. A turn that stops while
its tools run (the learner closed the page, the server restarted) leaves such a call in the
lesson state, and every later turn would fail. Like compaction and the clock notes, this
changes only the model's view, so it also repairs lessons that were saved that way before.
"""

from collections.abc import Awaitable, Callable, Sequence

from langchain.agents.middleware import AgentMiddleware, ModelRequest, ModelResponse
from langchain_core.messages import AIMessage, AnyMessage, ToolMessage

INTERRUPTED = "This call was interrupted and may not have been saved. Continue the lesson."


def with_missing_tool_results(messages: Sequence[AnyMessage]) -> list[AnyMessage]:
    """The messages for the model, with an error result for every call that has none.

    A result must come right after its call, so it is added there, not at the end.
    """
    result: list[AnyMessage] = []
    unanswered: dict[str, str] = {}  # call id -> tool name, of the last assistant message

    def answer_open_calls() -> None:
        for call_id, name in unanswered.items():
            result.append(ToolMessage(INTERRUPTED, tool_call_id=call_id, name=name, status="error"))
        unanswered.clear()

    for message in messages:
        if isinstance(message, ToolMessage):
            unanswered.pop(message.tool_call_id, None)
        else:
            answer_open_calls()
        result.append(message)
        if isinstance(message, AIMessage):
            unanswered.update({call["id"]: call["name"] for call in message.tool_calls})
    answer_open_calls()
    return result


class MissingToolResults(AgentMiddleware):
    """Gives the model a result for every interrupted tool call (see the module docstring)."""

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

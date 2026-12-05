"""A tutor that keeps calling tools is stopped, because every model call costs money."""

import asyncio

import pytest
from langchain_core.messages import AIMessage, HumanMessage, ToolMessage

from app.config import Settings
from app.domain.learners.models import ProfileCreate
from app.domain.lessons.events import TurnDone, TurnFailed
from app.domain.lessons.service import LessonService
from app.infra.agent.compaction import LessonCompaction
from app.infra.agent.graph import build_tutor_agent
from app.infra.agent.transcript import thread_config
from app.infra.agent.tutor import LangGraphTutor
from app.infra.persistence.connections import open_persistence
from app.infra.persistence.learner_memory import LearnerMemoryStore
from tests.conftest import FakeSummarizer, FakeTutorModel


def _tool_call(number: int) -> AIMessage:
    args = {"original": f"wrong {number}", "corrected": "right", "explanation": "rule"}
    call = {"name": "record_mistake", "args": args, "id": f"call-{number}"}
    return AIMessage("", tool_calls=[call])


def _run(tmp_path, responses: list[AIMessage], turns: list[str], compaction: bool = True) -> dict:
    """Start a lesson and run `turns`. With compaction the graph is the one used in production."""

    async def scenario() -> dict:
        model = FakeTutorModel(messages=iter([AIMessage("Hi!"), *responses]))
        unused = FakeTutorModel(messages=iter([]))
        settings = Settings(data_dir=tmp_path, anthropic_api_key="test")
        async with open_persistence(settings) as persistence:
            graph = build_tutor_agent(
                model,
                persistence.checkpointer,
                persistence.store,
                compaction=LessonCompaction(unused, 30_000, 10_000) if compaction else None,
            )
            memory = LearnerMemoryStore(persistence.store)
            lessons = LessonService(memory, LangGraphTutor(graph), FakeSummarizer(), None, 3)
            profile = await memory.create_profile(
                ProfileCreate(name="Sam", level="B1", main_topic="Interviews")
            )
            lesson = await memory.create_lesson(profile.id, "Interviews", 15)
            results = []
            for content in [None, *turns]:
                calls_before = len(model.inputs)
                events = [event async for event in lessons.run_turn(lesson, content)]
                state = (await graph.aget_state(thread_config(lesson.id))).values
                results.append(
                    {
                        "end": type(events[-1]),
                        "model_calls": len(model.inputs) - calls_before,
                        "messages": state["messages"],
                    }
                )
            return {"turns": results[1:], "model": model, "state": state}

    return asyncio.run(scenario())


@pytest.mark.parametrize("compaction", [True, False])
@pytest.mark.parametrize("model_calls", [1, 2, 3, 4])
def test_a_turn_may_use_four_model_calls(tmp_path, model_calls, compaction) -> None:
    # Fails when a new graph step (e.g. a `before_model` middleware) eats into the limit.
    responses = [*map(_tool_call, range(model_calls - 1)), AIMessage("reply")]
    [turn] = _run(tmp_path, responses, ["I goed there."], compaction)["turns"]
    assert turn["end"] is TurnDone
    assert turn["model_calls"] == model_calls
    assert turn["messages"][-1].text == "reply"


def test_endless_tool_calls_are_stopped_after_four_model_calls(tmp_path) -> None:
    result = _run(tmp_path, [*map(_tool_call, range(50))], ["I goed there."])
    [turn] = result["turns"]
    assert turn["end"] is TurnFailed
    assert turn["model_calls"] == 4
    # It stops after the tools ran: no call is left without its result.
    assert isinstance(turn["messages"][-1], ToolMessage)
    calls = {c["id"] for m in turn["messages"] if isinstance(m, AIMessage) for c in m.tool_calls}
    assert calls == {m.tool_call_id for m in turn["messages"] if isinstance(m, ToolMessage)}
    assert len(result["state"]["mistakes"]) == 4


def test_the_lesson_continues_after_a_stopped_turn(tmp_path) -> None:
    responses = [*map(_tool_call, range(4)), _tool_call(4), AIMessage("reply")]
    result = _run(tmp_path, responses, ["I goed there.", "Are you there?"])
    stopped, next_turn = result["turns"]
    assert stopped["end"] is TurnFailed
    # The limit counts each turn separately.
    assert next_turn["end"] is TurnDone
    assert next_turn["model_calls"] == 2
    assert isinstance(next_turn["messages"][-1], AIMessage)
    last_human = [m for m in next_turn["messages"] if isinstance(m, HumanMessage)][-1]
    assert last_human.text == "Are you there?"

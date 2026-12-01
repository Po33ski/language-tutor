"""A tool call that fails or is interrupted must not break the lesson.

The API rejects a conversation in which a tool call has no result, so one interrupted call
would make every later turn of the lesson fail.
"""

import asyncio
import logging
from contextlib import suppress

import pytest
from langchain_core.messages import AIMessage, AnyMessage, HumanMessage, ToolMessage

from app.config import Settings
from app.domain.learners.models import ProfileCreate
from app.domain.lessons.models import TurnDone
from app.domain.lessons.service import LessonService
from app.infra.agent.compaction import LessonCompaction
from app.infra.agent.graph import build_tutor_agent
from app.infra.agent.tool_results import INTERRUPTED, with_missing_tool_results
from app.infra.agent.transcript import thread_config
from app.infra.agent.tutor import LangGraphTutor
from app.infra.persistence.connections import open_persistence
from app.infra.persistence.learner_memory import LearnerMemoryStore
from tests.conftest import FakeSummarizer, FakeTutorModel
from tests.test_lessons import _send, _start_lesson, _text


def _call(call_id: str) -> dict:
    return {"name": "save_preference", "args": {"key": call_id, "value": "v"}, "id": call_id}


def _calls(*call_ids: str, text: str = "") -> AIMessage:
    return AIMessage(text, tool_calls=[_call(call_id) for call_id in call_ids])


def _unanswered(messages: list[AnyMessage]) -> list[str]:
    """Tool calls without a result in the messages right after them, as the API checks it."""
    missing = []
    for index, message in enumerate(messages):
        if not isinstance(message, AIMessage):
            continue
        answered = set()
        for following in messages[index + 1 :]:
            if not isinstance(following, ToolMessage):
                break
            answered.add(following.tool_call_id)
        missing += [call["id"] for call in message.tool_calls if call["id"] not in answered]
    return missing


# --- with_missing_tool_results ---------------------------------------------------------


def test_complete_history_is_unchanged() -> None:
    messages = [
        HumanMessage("[START_LESSON]"),
        AIMessage("Hi!"),
        HumanMessage("first"),
        _calls("a", "b"),
        ToolMessage("ok", tool_call_id="b"),
        ToolMessage("ok", tool_call_id="a"),
        AIMessage("reply"),
    ]
    assert with_missing_tool_results(messages) == messages


def test_interrupted_call_gets_an_error_result_right_after_it() -> None:
    messages = [HumanMessage("first"), _calls("a"), HumanMessage("second")]
    result = with_missing_tool_results(messages)
    assert [type(m) for m in result] == [HumanMessage, AIMessage, ToolMessage, HumanMessage]
    assert result[2].tool_call_id == "a"
    assert result[2].status == "error"
    assert result[2].content == INTERRUPTED
    assert len(messages) == 3  # the original list is left alone


def test_only_the_missing_results_are_added() -> None:
    messages = [_calls("a", "b", "c"), ToolMessage("ok", tool_call_id="b"), HumanMessage("next")]
    result = with_missing_tool_results(messages)
    assert [m.tool_call_id for m in result[1:4]] == ["b", "a", "c"]
    assert [m.status for m in result[1:4]] == ["success", "error", "error"]
    assert result[4] is messages[2]


def test_interrupted_call_at_the_end_and_several_in_one_lesson() -> None:
    messages = [_calls("a"), HumanMessage("x"), AIMessage("y"), HumanMessage("z"), _calls("b")]
    result = with_missing_tool_results(messages)
    assert _unanswered(messages) == ["a", "b"]
    assert _unanswered(result) == []


def test_a_repeated_call_id_does_not_hide_an_interrupted_call() -> None:
    messages = [_calls("a"), HumanMessage("x"), _calls("a"), ToolMessage("ok", tool_call_id="a")]
    assert _unanswered(with_missing_tool_results(messages)) == []


def test_every_call_renders_the_history_the_same_way() -> None:
    # Thinking blocks are bound to the exact history before them.
    messages = [_calls("a"), HumanMessage("x")]
    assert with_missing_tool_results(messages) == with_missing_tool_results(messages)


# --- A tool that fails -----------------------------------------------------------------


@pytest.fixture
def failing_preference(monkeypatch) -> None:
    async def fail(self, *args):
        raise RuntimeError("database is locked")

    monkeypatch.setattr(LearnerMemoryStore, "save_preference", fail)


def test_failing_tool_does_not_cost_the_learner_a_reply(
    make_client, profile_payload, failing_preference, caplog
) -> None:
    client = make_client(
        [AIMessage("Hi!"), _calls("a"), AIMessage("Let us go on."), AIMessage("Next one.")]
    )
    lesson_id = _start_lesson(client, profile_payload)
    _send(client, lesson_id, None)

    with caplog.at_level(logging.ERROR):
        events = _send(client, lesson_id, "Use British English.")
    assert _text(events) == "Let us go on."
    assert [event for event, _ in events] == ["token", "done"]

    # The model learns that the call failed, without internal details; the log has them.
    result = client.model.inputs[-1][-1]
    assert isinstance(result, ToolMessage)
    assert result.status == "error"
    assert "database is locked" not in str(result.content)
    assert "database is locked" in caplog.text

    assert _text(_send(client, lesson_id, "OK")) == "Next one."
    assert _unanswered(client.model.inputs[-1]) == []


def test_failing_tool_after_the_reply_ends_the_turn(
    make_client, profile_payload, failing_preference
) -> None:
    client = make_client([AIMessage("Hi!"), _calls("a", text="Sure! What is next?")])
    lesson_id = _start_lesson(client, profile_payload)
    _send(client, lesson_id, None)
    events = _send(client, lesson_id, "Use British English.")
    assert _text(events) == "Sure! What is next?"
    assert events[-1] == ("done", {})


def test_invalid_arguments_still_reach_the_model_as_an_error(make_client, profile_payload) -> None:
    incomplete = {"name": "record_mistake", "args": {"original": "I goed"}, "id": "a"}
    client = make_client([AIMessage("Hi!"), AIMessage("", tool_calls=[incomplete]), AIMessage("!")])
    lesson_id = _start_lesson(client, profile_payload)
    _send(client, lesson_id, None)
    _send(client, lesson_id, "I goed there.")
    assert "corrected: Field required" in client.model.inputs[-1][-1].content


# --- A turn that stops while a tool runs -------------------------------------------------


def _interrupted_lesson(
    tmp_path,
    monkeypatch,
    responses: list[AIMessage],
    turns: list[str],
    compaction: LessonCompaction | None = None,
) -> dict:
    """Start a lesson, cancel its first turn while `save_preference` runs, then run `turns`."""

    async def scenario() -> dict:
        model = FakeTutorModel(messages=iter([AIMessage("Hi!"), *responses]))
        started = asyncio.Event()

        async def hang(self, *args):
            started.set()
            await asyncio.sleep(60)

        settings = Settings(data_dir=tmp_path, anthropic_api_key="test")
        async with open_persistence(settings) as persistence:
            graph = build_tutor_agent(
                model, persistence.checkpointer, persistence.store, compaction=compaction
            )
            memory = LearnerMemoryStore(persistence.store)
            lessons = LessonService(memory, LangGraphTutor(graph), FakeSummarizer(), None, 3)
            profile = await memory.create_profile(
                ProfileCreate(name="Sam", level="B1", main_topic="Interviews")
            )
            lesson = await memory.create_lesson(profile.id, "Interviews", 15)

            async def run(content: str | None) -> list:
                return [event async for event in lessons.run_turn(lesson, content)]

            await run(None)
            with monkeypatch.context() as patch:
                patch.setattr(LearnerMemoryStore, "save_preference", hang)
                turn = asyncio.create_task(run("interrupted turn"))
                await asyncio.wait_for(started.wait(), timeout=5)
                turn.cancel()
                with suppress(asyncio.CancelledError):
                    await turn
            events = [await run(content) for content in turns]
            state = (await graph.aget_state(thread_config(lesson.id))).values
            return {"model": model, "state": state, "events": events}

    return asyncio.run(scenario())


def test_lesson_continues_after_a_turn_was_interrupted(tmp_path, monkeypatch) -> None:
    result = _interrupted_lesson(
        tmp_path, monkeypatch, [_calls("a", "b"), AIMessage("one"), AIMessage("two")], ["x", "y"]
    )
    assert [type(events[-1]) for events in result["events"]] == [TurnDone, TurnDone]
    # The saved lesson keeps the interrupted calls as they are (like a lesson broken before
    # this was handled); every model call gets a complete history.
    assert _unanswered(result["state"]["messages"]) == ["a", "b"]
    assert not any(m.content == INTERRUPTED for m in result["state"]["messages"])
    first, second = result["model"].inputs[-2:]
    assert _unanswered(first) == _unanswered(second) == []
    # Earlier turns look the same on every call.
    assert second[: len(first)] == first


def test_interrupted_calls_do_not_shift_the_compacted_history(tmp_path, monkeypatch) -> None:
    summarizer = FakeTutorModel(messages=iter([AIMessage("SUMMARY")]))
    long = "word " * 40
    result = _interrupted_lesson(
        tmp_path,
        monkeypatch,
        [_calls("a", "b"), AIMessage("REPLY-X"), AIMessage("REPLY-Y")],
        [f"TURN-X {long}", f"TURN-Y {long}"],
        compaction=LessonCompaction(summarizer, 130, 70),
    )
    count = result["state"]["compacted_messages"]
    assert _unanswered(result["state"]["messages"][:count]) == ["a", "b"]  # summarized away
    # After the system prompt: the summary, then exactly the messages it does not cover.
    _, summary, *recent = result["model"].inputs[-1]
    assert "SUMMARY" in summary.content
    kept = result["state"]["messages"][count:-1]
    assert [m.text.split()[-1] for m in recent] == [m.text.split()[-1] for m in kept]
    assert not any(isinstance(m, ToolMessage) for m in recent)

"""Profile changes made at the same time must not overwrite each other."""

import asyncio

from langchain_core.messages import AIMessage
from langgraph.store.memory import InMemoryStore

from app.domain.learners.models import ProfileCreate
from app.infra.persistence import learner_memory
from app.infra.persistence.learner_memory import LearnerMemoryStore
from tests.test_lessons import _send, _start_lesson


class SlowReadStore(InMemoryStore):
    """Returns from a read late, so other tasks run between a read and the write after it."""

    async def aget(self, *args, **kwargs):
        item = await super().aget(*args, **kwargs)
        await asyncio.sleep(0.01)
        return item


def _profile(**changes) -> ProfileCreate:
    return ProfileCreate(**({"name": "Anna", "level": "B1", "main_topic": "Interviews"} | changes))


def _preference_call(call_id: str, key: str, value: str) -> dict:
    return {"name": "save_preference", "args": {"key": key, "value": value}, "id": call_id}


def test_preferences_saved_in_one_tutor_message_are_all_kept(make_client, profile_payload) -> None:
    calls = [
        _preference_call("call-1", "english_variant", "British English"),
        _preference_call("call-2", "correction_style", "only major mistakes"),
    ]
    client = make_client([AIMessage("Hi!"), AIMessage("", tool_calls=calls), AIMessage("Sure!")])
    lesson_id = _start_lesson(client, profile_payload)
    _send(client, lesson_id, None)

    events = _send(client, lesson_id, "Use British English and correct only major mistakes.")

    assert events[-1] == ("done", {})
    assert client.get("/api/profile").json()["preferences"] == {
        "english_variant": "British English",
        "correction_style": "only major mistakes",
    }


def test_parallel_preferences_are_all_kept() -> None:
    async def scenario() -> dict[str, str]:
        # One object per call, like the tool: they must share the lock.
        store = SlowReadStore()
        profile = await LearnerMemoryStore(store).create_profile(_profile())
        await asyncio.gather(
            *(
                LearnerMemoryStore(store).save_preference(profile.id, f"key{i}", "value")
                for i in range(5)
            )
        )
        return (await LearnerMemoryStore(store).get_profile(profile.id)).preferences

    assert asyncio.run(scenario()) == {f"key{i}": "value" for i in range(5)}


def test_profile_edit_and_preference_at_the_same_time_are_both_kept() -> None:
    async def scenario():
        memory = LearnerMemoryStore(SlowReadStore())
        profile = await memory.create_profile(_profile())
        await asyncio.gather(
            memory.update_profile(profile.id, _profile(name="Ania")),
            memory.save_preference(profile.id, "english_variant", "British English"),
        )
        return await memory.get_profile(profile.id)

    profile = asyncio.run(scenario())
    assert profile.name == "Ania"
    assert profile.preferences == {"english_variant": "British English"}


def test_profile_edit_does_not_bring_back_a_deleted_profile() -> None:
    async def scenario():
        memory = LearnerMemoryStore(SlowReadStore())
        profile = await memory.create_profile(_profile())
        await asyncio.gather(
            memory.update_profile(profile.id, _profile(name="Ania")),
            memory.delete_learner(profile.id),
        )
        return await memory.get_profile(profile.id)

    assert asyncio.run(scenario()) is None


def test_learners_do_not_wait_for_each_other_and_free_locks_disappear() -> None:
    async def scenario() -> None:
        memory = LearnerMemoryStore(SlowReadStore())
        anna = await memory.create_profile(_profile())
        tom = await memory.create_profile(_profile(name="Tom"))
        async with learner_memory._profile_lock(anna.id):
            await asyncio.wait_for(memory.save_preference(tom.id, "key", "value"), timeout=1)
        assert anna.id not in learner_memory._profile_locks
        assert tom.id not in learner_memory._profile_locks

    asyncio.run(scenario())

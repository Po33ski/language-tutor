"""Deleting an account removes its rows from all three databases, and nothing brings them back."""

import sqlite3
from datetime import timedelta

import pytest
from langchain_core.messages import AIMessage

from app.domain.lessons.events import TurnFailed
from app.domain.lessons.models import LessonStatus
from tests.conftest import STRONG_PASSWORD, sign_up
from tests.test_lessons import _send, _start_lesson

EMAIL = "anna@example.com"


def _delete(client, email: str = EMAIL, password: str = STRONG_PASSWORD):
    # TestClient.delete() takes no body.
    return client.request("DELETE", "/api/auth/me", json={"email": email, "password": password})


def _login(client, email: str = EMAIL):
    return client.post("/api/auth/login", json={"email": email, "password": STRONG_PASSWORD})


def _stored_text(data_dir) -> str:
    """Every value of every row in the three databases, as one searchable text."""
    values = []
    for name in ("users.db", "memory.db", "checkpoints.db"):
        db = sqlite3.connect(data_dir / name)
        db.text_factory = bytes
        tables = db.execute("SELECT name FROM sqlite_master WHERE type = 'table'").fetchall()
        for (table,) in tables:
            for row in db.execute(f'SELECT * FROM "{table.decode()}"'):
                values += [v if isinstance(v, bytes) else str(v).encode() for v in row]
        db.close()
    return b"\n".join(values).decode(errors="replace")


async def _collect(events) -> list:
    return [event async for event in events]


def test_deletes_the_account_and_all_its_learning_data(
    make_client, profile_payload, tmp_path
) -> None:
    client = make_client([AIMessage("Hi Anna!"), AIMessage("Tell me more."), AIMessage("Hi Bob!")])
    account = client.get("/api/auth/me").json()
    other_device = {"Authorization": f"Bearer {_login(client).json()['token']}"}
    lesson_id = _start_lesson(client, profile_payload)
    _send(client, lesson_id, None)
    _send(client, lesson_id, "I have a secret hobby")
    assert client.post(f"/api/lessons/{lesson_id}/end").json()["status"] == "summarized"
    assert client.get("/api/profile/progress").json() is not None
    unfinished = client.post("/api/lessons", json={}).json()["id"]
    profile_id = client.get("/api/profile").json()["id"]
    anna = client.headers["Authorization"]

    sign_up(client, email="bob@example.com")
    bobs_lesson = _start_lesson(client, profile_payload | {"name": "Bob"})
    _send(client, bobs_lesson, None)
    bob = client.headers["Authorization"]

    traces = [EMAIL, account["id"], profile_id, lesson_id, unfinished, "secret hobby", "Anna"]
    stored = _stored_text(tmp_path)
    assert all(trace in stored for trace in traces)  # so their absence below means something

    client.headers["Authorization"] = anna
    assert _delete(client, " ANNA@example.com ").status_code == 204

    assert client.get("/api/auth/me").status_code == 401
    assert client.get("/api/auth/me", headers=other_device).status_code == 401
    assert _login(client).status_code == 401
    stored = _stored_text(tmp_path)
    assert [trace for trace in traces if trace in stored] == []

    client.headers["Authorization"] = bob
    assert client.get("/api/profile").json()["name"] == "Bob"
    assert client.get(f"/api/lessons/{bobs_lesson}").json()["messages"] != []


def test_the_email_can_be_used_for_a_fresh_account(make_client, profile_payload) -> None:
    client = make_client([])
    _start_lesson(client, profile_payload)
    assert _delete(client).status_code == 204

    body = sign_up(client)
    assert body["account"]["has_profile"] is False
    assert client.get("/api/lessons").json() == []


def test_an_account_without_a_profile_can_be_deleted(make_client) -> None:
    client = make_client([])
    assert _delete(client).status_code == 204
    assert _login(client).status_code == 401


@pytest.mark.parametrize(
    ("email", "password", "status"),
    [
        ("bob@example.com", STRONG_PASSWORD, 422),  # another account than the signed-in one
        ("", STRONG_PASSWORD, 422),
        (EMAIL, "not my password at all", 403),
        (EMAIL, "", 422),
    ],
)
def test_needs_the_signed_in_account_and_its_password(
    make_client, profile_payload, email: str, password: str, status: int
) -> None:
    client = make_client([])
    _start_lesson(client, profile_payload)
    assert _delete(client, email, password).status_code == status
    assert client.get("/api/auth/me").json()["has_profile"] is True
    assert len(client.get("/api/lessons").json()) == 1


def test_password_guesses_are_limited(make_client) -> None:
    client = make_client([])
    for _ in range(10):
        assert _delete(client, password="not my password at all").status_code == 403
    # Even the right password is refused until the window passes.
    assert _delete(client).status_code == 429
    assert client.get("/api/auth/me").status_code == 200


def test_needs_a_session(make_client) -> None:
    client = make_client([], signed_in=False)
    sign_up(client)
    del client.headers["Authorization"]
    assert _delete(client).status_code == 401
    assert _login(client).status_code == 200


def test_waits_for_a_running_lesson(make_client, profile_payload) -> None:
    client = make_client([])
    lesson_id = _start_lesson(client, profile_payload)
    finished = client.post("/api/lessons", json={}).json()["id"]
    lock = client.app.state.lessons._locks[lesson_id]

    client.portal.call(lock.acquire)  # a turn or a summary is running
    busy = _delete(client)
    assert busy.status_code == 409
    assert "Try again" in busy.json()["detail"]
    # Refused before anything was deleted.
    assert {lesson["id"] for lesson in client.get("/api/lessons").json()} == {lesson_id, finished}
    assert client.get("/api/auth/me").json()["has_profile"] is True

    client.portal.call(lock.release)
    assert _delete(client).status_code == 204


def test_a_learner_with_more_lessons_than_one_listing(
    make_client, profile_payload, tmp_path, monkeypatch
) -> None:
    monkeypatch.setattr("app.infra.persistence.learner_memory.SEARCH_LIMIT", 2)
    client = make_client([])
    _start_lesson(client, profile_payload)
    ids = [client.post("/api/lessons", json={}).json()["id"] for _ in range(4)]
    assert _delete(client).status_code == 204
    stored = _stored_text(tmp_path)
    assert not any(lesson_id in stored for lesson_id in ids)


def test_a_failure_halfway_keeps_the_account_so_it_can_be_retried(
    make_client, profile_payload, monkeypatch
) -> None:
    client = make_client([])
    _start_lesson(client, profile_payload)
    memory = client.app.state.memory

    async def broken(user_id: str) -> None:
        raise RuntimeError("disk full")

    with monkeypatch.context() as patch:
        patch.setattr(memory, "delete_learner", broken)
        with pytest.raises(RuntimeError):
            _delete(client)
    assert client.get("/api/auth/me").status_code == 200
    assert _delete(client).status_code == 204


# --- Work that was already waiting when the account was deleted ------------------------


def test_a_turn_that_waited_does_not_store_a_conversation(
    make_client, profile_payload, tmp_path
) -> None:
    client = make_client([AIMessage("Hi Anna!")])
    lesson_id = _start_lesson(client, profile_payload)
    lesson = client.portal.call(client.app.state.memory.get_lesson, lesson_id)
    assert _delete(client).status_code == 204

    async def run_turn() -> list:
        return await _collect(client.app.state.lessons.run_turn(lesson, None))

    events = client.portal.call(run_turn)
    assert [type(event) for event in events] == [TurnFailed]
    assert lesson_id not in _stored_text(tmp_path)


def test_the_stale_lesson_sweep_does_not_bring_a_lesson_back(
    make_client, profile_payload, tmp_path, monkeypatch
) -> None:
    client = make_client([])
    lesson_id = _start_lesson(client, profile_payload)
    memory, lessons = client.app.state.memory, client.app.state.lessons
    listed = client.portal.call(memory.list_active_lessons)
    assert [lesson.status for lesson in listed] == [LessonStatus.ACTIVE]
    assert _delete(client).status_code == 204

    async def listed_before_the_deletion() -> list:
        return listed

    monkeypatch.setattr(memory, "list_active_lessons", listed_before_the_deletion)
    assert client.portal.call(lessons.end_stale, timedelta(0)) == 0
    assert lesson_id not in _stored_text(tmp_path)

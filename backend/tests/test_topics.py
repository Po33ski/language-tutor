"""Lessons grouped by topic: each topic keeps one name and its own history for the tutor."""

from langchain_core.messages import AIMessage

from app.domain.lessons.models import LessonSummary
from app.domain.lessons.topics import topic_key
from tests.test_lessons import _send


def test_topics_differ_only_in_case_and_spacing() -> None:
    assert topic_key("  Small   TALK ") == topic_key("small talk")
    assert topic_key("Small talk") != topic_key("Small talks")


def test_a_topic_keeps_the_spelling_of_its_latest_lesson(make_client, profile_payload) -> None:
    client = make_client([])
    client.post("/api/profile", json=profile_payload)
    first = client.post("/api/lessons", json={"topic": "Small talk"}).json()
    again = client.post("/api/lessons", json={"topic": "  small   TALK "}).json()
    other = client.post("/api/lessons", json={"topic": "Small talk at work"}).json()
    assert first["topic"] == again["topic"] == "Small talk"
    assert other["topic"] == "Small talk at work"
    # The main topic too, when the lesson is started without one.
    client.post("/api/lessons", json={"topic": "job interview PREPARATION"})
    assert client.post("/api/lessons", json={}).json()["topic"] == "job interview PREPARATION"


def _system_prompt(client) -> str:
    return client.model.inputs[-1][0].content


def test_tutor_builds_only_on_earlier_lessons_of_the_same_topic(
    make_client, profile_payload
) -> None:
    client = make_client([AIMessage("Hi!"), AIMessage("Good."), AIMessage("Hi!"), AIMessage("Hi!")])
    client.post("/api/profile", json=profile_payload)
    small_talk = client.post("/api/lessons", json={"topic": "Small talk"}).json()["id"]
    _send(client, small_talk, None)
    _send(client, small_talk, "I am work as developer")
    assert client.post(f"/api/lessons/{small_talk}/end").json()["status"] == "summarized"

    interview = client.post("/api/lessons", json={}).json()["id"]
    _send(client, interview, None)
    prompt = _system_prompt(client)
    assert "This is the learner's first lesson on this topic." in prompt
    assert "You introduced yourself." not in prompt
    # The progress text describes the learner, so every topic sees it.
    assert "Progress after 1 lesson(s)." in prompt

    more_small_talk = client.post("/api/lessons", json={"topic": "small talk"}).json()["id"]
    _send(client, more_small_talk, None)
    prompt = _system_prompt(client)
    assert "You introduced yourself. Recurring mistakes: present simple." in prompt
    assert ": self-introduction\n" in prompt.split("## Already practiced on this topic")[1]
    assert "quick review of the mistakes from the last lesson" in prompt


def test_summaries_from_before_titles_still_load() -> None:
    stored = {
        "summary": "You introduced yourself.",
        "practiced": [],
        "recurring_mistakes": [],
        "vocabulary": [],
        "next_steps": [],
    }
    assert LessonSummary.model_validate(stored).title == ""
    # The model that writes summaries must still fill in a title.
    assert "title" in LessonSummary.model_json_schema()["required"]

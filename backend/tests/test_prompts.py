from app.infra.agent.prompts import (
    FIRST_LESSON_START,
    KICKOFF_MESSAGE,
    NEW_PART_START,
    REVIEW_OFFER_START,
    build_system_prompt,
)


def test_prompt_includes_learner_context() -> None:
    prompt = build_system_prompt(
        {
            "profile": {
                "name": "Anna",
                "level": "B1",
                "main_topic": "Job interviews",
                "goal": "",
                "preferences": {"correction_style": "only major mistakes"},
            },
            "topic": "Salary negotiation",
            "previous_summaries": [
                {
                    "date": "2026-10-01",
                    "topic": "Job interviews",
                    "summary": "Practiced self-introduction.",
                    "recurring_mistakes": ["present perfect"],
                    "next_steps": ["practice salary questions"],
                }
            ],
        }
    )
    assert "Name: Anna" in prompt
    assert "Topic: Salary negotiation" in prompt
    assert "correction_style: only major mistakes" in prompt
    assert "Practiced self-introduction." in prompt
    assert KICKOFF_MESSAGE in prompt


def test_prompt_for_first_lesson() -> None:
    prompt = build_system_prompt({"profile": {"name": "Anna"}, "topic": "Small talk"})
    assert "This is the learner's first lesson on this topic." in prompt
    assert "No previous lessons yet." in prompt


def test_the_answer_pause_is_not_in_the_prompt() -> None:
    # It only tells the frontend when to send an answer.
    profile = {"name": "Anna", "preferences": {"notes": "British English"}}
    with_pause = build_system_prompt({"profile": {**profile, "answer_pause_seconds": 10}})
    assert with_pause == build_system_prompt({"profile": profile})


def test_prompt_explains_the_lesson_clock() -> None:
    timed = build_system_prompt({"profile": {"name": "Anna"}, "lesson_minutes": 20})
    assert "This lesson lasts 20 minutes." in timed
    assert "[Lesson clock]" in timed
    untimed = build_system_prompt({"profile": {"name": "Anna"}})
    assert "no fixed length" in untimed


def _summary(mistakes: list[str]) -> dict:
    return {
        "date": "2026-11-18",
        "topic": "Job interviews",
        "summary": "Practiced talking about strengths.",
        "title": "Talking about strengths",
        "practiced": ["Talking about strengths"],
        "recurring_mistakes": mistakes,
        "vocabulary": [],
        "next_steps": [],
    }


def test_the_lesson_start_depends_on_the_topic_history() -> None:
    def start(summaries: list[dict]) -> str:
        return build_system_prompt({"profile": {"name": "Anna"}, "previous_summaries": summaries})

    assert FIRST_LESSON_START in start([])
    # The tutor offers a review only when the latest lesson had recurring mistakes.
    with_mistakes = start([_summary([]), _summary(["for and since"])])
    assert REVIEW_OFFER_START in with_mistakes
    assert FIRST_LESSON_START not in with_mistakes
    assert NEW_PART_START in start([_summary(["for and since"]), _summary([])])


def test_prompt_lists_what_the_topic_already_practiced() -> None:
    prompt = build_system_prompt(
        {
            "profile": {"name": "Anna"},
            "practiced_before": [
                {"date": "2026-11-10", "practiced": ["Introducing yourself"]},
                {"date": "2026-11-12", "practiced": []},
                {"date": "2026-11-18", "practiced": ["Strengths", "A project you are proud of"]},
            ],
        }
    )
    section = prompt.split("## Already practiced on this topic\n")[1].split("\n\n")[0]
    assert section == (
        "- 2026-11-10: Introducing yourself\n- 2026-11-18: Strengths; A project you are proud of"
    )
    first = build_system_prompt({"profile": {"name": "Anna"}})
    assert "## Already practiced on this topic\nNothing yet." in first

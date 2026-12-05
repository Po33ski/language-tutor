"""The moderation verdict on one learner message (the rules are in `policy.py`)."""

from enum import StrEnum

from pydantic import BaseModel


class ModerationCategory(StrEnum):
    THREAT = "threat"
    INSULT = "insult"
    HATE = "hate"
    SEXUAL = "sexual"


class ModerationVerdict(BaseModel):
    allowed: bool
    # Why the message was blocked; None when it is allowed.
    category: ModerationCategory | None = None
    # The classifier's scores (0-1 per label), for logs and tests.
    scores: dict[str, float] = {}

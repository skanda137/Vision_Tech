"""Check a follow-up answer: is the misconception the first diagnosis named gone?

Used only when the first diagnosis named a misconception. It has its own prompt,
so the main diagnosis prompt in diagnose.py is unchanged.
"""

import re
from typing import Literal

from pydantic import BaseModel, Field, ValidationError, field_validator

from .content import MISCONCEPTIONS, Question
from .diagnose import MAX_ANSWER_CHARS, Completer, InvalidModelOutput, _extract_json

MISCONCEPTIONS_BY_ID = {m.id: m for m in MISCONCEPTIONS}


class FollowUpRequest(BaseModel):
    question_id: str
    answer: str = Field(min_length=1, max_length=MAX_ANSWER_CHARS)
    misconception_id: str
    follow_up_question: str = Field(min_length=1, max_length=MAX_ANSWER_CHARS)
    follow_up_answer: str = Field(min_length=1, max_length=MAX_ANSWER_CHARS)

    @field_validator("misconception_id")
    @classmethod
    def known_misconception(cls, value: str) -> str:
        if value not in MISCONCEPTIONS_BY_ID:
            raise ValueError(f"Unknown misconception: {value}.")
        return value


class FollowUpVerdict(BaseModel):
    """What the model must return. Anything else is rejected."""

    verdict: Literal["fixed", "still_there", "needs_reasoning"]
    evidence: str | None
    feedback: str = Field(min_length=1, max_length=500)


class FollowUpResult(FollowUpVerdict):
    question_id: str
    misconception_id: str
    evidence_verified: bool


FOLLOW_UP_PROMPT = """A student's first answer to a physics question showed one misconception. They were then asked a
follow-up question that tests that misconception in a new situation. Decide whether the misconception is still there
in their answer to the follow-up.

verdict:
- "fixed": the follow-up answer reasons correctly about the point the misconception gets wrong.
- "still_there": the follow-up answer still shows the same misconception.
- "needs_reasoning": the follow-up answer gives no reason, or is too short or vague to judge. Never guess.

Rules:
- Judge only the follow-up answer. The first answer is context.
- evidence is the shortest exact phrase copied from the follow-up answer that shows the misconception when the verdict
  is "still_there", otherwise null. Copy it character for character.
- feedback speaks to the student in two sentences at most. Say what is right, then what to rethink.
  Never state the answer to either question.

Reply with one JSON object and nothing else:
{"verdict": "fixed"|"still_there"|"needs_reasoning", "evidence": "..."|null, "feedback": "..."}"""


def build_follow_up_message(question: Question, request: FollowUpRequest) -> str:
    # The reference answer is left out on purpose, so the feedback cannot repeat it.
    m = MISCONCEPTIONS_BY_ID[request.misconception_id]
    return "\n".join([
        f"Original question: {question.prompt}",
        f"Student's first answer: {request.answer}",
        f"Misconception found: {m.name}. {m.description}",
        f"Follow-up question: {request.follow_up_question}",
        f"Student's answer to the follow-up: {request.follow_up_answer}",
    ])


def _normal(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip().rstrip(".").casefold()


def gives_away_answer(feedback: str, question: Question) -> bool:
    """True when the feedback contains the reference answer's first sentence word for word.
    One- and two-word answers ("Zero.") are skipped: they occur in ordinary sentences."""
    first = _normal(re.split(r"(?<=\.)\s", question.correct_answer.strip())[0])
    return len(first.split()) >= 3 and first in _normal(feedback)


def parse_follow_up(text: str) -> FollowUpVerdict:
    try:
        return FollowUpVerdict.model_validate(_extract_json(text))
    except ValidationError as exc:
        first = exc.errors()[0]
        field = ".".join(str(p) for p in first["loc"]) or "reply"
        raise InvalidModelOutput(f"The model reply had a bad '{field}' field.") from exc


def check_follow_up(question: Question, request: FollowUpRequest, complete: Completer) -> FollowUpResult:
    verdict = parse_follow_up(complete(FOLLOW_UP_PROMPT, build_follow_up_message(question, request)))
    if gives_away_answer(verdict.feedback, question):
        raise InvalidModelOutput("The model's feedback gave away the answer, so it was not shown.")
    evidence = verdict.evidence if verdict.verdict == "still_there" else None
    verified = bool(evidence) and evidence.strip().casefold() in request.follow_up_answer.casefold()
    return FollowUpResult(
        question_id=question.id,
        misconception_id=request.misconception_id,
        verdict=verdict.verdict,
        evidence=evidence if verified else None,
        evidence_verified=verified,
        feedback=verdict.feedback,
    )

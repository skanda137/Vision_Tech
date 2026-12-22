"""Turn one student answer into a checked diagnosis."""

import json
from typing import Literal, Protocol

from pydantic import BaseModel, Field, ValidationError

from .content import MISCONCEPTION_IDS, MISCONCEPTIONS, Question

MAX_ANSWER_CHARS = 600


class DiagnoseRequest(BaseModel):
    question_id: str
    answer: str = Field(min_length=1, max_length=MAX_ANSWER_CHARS)
    follow_up_question: str | None = Field(default=None, max_length=MAX_ANSWER_CHARS)
    follow_up_answer: str | None = Field(default=None, max_length=MAX_ANSWER_CHARS)


class ModelVerdict(BaseModel):
    """What the model must return. Anything else is rejected."""

    answer_correct: bool | None
    reasoning: Literal["sound", "misconception", "unclear"]
    misconception_id: str | None
    evidence: str | None
    feedback: str = Field(min_length=1, max_length=500)
    follow_up: str | None = Field(default=None, max_length=300)


class Diagnosis(ModelVerdict):
    question_id: str
    evidence_verified: bool


class InvalidModelOutput(Exception):
    """The model answered, but not in a form we can trust."""


class Completer(Protocol):
    def __call__(self, system: str, user: str) -> str: ...


def _taxonomy_text() -> str:
    return "\n".join(
        f"- {m.id}: {m.description} Typical wording: \"{m.sounds_like}\"" for m in MISCONCEPTIONS
    )


SYSTEM_PROMPT = f"""You diagnose the reasoning in a student's short answer to a conceptual physics question.

Judge two things separately:
1. answer_correct: is the student's final answer right? true, false, or null if they gave no clear answer.
2. reasoning: "sound" if the explanation is correct physics; "misconception" if it shows one of the misconceptions below;
   "unclear" if there is no explanation, or it is too short or vague to judge. Never guess a misconception from a bare answer.

A right answer with a wrong reason is answer_correct=true with reasoning="misconception". Look for it carefully.

Misconceptions (use these ids only):
{_taxonomy_text()}

Rules:
- misconception_id is one id from the list when reasoning is "misconception", otherwise null.
- evidence is the shortest exact phrase copied from the student's own words that shows the misconception, otherwise null.
  Copy it character for character. Do not paraphrase.
- feedback speaks to the student in two sentences at most. Say what is right, then what to rethink. Do not give the full answer away.
- follow_up is one short question that tests the suspected misconception in a new situation, or asks for the missing reasoning
  when reasoning is "unclear". Null when reasoning is "sound".

Reply with one JSON object and nothing else:
{{"answer_correct": true|false|null, "reasoning": "...", "misconception_id": "..."|null, "evidence": "..."|null, "feedback": "...", "follow_up": "..."|null}}"""


def build_user_message(question: Question, request: DiagnoseRequest) -> str:
    parts = [
        f"Question: {question.prompt}",
        f"Correct answer: {question.correct_answer}",
        f"Key idea: {question.key_idea}",
        f"Student's answer: {request.answer}",
    ]
    if request.follow_up_question and request.follow_up_answer:
        parts += [
            f"Follow-up question asked: {request.follow_up_question}",
            f"Student's answer to the follow-up: {request.follow_up_answer}",
            "Diagnose the student's reasoning across both answers. "
            "The evidence may come from either answer.",
        ]
    return "\n".join(parts)


def _extract_json(text: str) -> dict:
    start, end = text.find("{"), text.rfind("}")
    if start == -1 or end <= start:
        raise InvalidModelOutput("The model reply contained no JSON object.")
    try:
        data = json.loads(text[start : end + 1])
    except json.JSONDecodeError as exc:
        raise InvalidModelOutput(f"The model reply was not valid JSON: {exc.msg}.") from exc
    if not isinstance(data, dict):
        raise InvalidModelOutput("The model reply was not a JSON object.")
    return data


def parse_verdict(text: str) -> ModelVerdict:
    try:
        verdict = ModelVerdict.model_validate(_extract_json(text))
    except ValidationError as exc:
        first = exc.errors()[0]
        field = ".".join(str(p) for p in first["loc"]) or "reply"
        raise InvalidModelOutput(f"The model reply had a bad '{field}' field.") from exc

    if verdict.reasoning == "misconception":
        if verdict.misconception_id not in MISCONCEPTION_IDS:
            raise InvalidModelOutput(
                f"The model named an unknown misconception: {verdict.misconception_id!r}."
            )
    elif verdict.misconception_id is not None:
        raise InvalidModelOutput(
            "The model named a misconception but did not mark the reasoning as one."
        )
    return verdict


def evidence_in_answer(evidence: str | None, request: DiagnoseRequest) -> bool:
    if not evidence:
        return False
    haystack = " ".join(filter(None, [request.answer, request.follow_up_answer])).casefold()
    return evidence.strip().casefold() in haystack


def diagnose(question: Question, request: DiagnoseRequest, complete: Completer) -> Diagnosis:
    verdict = parse_verdict(complete(SYSTEM_PROMPT, build_user_message(question, request)))
    verified = evidence_in_answer(verdict.evidence, request)
    # A quote the student never wrote is not shown as their words.
    data = verdict.model_dump()
    if not verified:
        data["evidence"] = None
    return Diagnosis(question_id=question.id, evidence_verified=verified, **data)

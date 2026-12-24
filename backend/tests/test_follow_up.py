import json

import pytest
from fastapi.testclient import TestClient

from app.content import QUESTIONS_BY_ID
from app.follow_up import FOLLOW_UP_PROMPT, gives_away_answer
from app.main import create_app
from app.model import ModelUnavailable

FOLLOW_UP_Q = "What keeps the Moon in orbit?"


def client_replying(reply, seen=None):
    def completer(system: str, user: str) -> str:
        if seen is not None:
            seen.append((system, user))
        if isinstance(reply, Exception):
            raise reply
        return reply if isinstance(reply, str) else json.dumps(reply)

    return TestClient(create_app(get_completer=lambda: completer))


def check(client, follow_up_answer="Gravity from the Earth pulls it round.", **extra):
    body = {
        "question_id": "probe-engine-off",
        "answer": "It stays at 3 km/s because there is no gravity in space.",
        "misconception_id": "no-gravity-in-space",
        "follow_up_question": FOLLOW_UP_Q,
        "follow_up_answer": follow_up_answer,
        **extra,
    }
    return client.post("/api/follow-up-check", json=body)


def test_fixed():
    r = check(client_replying({"verdict": "fixed", "evidence": None, "feedback": "Good: gravity reaches the Moon."}))
    assert r.status_code == 200
    assert r.json()["verdict"] == "fixed"
    assert r.json()["misconception_id"] == "no-gravity-in-space"


def test_still_there_with_verified_evidence():
    reply = {"verdict": "still_there", "evidence": "nothing pulls it", "feedback": "Rethink what acts on it."}
    r = check(client_replying(reply), follow_up_answer="Nothing pulls it, it just drifts.")
    body = r.json()
    assert body["verdict"] == "still_there"
    assert body["evidence"] == "nothing pulls it"
    assert body["evidence_verified"] is True


def test_evidence_the_student_never_wrote_is_dropped():
    reply = {"verdict": "still_there", "evidence": "there is no gravity up there", "feedback": "Rethink it."}
    body = check(client_replying(reply), follow_up_answer="It just floats along.").json()
    assert body["evidence"] is None
    assert body["evidence_verified"] is False


def test_evidence_is_ignored_unless_still_there():
    reply = {"verdict": "fixed", "evidence": "Gravity", "feedback": "Well reasoned."}
    body = check(client_replying(reply)).json()
    assert body["evidence"] is None


def test_needs_reasoning():
    reply = {"verdict": "needs_reasoning", "evidence": None, "feedback": "Say why."}
    assert check(client_replying(reply), follow_up_answer="Gravity.").json()["verdict"] == "needs_reasoning"


def test_unknown_misconception_id_is_rejected_before_any_model_call():
    seen = []
    r = check(client_replying({}, seen), misconception_id="magic")
    assert r.status_code == 422
    assert seen == []


def test_unknown_verdict_is_an_error():
    r = check(client_replying({"verdict": "better", "evidence": None, "feedback": "Ok."}))
    assert r.status_code == 502
    assert "verdict" in r.json()["detail"]


@pytest.mark.parametrize("reply", ["not json at all", "[1, 2]", '{"verdict": "fixed"}'])
def test_malformed_replies_are_errors(reply):
    assert check(client_replying(reply)).status_code == 502


def test_feedback_that_states_the_reference_answer_is_an_error():
    reply = {"verdict": "fixed", "evidence": None, "feedback": "Yes: its speed stays at 3 km/s. Well done."}
    r = check(client_replying(reply))
    assert r.status_code == 502
    assert "gave away the answer" in r.json()["detail"]


def test_short_reference_answers_are_not_matched_in_ordinary_words():
    # "Zero." would match any sentence that says "zero"; the prompt rule covers it instead.
    assert not gives_away_answer("The net force is zero here.", QUESTIONS_BY_ID["puck-on-ice"])
    assert gives_away_answer("It lands: they land at the same time", QUESTIONS_BY_ID["vacuum-drop"])


def test_prompt_is_separate_and_message_leaves_out_the_reference_answer():
    seen = []
    check(client_replying({"verdict": "fixed", "evidence": None, "feedback": "Good."}, seen))
    system, user = seen[0]
    assert system == FOLLOW_UP_PROMPT
    assert QUESTIONS_BY_ID["probe-engine-off"].correct_answer not in user
    assert FOLLOW_UP_Q in user


def test_unknown_question_is_404():
    assert check(client_replying({}), question_id="nope").status_code == 404


def test_model_unavailable_is_503():
    assert check(client_replying(ModelUnavailable("down"))).status_code == 503

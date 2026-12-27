import json

import pytest
from fastapi.testclient import TestClient

from app.content import MISCONCEPTION_IDS, QUESTIONS, QUESTIONS_BY_ID
from app.main import create_app
from app.model import ModelUnavailable


def client_replying(reply):
    """A test client whose model returns `reply` (a dict, a string, or an exception)."""

    def completer(system: str, user: str) -> str:
        if isinstance(reply, Exception):
            raise reply
        return reply if isinstance(reply, str) else json.dumps(reply)

    return TestClient(create_app(get_completer=lambda: completer))


RIGHT_ANSWER_WRONG_REASON = {
    "answer_correct": True,
    "reasoning": "misconception",
    "misconception_id": "no-gravity-in-space",
    "evidence": "no gravity in space",
    "feedback": "Your answer is right. Rethink why.",
    "follow_up": "What keeps the Moon in orbit?",
}


def post(client, answer="It stays the same because there is no gravity in space.", **extra):
    return client.post(
        "/api/diagnose", json={"question_id": "probe-engine-off", "answer": answer, **extra}
    )


def test_content_lists_questions_and_taxonomy():
    body = client_replying({}).get("/api/content").json()
    assert len(body["questions"]) == len(QUESTIONS)
    assert {m["id"] for m in body["misconceptions"]} == MISCONCEPTION_IDS
    assert "correct_answer" not in body["questions"][0]


def test_answer_keys_cover_every_question():
    body = client_replying({}).get("/api/answer-keys").json()
    assert set(body) == set(QUESTIONS_BY_ID)
    probe = QUESTIONS_BY_ID["probe-engine-off"]
    assert body["probe-engine-off"] == {"answer": probe.correct_answer, "sound_reasoning": probe.key_idea}


def test_every_likely_misconception_exists():
    for q in QUESTIONS:
        assert set(q.likely) <= MISCONCEPTION_IDS, q.id


def test_right_answer_wrong_reason_is_returned_with_verified_evidence():
    res = post(client_replying(RIGHT_ANSWER_WRONG_REASON))
    assert res.status_code == 200
    body = res.json()
    assert body["answer_correct"] is True
    assert body["reasoning"] == "misconception"
    assert body["evidence"] == "no gravity in space"
    assert body["evidence_verified"] is True


def test_reply_wrapped_in_prose_is_accepted():
    reply = "Here is the diagnosis:\n" + json.dumps(RIGHT_ANSWER_WRONG_REASON) + "\nDone."
    assert post(client_replying(reply)).status_code == 200


def test_evidence_the_student_never_wrote_is_dropped():
    res = post(client_replying({**RIGHT_ANSWER_WRONG_REASON, "evidence": "space has no gravity"}))
    body = res.json()
    assert body["evidence"] is None
    assert body["evidence_verified"] is False


def test_bare_answer_is_unclear():
    reply = {
        "answer_correct": None,
        "reasoning": "unclear",
        "misconception_id": None,
        "evidence": None,
        "feedback": "Tell me why.",
        "follow_up": "Why do you think so?",
    }
    body = post(client_replying(reply), answer="Zero.").json()
    assert body["reasoning"] == "unclear"
    assert body["answer_correct"] is None


def test_unknown_misconception_is_rejected():
    res = post(client_replying({**RIGHT_ANSWER_WRONG_REASON, "misconception_id": "made-up"}))
    assert res.status_code == 502
    assert "unknown misconception" in res.json()["detail"]


def test_misconception_id_without_misconception_reasoning_is_rejected():
    res = post(client_replying({**RIGHT_ANSWER_WRONG_REASON, "reasoning": "sound"}))
    assert res.status_code == 502


@pytest.mark.parametrize("reply", ["no json here", "{not json}", "[1, 2]"])
def test_garbage_reply_is_rejected(reply):
    assert post(client_replying(reply)).status_code == 502


def test_model_down_is_503_with_message():
    res = post(client_replying(ModelUnavailable("The model took too long to answer.")))
    assert res.status_code == 503
    assert res.json()["detail"] == "The model took too long to answer."


def test_unknown_question_is_404():
    res = client_replying(RIGHT_ANSWER_WRONG_REASON).post(
        "/api/diagnose", json={"question_id": "nope", "answer": "x"}
    )
    assert res.status_code == 404


def test_blank_answer_is_rejected():
    assert post(client_replying(RIGHT_ANSWER_WRONG_REASON), answer="   ").status_code == 422


def test_follow_up_answer_reaches_the_model_and_counts_as_evidence():
    seen = {}

    def completer(system, user):
        seen["user"] = user
        return json.dumps({**RIGHT_ANSWER_WRONG_REASON, "evidence": "gravity stops"})

    client = TestClient(create_app(get_completer=lambda: completer))
    res = post(
        client,
        follow_up_question="What keeps the Moon in orbit?",
        follow_up_answer="Nothing, gravity stops at the atmosphere.",
    )
    assert "gravity stops at the atmosphere" in seen["user"]
    assert res.json()["evidence_verified"] is True


def test_unclear_reasoning_gets_fixed_feedback_and_follow_up_not_the_models():
    leaky = {
        "answer_correct": False,
        "reasoning": "unclear",
        "misconception_id": None,
        "evidence": None,
        "feedback": "Not quite: its speed stays at 3 km/s because no net force acts.",
        "follow_up": "An object with no forces on it continues at the same speed. Why?",
    }
    body = post(client_replying(leaky), answer="0").json()
    assert body["feedback"] == "You haven't said why yet. What makes you think so?"
    assert body["follow_up"] == "What do you think happens, and why?"
    assert body["reasoning"] == "unclear"
def test_fingerprinted_assets_negotiate_brotli_and_cache(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient

    from app import main

    assets = tmp_path / "assets"
    assets.mkdir()
    (assets / "index-AbCdEf01.js").write_text("console.log('demo');", encoding="utf-8")
    (assets / "index-AbCdEf01.js.br").write_bytes(b"HEAD does not send the body")
    monkeypatch.setattr(main, "WEB_DIST", tmp_path)
    client = TestClient(main.create_app())
    path = "/assets/index-AbCdEf01.js"
    compressed = client.head(path, headers={"Accept-Encoding": "br"})
    identity = client.head(path, headers={"Accept-Encoding": "br;q=0"})
    assert compressed.status_code == identity.status_code == 200
    assert compressed.headers["content-encoding"] == "br"
    assert identity.headers.get("content-encoding") is None
    assert compressed.headers["etag"] != identity.headers["etag"]
    assert "immutable" in compressed.headers["cache-control"]
    assert "accept-encoding" in identity.headers["vary"].lower()

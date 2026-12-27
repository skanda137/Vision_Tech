import json

from fastapi.testclient import TestClient

from app import live as live_module
from app.content import MISCONCEPTION_IDS, QUESTIONS
from app.follow_up import FOLLOW_UP_PROMPT
from app.live import LIVE_FOLLOW_UPS, LiveClass
from app.main import create_app
from app.model import ModelUnavailable

MISCONCEPTION = {
    "answer_correct": False, "reasoning": "misconception", "misconception_id": "heavier-falls-faster",
    "evidence": "heavier", "feedback": "Rethink it.", "follow_up": "model-written, not used",
}
SOUND = {"answer_correct": True, "reasoning": "sound", "misconception_id": None, "evidence": None,
         "feedback": "Good.", "follow_up": None}


class FakeClock:
    now = 0.0

    def __call__(self):
        return self.now


def make(reply=None):
    """`reply(system, user)` returns the model's text or raises. Default: misconception if 'heavier' is in the answer."""
    calls = []

    def completer(system, user):
        calls.append((system, user))
        if reply:
            return reply(system, user)
        if system == FOLLOW_UP_PROMPT:
            return json.dumps({"verdict": "fixed", "evidence": None, "feedback": "Well reasoned."})
        return json.dumps(MISCONCEPTION if "heavier" in user.split("Student's answer:")[-1] else SOUND)

    clock = FakeClock()
    live = LiveClass(lambda: completer, clock=clock, start_worker=False)
    client = TestClient(create_app(get_completer=lambda: completer, live=live))
    return client, live, calls, clock


def start(client, question_id="vacuum-drop"):
    body = client.post("/api/live", json={"question_id": question_id}).json()
    return body["code"], {"X-Teacher-Token": body["teacher_token"]}


def answer(client, code, text):
    return client.post(f"/api/live/{code}/answers", json={"answer": text})


def test_every_misconception_has_a_follow_up_question():
    assert set(LIVE_FOLLOW_UPS) == MISCONCEPTION_IDS


def test_follow_up_questions_do_not_contain_any_reference_answer():
    for q in QUESTIONS:
        first = q.correct_answer.split(".")[0].casefold()
        for text in LIVE_FOLLOW_UPS.values():
            assert len(first.split()) < 3 or first not in text.casefold(), (q.id, text)


def test_start_gives_a_readable_code_and_the_public_view_hides_the_answer_key():
    client, *_ = make()
    code, _ = start(client)
    assert len(code) == 6 and not set(code) & set("0O1IL")
    body = client.get(f"/api/live/{code.lower()}").json()
    assert body["question"]["id"] == "vacuum-drop"
    assert "correct_answer" not in json.dumps(body) and "same time" not in json.dumps(body)


def test_answers_are_accepted_at_once_and_analyzed_in_order_by_the_queue():
    client, live, calls, _ = make()
    code, teacher = start(client)
    r1 = answer(client, code, "The bowling ball, because it is heavier.")
    r2 = answer(client, code, "Same time, gravity accelerates both equally.")
    assert r1.status_code == 200 and r1.json()["label"] == "R01" and r2.json()["label"] == "R02"
    assert calls == []  # nothing analyzed yet: the reply did not wait for the model

    view = client.get(f"/api/live/{code}/teacher", headers=teacher).json()
    assert view["queued"] == 2 and [s["status"] for s in view["students"]] == ["queued", "queued"]

    live.drain()
    view = client.get(f"/api/live/{code}/teacher", headers=teacher).json()
    assert view["queued"] == 0
    assert [s["diagnosis"]["reasoning"] for s in view["students"]] == ["misconception", "sound"]
    assert "heavier" in calls[0][1] and "accelerates" in calls[1][1]


def test_follow_up_waits_for_every_queued_answer_and_replays_safely():
    client, live, _, _ = make()
    code, teacher = start(client)
    answer(client, code, "The bowling ball because it is heavier.")
    live.run_one(live.jobs.get_nowait())
    answer(client, code, "The heavier ball hits first.")
    follow_up = f"/api/live/{code}/follow-up"

    assert client.post(follow_up, headers=teacher).status_code == 409
    assert client.get(f"/api/live/{code}").json()["phase"] == "answering"
    live.drain()
    assert client.post(follow_up, headers=teacher).json() == {"sent": 2}
    assert client.post(follow_up, headers=teacher).json() == {"sent": 2}


def test_lost_answer_receipt_returns_original_row_even_after_follow_up_opens():
    client, live, calls, _ = make()
    code, teacher = start(client)
    path = f"/api/live/{code}/answers"
    submission = {"answer": "The heavier ball hits first.", "submission_key": "0123456789abcdef0123456789abcdef"}
    first = client.post(path, json=submission)
    live.drain()
    assert client.post(f"/api/live/{code}/follow-up", headers=teacher).status_code == 200
    repeated = client.post(path, json=submission)
    assert repeated.json() == first.json()

    follow = f"/api/live/{code}/students/{first.json()['student_id']}/follow-up"
    corrected = {"answer": "They hit together because both accelerate equally."}
    assert client.post(follow, json=corrected).status_code == 200
    assert client.post(follow, json=corrected).status_code == 200
    live.drain()
    assert len(calls) == 2


def test_ending_a_class_requires_its_teacher_and_skips_unstarted_work():
    client, live, calls, _ = make()
    code, teacher = start(client)
    answer(client, code, "The heavier ball lands first.")
    assert client.delete(f"/api/live/{code}").status_code == 403
    assert client.delete(f"/api/live/{code}", headers=teacher).status_code == 204
    assert client.get(f"/api/live/{code}").status_code == 404
    live.drain()
    assert calls == []


def test_phones_never_see_the_diagnosis():
    client, live, _, _ = make()
    code, _ = start(client)
    student = answer(client, code, "The bowling ball, because it is heavier.").json()["student_id"]
    live.drain()
    body = json.dumps(client.get(f"/api/live/{code}/students/{student}").json())
    assert "diagnosis" not in body and "misconception" not in body and "Rethink" not in body


def test_teacher_view_and_follow_up_need_the_teacher_token():
    client, *_ = make()
    code, _ = start(client)
    assert client.get(f"/api/live/{code}/teacher").status_code == 403
    assert client.get(f"/api/live/{code}/teacher", headers={"X-Teacher-Token": "guess"}).status_code == 403
    assert client.post(f"/api/live/{code}/follow-up").status_code == 403


def test_follow_up_goes_only_to_students_with_a_misconception_and_is_checked():
    client, live, calls, _ = make()
    code, teacher = start(client)
    flagged = answer(client, code, "The bowling ball, because it is heavier.").json()["student_id"]
    fine = answer(client, code, "Same time, gravity accelerates both equally.").json()["student_id"]
    live.drain()

    assert client.post(f"/api/live/{code}/follow-up", headers=teacher).json() == {"sent": 1}
    phone = client.get(f"/api/live/{code}/students/{flagged}").json()
    assert phone["phase"] == "follow_up"
    assert phone["follow_up_question"] == LIVE_FOLLOW_UPS["heavier-falls-faster"]
    assert client.get(f"/api/live/{code}/students/{fine}").json()["follow_up_question"] is None
    assert client.post(f"/api/live/{code}/students/{fine}/follow-up", json={"answer": "x"}).status_code == 409

    r = client.post(f"/api/live/{code}/students/{flagged}/follow-up", json={"answer": "Together: no air, same acceleration."})
    assert r.status_code == 200
    assert client.post(f"/api/live/{code}/students/{flagged}/follow-up", json={"answer": "again"}).status_code == 409
    live.drain()

    system, user = calls[-1]
    assert system == FOLLOW_UP_PROMPT and LIVE_FOLLOW_UPS["heavier-falls-faster"] in user
    row = client.get(f"/api/live/{code}/teacher", headers=teacher).json()["students"][0]
    assert row["check_status"] == "done" and row["check"]["verdict"] == "fixed"
    assert answer(client, code, "late answer").status_code == 409  # answers close at the follow-up


def test_a_failed_call_marks_the_row_and_the_queue_keeps_going():
    replies = iter([ModelUnavailable("The model provider's rate limit was hit (requests per minute)."), json.dumps(SOUND)])

    def reply(system, user):
        r = next(replies)
        if isinstance(r, Exception):
            raise r
        return r

    client, live, _, _ = make(reply)
    code, teacher = start(client)
    answer(client, code, "First")
    answer(client, code, "Second, no force needed.")
    live.drain()
    rows = client.get(f"/api/live/{code}/teacher", headers=teacher).json()["students"]
    assert rows[0]["status"] == "failed" and "requests per minute" in rows[0]["error"]
    assert rows[1]["status"] == "done"


def test_malformed_model_reply_is_a_failed_row():
    client, live, _, _ = make(lambda s, u: "not json")
    code, teacher = start(client)
    answer(client, code, "Same time.")
    live.drain()
    row = client.get(f"/api/live/{code}/teacher", headers=teacher).json()["students"][0]
    assert row["status"] == "failed" and "JSON" in row["error"]


def test_class_is_capped_at_ten_students():
    client, *_ = make()
    code, _ = start(client)
    for i in range(10):
        assert answer(client, code, f"Answer {i}").status_code == 200
    r = answer(client, code, "Eleventh")
    assert r.status_code == 409 and "full" in r.json()["detail"]


def test_blank_and_long_answers_are_rejected():
    client, *_ = make()
    code, _ = start(client)
    assert answer(client, code, "   ").status_code == 422
    assert answer(client, code, "x" * 601).status_code == 422


def test_at_most_three_sessions_and_they_end_after_two_hours():
    client, _, _, clock = make()
    codes = [start(client)[0] for _ in range(3)]
    assert client.post("/api/live", json={"question_id": "vacuum-drop"}).status_code == 409
    clock.now += live_module.SESSION_SECONDS + 1
    r = client.get(f"/api/live/{codes[0]}")
    assert r.status_code == 404 and "has ended" in r.json()["detail"]
    assert client.post("/api/live", json={"question_id": "vacuum-drop"}).status_code == 200


def test_unknown_session_or_question():
    client, *_ = make()
    assert client.get("/api/live/ZZZZZZ").json()["detail"].startswith("This session has ended")
    assert client.post("/api/live", json={"question_id": "nope"}).status_code == 404


def test_qr_code_is_an_svg_of_the_join_link():
    client, *_ = make()
    code, _ = start(client)
    r = client.get(f"/api/live/{code}/qr.svg")
    assert r.status_code == 200 and r.headers["content-type"].startswith("image/svg+xml")
    assert r.text.lstrip().startswith("<svg")
    assert 'xmlns="http://www.w3.org/2000/svg"' in r.text  # without it an <img> shows nothing


def test_the_background_worker_analyzes_without_being_asked():
    import time

    live = LiveClass(lambda: (lambda s, u: json.dumps(SOUND)), start_worker=True)
    client = TestClient(create_app(get_completer=lambda: None, live=live))
    code, teacher = start(client)
    answer(client, code, "Same time, no air.")
    for _ in range(50):
        if client.get(f"/api/live/{code}/teacher", headers=teacher).json()["students"][0]["status"] == "done":
            break
        time.sleep(0.05)
    assert client.get(f"/api/live/{code}/teacher", headers=teacher).json()["students"][0]["status"] == "done"



def test_join_link_uses_the_request_address_by_default(monkeypatch):
    monkeypatch.delenv("PUBLIC_BASE_URL", raising=False)
    client, *_ = make()
    body = client.post("/api/live", json={"question_id": "vacuum-drop"}).json()
    assert body["join_url"] == f"http://testserver/#/join?code={body['code']}"


def test_public_base_url_wins_for_the_join_link_and_qr(monkeypatch):
    monkeypatch.setenv("PUBLIC_BASE_URL", "https://radar.example.com/")
    client, *_ = make()
    code, teacher = start(client)
    view = client.get(f"/api/live/{code}/teacher", headers=teacher).json()
    assert view["join_url"] == f"https://radar.example.com/#/join?code={code}"


def test_behind_a_proxy_the_link_is_https(monkeypatch):
    monkeypatch.delenv("PUBLIC_BASE_URL", raising=False)
    monkeypatch.setenv("TRUST_PROXY", "1")
    client, *_ = make()
    body = client.post(
        "/api/live",
        json={"question_id": "vacuum-drop"},
        headers={"X-Forwarded-Proto": "https", "Host": "radar.onrender.com"},
    ).json()
    assert body["join_url"] == f"https://radar.onrender.com/#/join?code={body['code']}"


def test_without_trust_proxy_forwarded_headers_are_ignored(monkeypatch):
    monkeypatch.delenv("PUBLIC_BASE_URL", raising=False)
    monkeypatch.delenv("TRUST_PROXY", raising=False)
    client, *_ = make()
    body = client.post("/api/live", json={"question_id": "vacuum-drop"}, headers={"X-Forwarded-Proto": "https"}).json()
    assert body["join_url"].startswith("http://testserver/")

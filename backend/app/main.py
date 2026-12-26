"""HTTP API for Misconception Radar."""

import io
import logging
import os
from pathlib import Path

from dotenv import load_dotenv
import segno
from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel, Field
from fastapi.staticfiles import StaticFiles
from uvicorn.middleware.proxy_headers import ProxyHeadersMiddleware

from .content import MISCONCEPTIONS, QUESTIONS, QUESTIONS_BY_ID
from .diagnose import MAX_ANSWER_CHARS, Completer, Diagnosis, DiagnoseRequest, InvalidModelOutput, diagnose
from .follow_up import FollowUpRequest, FollowUpResult, check_follow_up
from .live import MAX_STUDENTS, LiveClass, LiveError, Session, Student
from .model import ChatCompleter, ModelUnavailable, configure_gate

NO_REASONING_FEEDBACK = "You haven't said why yet. What makes you think so?"
NO_REASONING_FOLLOW_UP = "What do you think happens, and why?"

WEB_DIST = Path(__file__).resolve().parents[2] / "web" / "dist"


def _env_completer() -> Completer:
    return ChatCompleter.from_env()


class StartLive(BaseModel):
    question_id: str


class LiveAnswer(BaseModel):
    answer: str = Field(min_length=1, max_length=MAX_ANSWER_CHARS)


def _row(s: Student) -> dict:
    return {
        "label": s.label,
        "answer": s.answer,
        "status": s.status,
        "diagnosis": s.diagnosis.model_dump() if s.diagnosis else None,
        "error": s.error,
        "follow_up_question": s.follow_up_question,
        "follow_up_answer": s.follow_up_answer,
        "check_status": s.check_status,
        "check": s.check.model_dump() if s.check else None,
        "check_error": s.check_error,
    }


def join_url(request: Request, code: str) -> str:
    """The link phones open, and the QR code's content. PUBLIC_BASE_URL (the site's https
    address) wins when set; otherwise the address this request came in on."""
    base = os.environ.get("PUBLIC_BASE_URL", "").strip() or str(request.base_url)
    return f"{base.rstrip('/')}/#/join?code={code}"


def _public(session: Session) -> dict:
    q = QUESTIONS_BY_ID[session.question_id]
    return {"code": session.code, "phase": session.phase, "question": {"id": q.id, "topic": q.topic, "prompt": q.prompt}}


def create_app(get_completer=_env_completer, live: LiveClass | None = None) -> FastAPI:
    app = FastAPI(title="Misconception Radar")
    if os.environ.get("TRUST_PROXY") == "1":
        # Behind a host's proxy (Render): take https and the client address from X-Forwarded-*.
        app.add_middleware(ProxyHeadersMiddleware, trusted_hosts="*")
    live = live or LiveClass(lambda: get_completer())

    @app.get("/api/health")
    def health() -> dict:
        return {"ok": True}

    @app.get("/api/content")
    def content() -> dict:
        return {
            "questions": [
                {"id": q.id, "topic": q.topic, "prompt": q.prompt} for q in QUESTIONS
            ],
            "misconceptions": [
                {
                    "id": m.id,
                    "name": m.name,
                    "description": m.description,
                    "teaching_action": m.teaching_action,
                }
                for m in MISCONCEPTIONS
            ],
        }

    @app.get("/api/answer-keys")
    def answer_keys() -> dict:
        """For the Teacher page only. There are no accounts, so anyone who opens
        this URL can read it; the Student page never requests it."""
        return {q.id: {"answer": q.correct_answer, "sound_reasoning": q.key_idea} for q in QUESTIONS}

    @app.post("/api/diagnose", response_model=Diagnosis)
    def diagnose_answer(request: DiagnoseRequest) -> Diagnosis:
        question = QUESTIONS_BY_ID.get(request.question_id)
        if question is None:
            raise HTTPException(404, f"Unknown question: {request.question_id}.")
        if not request.answer.strip():
            raise HTTPException(422, "The answer is empty.")
        try:
            result = diagnose(question, request, get_completer())
        except ModelUnavailable as exc:
            raise HTTPException(503, str(exc)) from exc
        except InvalidModelOutput as exc:
            raise HTTPException(502, str(exc)) from exc
        if result.reasoning == "unclear":
            # With no reasoning to respond to, the model's feedback and follow-up tended to
            # state the answer (seen with "0" on probe-engine-off), so fixed text replaces both.
            result = result.model_copy(update={"feedback": NO_REASONING_FEEDBACK, "follow_up": NO_REASONING_FOLLOW_UP})
        return result

    @app.post("/api/follow-up-check", response_model=FollowUpResult)
    def follow_up_check(request: FollowUpRequest) -> FollowUpResult:
        question = QUESTIONS_BY_ID.get(request.question_id)
        if question is None:
            raise HTTPException(404, f"Unknown question: {request.question_id}.")
        if not request.follow_up_answer.strip():
            raise HTTPException(422, "The answer is empty.")
        try:
            return check_follow_up(question, request, get_completer())
        except ModelUnavailable as exc:
            raise HTTPException(503, str(exc)) from exc
        except InvalidModelOutput as exc:
            raise HTTPException(502, str(exc)) from exc

    def live_call(fn, *args):
        try:
            return fn(*args)
        except LiveError as exc:
            raise HTTPException(exc.status, str(exc)) from exc

    @app.post("/api/live")
    def live_start(body: StartLive, request: Request) -> dict:
        session = live_call(live.start, body.question_id)
        return {
            "code": session.code,
            "teacher_token": session.teacher_token,
            "max_students": MAX_STUDENTS,
            "join_url": join_url(request, session.code),
        }

    @app.get("/api/live/{code}")
    def live_public(code: str) -> dict:
        return _public(live_call(live.public, code))

    @app.get("/api/live/{code}/qr.svg")
    def live_qr(code: str, request: Request) -> Response:
        session = live_call(live.public, code)
        # On a laptop, open the Teacher page by its network address so phones can reach the link.
        url = join_url(request, session.code)
        out = io.BytesIO()
        # A full SVG document: an <img> will not draw an SVG without its xmlns.
        segno.make(url, error="m").save(out, kind="svg", scale=8, border=2, dark="#000", light="#fff", xmldecl=False)
        return Response(out.getvalue(), media_type="image/svg+xml")

    @app.post("/api/live/{code}/answers")
    def live_answer(code: str, body: LiveAnswer) -> dict:
        student = live_call(live.submit_answer, code, body.answer)
        return {"student_id": student.id, "label": student.label}

    @app.get("/api/live/{code}/students/{student_id}")
    def live_student(code: str, student_id: str) -> dict:
        session, student = live_call(live.student, code, student_id)
        # Phones never see the diagnosis: only that it arrived, and later the follow-up.
        return {
            **_public(session),
            "follow_up_question": student.follow_up_question,
            "follow_up_answered": student.follow_up_answer is not None,
        }

    @app.post("/api/live/{code}/students/{student_id}/follow-up")
    def live_student_follow_up(code: str, student_id: str, body: LiveAnswer) -> dict:
        live_call(live.submit_follow_up, code, student_id, body.answer)
        return {"ok": True}

    @app.get("/api/live/{code}/teacher")
    def live_teacher(code: str, request: Request, x_teacher_token: str | None = Header(default=None)) -> dict:
        session = live_call(live.teacher_view, code, x_teacher_token)
        return {
            **_public(session),
            "join_url": join_url(request, session.code),
            "max_students": MAX_STUDENTS,
            "queued": live.queued(session),
            "students": [_row(s) for s in session.students.values()],
        }

    @app.post("/api/live/{code}/follow-up")
    def live_follow_up(code: str, x_teacher_token: str | None = Header(default=None)) -> dict:
        return {"sent": live_call(live.send_follow_up, code, x_teacher_token)}

    if WEB_DIST.is_dir():
        app.mount("/", StaticFiles(directory=WEB_DIST, html=True), name="web")

    return app


load_dotenv()
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
configure_gate()  # fails at startup if MIN_CALL_INTERVAL_SECONDS is missing or invalid
app = create_app()

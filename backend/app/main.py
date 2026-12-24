"""HTTP API for Misconception Radar."""

import logging
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.staticfiles import StaticFiles

from .content import MISCONCEPTIONS, QUESTIONS, QUESTIONS_BY_ID
from .diagnose import Completer, Diagnosis, DiagnoseRequest, InvalidModelOutput, diagnose
from .follow_up import FollowUpRequest, FollowUpResult, check_follow_up
from .model import ChatCompleter, ModelUnavailable

NO_REASONING_FEEDBACK = "You haven't said why yet. What makes you think so?"
NO_REASONING_FOLLOW_UP = "What do you think happens, and why?"

WEB_DIST = Path(__file__).resolve().parents[2] / "web" / "dist"


def _env_completer() -> Completer:
    return ChatCompleter.from_env()


def create_app(get_completer=_env_completer) -> FastAPI:
    app = FastAPI(title="Misconception Radar")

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

    if WEB_DIST.is_dir():
        app.mount("/", StaticFiles(directory=WEB_DIST, html=True), name="web")

    return app


load_dotenv()
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
app = create_app()

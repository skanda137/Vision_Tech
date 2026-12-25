"""Live class: students answer on their phones, the teacher watches results arrive.

Everything is held in memory. A restart ends every session; phones and the teacher
view then show that the session has ended. Run the server as one process.
"""

import logging
import queue
import secrets
import threading
import time
from dataclasses import dataclass, field
from typing import Literal

from .content import MISCONCEPTION_IDS, QUESTIONS_BY_ID
from .diagnose import Completer, Diagnosis, DiagnoseRequest, InvalidModelOutput, diagnose
from .follow_up import FollowUpRequest, FollowUpResult, check_follow_up
from .model import ModelUnavailable

log = logging.getLogger("misconception_radar.live")

MAX_STUDENTS = 10
MAX_SESSIONS = 3
SESSION_SECONDS = 2 * 60 * 60
CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"  # no 0/O, 1/I/L
CODE_LENGTH = 6

# Approved 25 Dec 2026: one follow-up per misconception, each a new situation.
# None of them states the answer to any of the 8 questions.
LIVE_FOLLOW_UPS: dict[str, str] = {
    "motion-needs-force": "A curling stone has been let go and is sliding across nearly frictionless "
    "ice. Is a forward force acting on it? What does that mean for its speed? Explain.",
    "heavier-falls-faster": "On the Moon, where there is no air, an astronaut drops a hammer and a "
    "feather from the same height at the same moment. Which reaches the ground first? Explain.",
    "pair-forces-cancel": "Standing on a skateboard, you push on a wall and the wall pushes back on "
    "you just as hard. Why do you roll away while the wall stays put? Explain.",
    "zero-velocity-zero-force": "A swinging pendulum stops for an instant at the end of its swing. "
    "At that instant, is there a net force on it? Explain.",
    "no-gravity-in-space": "What keeps the Moon moving in a curve around the Earth instead of "
    "flying off in a straight line? Explain.",
    "force-equals-velocity": "A car drives along a straight road at a steady 50 km/h. How does the "
    "engine's forward push compare with the friction and air drag holding it back? Explain.",
    "bigger-object-bigger-force": "A heavy bowling ball hits a light pin. While they touch, which "
    "one pushes harder on the other? Explain.",
    "curved-path-memory": "A hammer thrower spins a ball on a wire and lets go. Seen from above, "
    "what path does the ball take just after it is released? Explain.",
}

Status = Literal["queued", "done", "failed"]


@dataclass
class Student:
    id: str
    label: str
    answer: str
    status: Status = "queued"
    diagnosis: Diagnosis | None = None
    error: str | None = None
    follow_up_question: str | None = None
    follow_up_answer: str | None = None
    check_status: Status | None = None
    check: FollowUpResult | None = None
    check_error: str | None = None


@dataclass
class Session:
    code: str
    teacher_token: str
    question_id: str
    created: float
    phase: Literal["answering", "follow_up"] = "answering"
    students: dict[str, Student] = field(default_factory=dict)


class LiveError(Exception):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status


ENDED = "This session has ended. Ask your teacher for a new code."


class LiveClass:
    """Sessions plus one queue. Jobs run one at a time, in order, through the model's rate gate."""

    def __init__(self, get_completer, clock=time.monotonic, start_worker: bool = True) -> None:
        self.get_completer = get_completer
        self.clock = clock
        self.lock = threading.Lock()
        self.sessions: dict[str, Session] = {}
        self.jobs: queue.Queue[tuple[str, str, str]] = queue.Queue()
        if start_worker:
            threading.Thread(target=self._work, name="live-queue", daemon=True).start()

    # --- sessions -------------------------------------------------------------------------

    def _purge(self) -> None:
        now = self.clock()
        for code in [c for c, s in self.sessions.items() if now - s.created > SESSION_SECONDS]:
            del self.sessions[code]

    def _session(self, code: str) -> Session:
        session = self.sessions.get(code.strip().upper())
        if session is None:
            raise LiveError(404, ENDED)
        return session

    def _teacher(self, code: str, token: str | None) -> Session:
        session = self._session(code)
        if not token or not secrets.compare_digest(token, session.teacher_token):
            raise LiveError(403, "Only the teacher who started this session can do that.")
        return session

    def start(self, question_id: str) -> Session:
        if question_id not in QUESTIONS_BY_ID:
            raise LiveError(404, f"Unknown question: {question_id}.")
        with self.lock:
            self._purge()
            if len(self.sessions) >= MAX_SESSIONS:
                raise LiveError(409, "Too many live classes are running. Try again later.")
            code = "".join(secrets.choice(CODE_ALPHABET) for _ in range(CODE_LENGTH))
            while code in self.sessions:
                code = "".join(secrets.choice(CODE_ALPHABET) for _ in range(CODE_LENGTH))
            session = Session(code, secrets.token_urlsafe(24), question_id, self.clock())
            self.sessions[code] = session
            return session

    def public(self, code: str) -> Session:
        with self.lock:
            self._purge()
            return self._session(code)

    def teacher_view(self, code: str, token: str | None) -> Session:
        with self.lock:
            self._purge()
            return self._teacher(code, token)

    # --- students -------------------------------------------------------------------------

    def submit_answer(self, code: str, answer: str) -> Student:
        answer = answer.strip()
        if not answer:
            raise LiveError(422, "The answer is empty.")
        with self.lock:
            self._purge()
            session = self._session(code)
            if session.phase != "answering":
                raise LiveError(409, "Answers are closed for this question.")
            if len(session.students) >= MAX_STUDENTS:
                raise LiveError(409, f"This class is full ({MAX_STUDENTS} students).")
            student = Student(
                id=secrets.token_urlsafe(16),
                label=f"R{len(session.students) + 1:02d}",
                answer=answer,
            )
            session.students[student.id] = student
            self.jobs.put(("answer", session.code, student.id))
            return student

    def student(self, code: str, student_id: str) -> tuple[Session, Student]:
        with self.lock:
            self._purge()
            session = self._session(code)
            student = session.students.get(student_id)
            if student is None:
                raise LiveError(404, "This answer is not part of the session.")
            return session, student

    def send_follow_up(self, code: str, token: str | None) -> int:
        """Gives each student whose answer named a misconception that misconception's question."""
        with self.lock:
            session = self._teacher(code, token)
            session.phase = "follow_up"
            sent = 0
            for s in session.students.values():
                d = s.diagnosis
                if d and d.reasoning == "misconception" and d.misconception_id in MISCONCEPTION_IDS:
                    s.follow_up_question = LIVE_FOLLOW_UPS[d.misconception_id]
                    sent += 1
            return sent

    def submit_follow_up(self, code: str, student_id: str, answer: str) -> Student:
        answer = answer.strip()
        if not answer:
            raise LiveError(422, "The answer is empty.")
        with self.lock:
            session = self._session(code)
            student = session.students.get(student_id)
            if student is None:
                raise LiveError(404, "This answer is not part of the session.")
            if not student.follow_up_question:
                raise LiveError(409, "There is no follow-up question for you.")
            if student.follow_up_answer is not None:
                raise LiveError(409, "You have already answered the follow-up.")
            student.follow_up_answer = answer
            student.check_status = "queued"
            self.jobs.put(("check", session.code, student.id))
            return student

    # --- queue ----------------------------------------------------------------------------

    def queued(self, session: Session) -> int:
        return sum(s.status == "queued" for s in session.students.values()) + sum(
            s.check_status == "queued" for s in session.students.values()
        )

    def _work(self) -> None:
        while True:
            self.run_one(self.jobs.get())

    def drain(self) -> None:
        """Runs every waiting job now. For tests."""
        while not self.jobs.empty():
            self.run_one(self.jobs.get_nowait())

    def run_one(self, job: tuple[str, str, str]) -> None:
        kind, code, student_id = job
        with self.lock:
            session = self.sessions.get(code)
            student = session and session.students.get(student_id)
            if not student:
                return  # the session ended while the job waited
            question = QUESTIONS_BY_ID[session.question_id]
            first = student.diagnosis
        try:
            complete: Completer = self.get_completer()
            if kind == "answer":
                result = diagnose(question, DiagnoseRequest(question_id=question.id, answer=student.answer), complete)
            else:
                result = check_follow_up(question, FollowUpRequest(
                    question_id=question.id,
                    answer=student.answer,
                    misconception_id=first.misconception_id,
                    follow_up_question=student.follow_up_question,
                    follow_up_answer=student.follow_up_answer,
                ), complete)
            error = None
        except (ModelUnavailable, InvalidModelOutput) as exc:
            result, error = None, str(exc)
        except Exception:  # keep the queue alive; the row shows the failure
            log.exception("live job failed")
            result, error = None, "Something went wrong analyzing this answer."
        with self.lock:
            if kind == "answer":
                student.diagnosis, student.error = result, error
                student.status = "failed" if error else "done"
            else:
                student.check, student.check_error = result, error
                student.check_status = "failed" if error else "done"

"""Run the hand-written cases against the live model and write eval/results.json.

Usage, from the repo root with the backend venv active and MODEL_API_KEY set:
    python eval/run.py

The figures it prints are development results on cases the team wrote. Nobody
independent has checked them. Publish only what this script writes.
"""

import json
import logging
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from dotenv import load_dotenv  # noqa: E402

from app.content import QUESTIONS_BY_ID  # noqa: E402
from app.diagnose import DiagnoseRequest, InvalidModelOutput, diagnose  # noqa: E402
from app.model import ChatCompleter, ModelUnavailable  # noqa: E402

# Groq free plan for openai/gpt-oss-120b: 10 req/min, 100 req/day, 8K tokens/min.
# One call is about 1.2K to 2K tokens, so 20 s apart keeps a minute under about 6K tokens.
PACE_SECONDS = 20


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    load_dotenv(ROOT / "backend" / ".env")
    started = time.perf_counter()
    completer = ChatCompleter.from_env()
    cases = [json.loads(line) for line in (ROOT / "eval" / "cases.jsonl").read_text("utf-8").splitlines() if line.strip()]

    rows = []
    for i, case in enumerate(cases, 1):
        if i > 1:
            time.sleep(PACE_SECONDS)
        request = DiagnoseRequest(question_id=case["question_id"], answer=case["answer"])
        try:
            got = diagnose(QUESTIONS_BY_ID[case["question_id"]], request, completer).model_dump()
            error = None
        except (InvalidModelOutput, ModelUnavailable) as exc:
            got, error = None, str(exc)
        rows.append({"case": i, **case, "got": got, "error": error})
        mark = "error" if error else ("ok" if got["reasoning"] == case["reasoning"] else "miss")
        print(f"{i:>2}/{len(cases)} {mark:<5} {case['question_id']}")

    answered = [r for r in rows if r["got"]]
    misconception_cases = [r for r in answered if r["reasoning"] == "misconception"]
    right_wrong = [r for r in answered if r["reasoning"] == "misconception" and r["answer_correct"]]

    def share(hits: int, total: int) -> dict:
        return {"hits": hits, "total": total}

    summary = {
        "cases": len(rows),
        "seconds": round(time.perf_counter() - started),
        "errors": len(rows) - len(answered),
        "reasoning_label": share(sum(r["got"]["reasoning"] == r["reasoning"] for r in answered), len(answered)),
        "misconception_id_on_misconception_cases": share(
            sum(r["got"]["misconception_id"] == r["misconception_id"] for r in misconception_cases), len(misconception_cases)
        ),
        "right_answer_wrong_reason_caught": share(
            sum(r["got"]["reasoning"] == "misconception" and r["got"]["answer_correct"] is True for r in right_wrong), len(right_wrong)
        ),
        "answer_correct": share(sum(r["got"]["answer_correct"] == r["answer_correct"] for r in answered), len(answered)),
    }
    out = {
        "run_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "model": completer.model,
        "note": "Development results on cases the team wrote. No independent check.",
        "summary": summary,
        "rows": rows,
    }
    (ROOT / "eval" / "results.json").write_text(json.dumps(out, indent=2), "utf-8")
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()

# Misconception Radar: spec v0.2 (23 Dec 2026)

Built as described below. Changes from v0.1 are noted inline.

## Problem

In physics, a correct final answer can hide wrong reasoning. A teacher marking
short answers sees the answers, not which misconceptions are common across the class.

## Users

- **Student:** answers a conceptual question and gets feedback on their reasoning,
  not just the answer.
- **Teacher:** pastes a class's answers and sees which misconceptions dominate.

## Student flow

1. Pick a question from the bank (conceptual mechanics to start).
2. Type an answer with a short reason.
3. Get a diagnosis:
   - `answer_correct`: true / false / null (cannot tell)
   - `reasoning`: `sound` | `misconception` | `unclear`
   - `misconception_id`: from the fixed taxonomy, or null
   - `evidence`: the student's own words that triggered the diagnosis
   - `follow_up`: one question that tests the suspected misconception
4. Answer the follow-up and get a new diagnosis.

"Right answer, wrong reason" is its own result (correct answer + misconception)
and is shown prominently.
An answer with no reasoning (for example "Zero.") is `unclear`: shown as
**Needs reasoning** and never counted as sound or as a misconception.

## Teacher flow

- Choose a bank question and paste up to 10 answers (v0.2: was 30, cut for the free-plan rate limit), one per line. Rows are
  labelled R01, R02... Warn the teacher not to paste names and that answers
  are sent to the model provider.
- Rows are sent one at a time, in order, with progress ("7 of 24 analyzed").
- Results: ranked horizontal bars of misconception counts (v0.2: bars replace the radar, which reads eight categories less accurately), per-row table,
  a teaching action for the most common misconception, and CSV export.
- On the first failed row: stop, show the row and the server's message, keep
  finished rows, and mark the view **incomplete**. No automatic retry.
- Changing the question or the text discards results, including late replies.
- A demo dataset is available, labelled "Simulated sample" on screen and in
  exports; live results are labelled "Your class, analyzed live".

## Misconception taxonomy (new, written for this project)

Small and fixed. Each entry has an id, a description, typical student wording, and a
teaching action. Starting set (mechanics):

| id | Misconception |
|----|---------------|
| `motion-needs-force` | A moving object needs a continuing force to keep moving |
| `heavier-falls-faster` | Heavier objects fall faster (no air resistance) |
| `pair-forces-cancel` | Action–reaction forces cancel each other out |
| `zero-velocity-zero-force` | At the top of a throw, velocity is zero so force is zero |
| `no-gravity-in-space` | There is no gravity in space / gravity needs air |
| `force-equals-velocity` | Force is proportional to speed, not acceleration |
| `bigger-object-bigger-force` | In a collision the bigger object pushes harder (v0.2) |
| `curved-path-memory` | An object released from a curve keeps curving (v0.2) |

## Architecture

- **Backend:** Python, FastAPI.
  - `GET /api/content`: the question bank and the taxonomy (v0.2)
  - `POST /api/diagnose` `{question_id, answer}`: returns the diagnosis above
  - Model calls go through an OpenAI-compatible client; endpoint, model and key
    come from environment variables.
  - The model output is validated against a schema. Invalid output returns a
    clear error, with no silent fallback.
  - No answers are stored.
- **Frontend:** React + TypeScript + Vite, with two pages: Student and Teacher.
- **Tests:** pytest with a stubbed model; Playwright with a mocked `/api/diagnose`.

## Evaluation

- `eval/cases.jsonl`: hand-written cases (answer, expected verdict, expected id).
- `eval/run.py`: runs the live model and writes the agreement figures to a file.
- Only numbers produced by that script are published, labelled "development
  results on cases the team wrote, no independent check".

## Out of scope for v0.1

Accounts, saved classes, student names, topics beyond mechanics.

## Decisions (v0.2)

1. Stack: FastAPI + React/TypeScript/Vite.
2. Model: any OpenAI-compatible endpoint, NVIDIA's by default; key in `backend/.env`.
3. Eight bank questions.
4. Taxonomy extended to eight entries.

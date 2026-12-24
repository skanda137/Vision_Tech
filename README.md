# Misconception Radar

A right answer in physics can hide a wrong reason. Misconception Radar reads a
student's short answer and checks the reasoning as well as the result.

- **Student page:** answer a conceptual mechanics question and say why. You get a
  verdict such as *Right answer, wrong reason*, the words in your answer that gave
  it away (shown only when they appear in your answer exactly), and one
  follow-up question that tests the idea in a new situation.
- **Teacher page (Check my class):** choose a question and paste up to 10 answers,
  one per line. Each row is analyzed in order, paced to the model provider's
  rate limit. You see how many answers hold each
  misconception, what to teach next, a row-by-row table and a CSV export. A
  simulated sample is available and is labelled as such everywhere it appears.

## How a diagnosis is made

1. The server sends the question, its correct answer and a fixed list of eight
   mechanics misconceptions to a language model.
2. The model must return strict JSON: whether the answer is correct, whether the
   reasoning is `sound`, a `misconception` or `unclear`, which misconception, the
   student's words that show it, short feedback and a follow-up question.
3. The server rejects any reply that does not fit, including an unknown
   misconception id. It does not fill in or guess values.
4. A quoted phrase the student never wrote is dropped rather than shown.
5. An answer with no reasoning, such as "Zero.", is marked **Needs reasoning**. It
   is not counted as sound or as a misconception.

The content lives in [backend/app/content.py](backend/app/content.py): 8
questions and 8 misconceptions, each with a teaching action.

## Run it

Needs Python 3.12+ and Node 20+.

```
# API
cd backend
python -m venv .venv
.venv/Scripts/activate        # macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env          # then put your key in MODEL_API_KEY
uvicorn app.main:app --port 8000

# Web (second terminal)
cd web
npm install
npm run dev                   # http://localhost:5173, proxies /api to :8000
```

For a single-process deploy, run `npm run build` in `web/`. The API then serves
`web/dist` at `/`.

The model is called through any OpenAI-compatible chat endpoint. The default is
NVIDIA's (`https://integrate.api.nvidia.com/v1`, `meta/llama-3.3-70b-instruct`),
and both can be changed in `.env`; development used Groq
(`https://api.groq.com/openai/v1`, `openai/gpt-oss-120b`). Student answers are
sent to that provider.

Calls go through one rate gate in `backend/app/model.py`: one at a time, at least
7.5 s apart (Groq's free plan allows 10 requests a minute, and 6 s spacing still
hit it), and a wait until the provider's token window resets when its
`x-ratelimit-remaining-tokens` header is below the expected cost of a call.
There are no retries; a 429 shows only the kind of limit and the retry time,
not the provider's full message, which names the account. On Groq's free
plan this model allows 100 requests a day, shared by everyone using one key.

## Tests

```
cd backend && .venv/Scripts/python -m pytest    # API and validation, model stubbed
cd web && npm run lint && npm run build && npm test   # Playwright, API mocked
```

## Evaluation

[eval/cases.jsonl](eval/cases.jsonl) holds 25 cases the team wrote by hand.
`python eval/run.py` runs them against the live model and writes
`eval/results.json`. Any figure quoted for this project must come from that file.
These are development results on cases the team wrote, with no independent
check. No results are published yet.

One label was revised after the first run (24 December 2026): case 20 ("Yes
there is some gravity, but it is tiny because there is no air up there…") was
marked as a correct answer. It is not: gravity at the station is about 90% of
its value on the ground, not tiny, so its expected correctness is now "not
correct". The model had called it not correct; the label was wrong, not the
model. Case 23 was also disputed and was left as written.

## Limits

- Mechanics only: 8 questions, 8 misconceptions.
- The model can be wrong. A diagnosis is a starting point for a conversation, not a grade.
- No accounts and no storage. Nothing is saved between visits.

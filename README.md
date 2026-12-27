# Misconception Radar

A right answer in physics can hide a wrong reason. Misconception Radar reads a
student's short answer and checks the reasoning as well as the result.

- **Demo:** open `/#/demo` to compare two correct answers with different
  reasoning, reveal what the teacher can teach next and see a follow-up. The
  walkthrough is scripted and runs without a model connection.
- **Student page:** answer a conceptual mechanics question and say why. You get a
  verdict such as *Right answer, wrong reason*, the words in your answer that gave
  it away (shown only when they appear in your answer exactly), and a follow-up
  question. After a named misconception, the follow-up answer is checked and
  marked **Fixed on this check**, **Still there** or **Needs reasoning**, with up
  to three attempts in all.
- **Teacher page, Live class:** start a session for one question. Students scan a
  QR code or type a 6-character code and answer on their phones. Answers are
  analyzed one at a time as they arrive, and the teacher view updates every 2
  seconds: ranked misconception bars, what to teach next and a row-by-row table.
   After all accepted answers are analyzed, **Send follow-up** gives each student whose answer named a misconception one
  question about it; the bars then show how many are Fixed, Still there or
  Waiting.
- **Teacher page, Check my class:** paste up to 10 answers, one per line, for
  answers collected on paper. The results can be exported to CSV. If analysis
  stops partway through, retry from the failed row and keep the completed rows.
- **Simulated sample:** a finished view with answers the team wrote. It is
  labelled as simulated everywhere it appears.
- **Answer key:** the Teacher page shows each question's reference answer and
  what sound reasoning must include. The Student and phone pages never request it.

Pasting and drag-and-drop are blocked in every student answer box. This stops a
quick paste, not a determined copier: voice typing and keyboard suggestions still
work.

## How a diagnosis is made

1. The server sends the question, its correct answer and a fixed list of eight
   mechanics misconceptions to a language model.
2. The model must return strict JSON: whether the answer is correct, whether the
   reasoning is `sound`, a `misconception` or `unclear`, which misconception, the
   student's words that show it, short feedback and a follow-up question.
3. The server rejects any reply that does not fit, including an unknown
   misconception id. It does not fill in or guess values.
4. A quoted phrase the student never wrote is dropped rather than shown.
5. An answer with no reasoning, such as "Zero.", is marked **Needs reasoning**,
   and the model's feedback and follow-up are replaced with fixed text ("You
   haven't said why yet. What makes you think so?" and "What do you think
   happens, and why?"). The model's own text tended to state the answer.
6. Sound reasoning with no clear answer is shown as **No clear answer**, never as
   sound.

A follow-up after a named misconception is checked with a separate prompt
([backend/app/follow_up.py](backend/app/follow_up.py)) that never receives the
reference answer. Feedback that repeats the reference answer word for word is
rejected; one- and two-word answers such as "Zero." are not checked this way.

The content lives in [backend/app/content.py](backend/app/content.py): 8
questions and 8 misconceptions, each with a teaching action. The live class's 8
follow-up questions, one per misconception, are in
[backend/app/live.py](backend/app/live.py).

## Run it

Needs Python 3.12+ and Node 20.19+.

```
# API
cd backend
python -m venv .venv
.venv/Scripts/activate        # macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env          # then fill in MODEL_API_KEY and MIN_CALL_INTERVAL_SECONDS
uvicorn app.main:app --port 8000

# Web (second terminal)
cd web
npm install
npm run dev                   # http://localhost:5173, proxies /api to :8000
```

For a single-process run, use `npm run build` in `web/`; the API then serves
`web/dist` at `/`.

**Settings** (in `backend/.env` locally, or the host's environment):

| Setting | Required | Meaning |
|---|---|---|
| `MODEL_API_KEY` | yes | Key for the model provider. |
| `MIN_CALL_INTERVAL_SECONDS` | yes | Seconds between model calls. The server will not start without it. `7.5` suits Groq's free plan. |
| `MODEL_BASE_URL`, `MODEL_NAME` | no | Any OpenAI-compatible chat endpoint. Defaults to NVIDIA's (`meta/llama-3.3-70b-instruct`); development used Groq (`https://api.groq.com/openai/v1`, `openai/gpt-oss-120b`). |
| `PUBLIC_BASE_URL` | no | The site's public address, used for the live class's join link and QR code. Without it, the address the teacher's browser used. |
| `TRUST_PROXY` | no | `1` behind a host's proxy, so the join link uses `https`. Set in the Dockerfile. |

Student answers are sent to the model provider.

### Live class on a laptop over Wi-Fi

Phones must reach the laptop:

1. Mark the Wi-Fi network as **Private** in Windows settings. On a Public network
   Windows blocks incoming connections.
2. Start the API with `--host 0.0.0.0` and allow it through the firewall on
   private networks.
3. Open the Teacher page at the laptop's network address (shown by `ipconfig`),
   for example `http://192.168.1.20:8000/#/teacher?source=room`, not at
   `127.0.0.1`. The QR code uses that address. The page warns when it is opened
   at `127.0.0.1`.

Some networks, often college or office Wi-Fi, stop devices reaching each other.
A phone hotspot works instead. Stop the server when you are done: while it runs
with `--host 0.0.0.0`, anyone on the network can use it.

## Deploy (Render)

[render.yaml](render.yaml) and the [Dockerfile](Dockerfile) deploy one paid
instance (`0.5c-512mb`) running one process. The image builds the web page with
Node and serves it from the API. Render terminates HTTPS in front of it.

1. Push the repository, then in the Render dashboard choose **New > Blueprint**
   and connect it.
2. Enter the secrets Render asks for: `MODEL_API_KEY`,
   `MIN_CALL_INTERVAL_SECONDS` and `PUBLIC_BASE_URL` (the service's
   `https://….onrender.com` address; it can be added after the first deploy).
3. Deploys are manual (`autoDeployTrigger: off`): every deploy starts a new
   instance, which ends any live class in progress.

Do not use a free instance (they spin down after 15 minutes without traffic) and
do not run more than one instance or worker: live classes live in one process's
memory.

## Live class limits

- 10 students per session, one answer and one follow-up answer each. Retrying a
  submission after a lost response keeps the same row.
- At most 3 sessions at once. Each ends after 2 hours or when the teacher
  confirms **End class**. Export results before ending the class.
- Answers of up to 600 characters.
- The follow-up goes only to students whose answer named a misconception.
  **Send follow-up** waits for all accepted answers to be analyzed and then
  closes new answers. The teacher can expand each group to review the individual
  follow-up answers, evidence when available, and feedback.
- Everything is held in memory. A restart or redeploy ends every session; phones
  and the teacher view then say the session has ended and offer a new code.
- No names, logins or database. Each phone keeps an id the server issued, and
  teacher actions need a token only the teacher's tab holds.
- Answers are analyzed one at a time, at least `MIN_CALL_INTERVAL_SECONDS`
  apart. At 7.5 s, 10 answers take roughly 75 to 95 seconds.

The QR code is generated with [segno](https://pypi.org/project/segno/).

## Rate limits

Calls go through one rate gate in `backend/app/model.py`: one at a time, at least
`MIN_CALL_INTERVAL_SECONDS` apart, and a wait until the provider's token window
resets when its `x-ratelimit-remaining-tokens` header is below the expected cost
of a call. There are no retries. A 429 shows only the kind of limit and the retry
time, not the provider's full message, which names the account.

On Groq's free plan this model allows 10 requests a minute and 100 a day, shared
by everyone using one key: about five 10-student live classes with one follow-up
round each. A public deployment has no login, so anyone with the link can spend
the key's budget; set a spending limit with the provider before sharing it.

## Tests

```
cd backend && .venv/Scripts/python -m pytest    # API, validation, gate, live class; model stubbed
cd web && npm run lint && npm run build && npm test   # Playwright, API mocked
```

The tests never call the model. The live class was checked by hand on three
phones over home Wi-Fi against the real model.

The built web assets use fingerprinted URLs, long-lived caching, and Brotli
when the browser supports it. The API marks student and session responses
non-cacheable and logs rolling p95 application latency by route without
including student text or IDs. A short circuit breaker pauses model calls
after repeated provider connection failures or server errors.

## Evaluation

[eval/cases.jsonl](eval/cases.jsonl) holds 25 cases the team wrote by hand.
`python eval/run.py` runs them against the live model and writes
`eval/results.json`. Any figure quoted for this project must come from that file.
These are development results on cases the team wrote, with no independent
check. No accuracy figure is claimed.

Run `python eval/run_follow_up.py --base-url http://127.0.0.1:8000` against a
running server to check six separate follow-up cases, including a guessed
answer and a correct result with faulty reasoning. These are scripted
development cases too.

The original diagnosis evaluation does not cover an answer that gives a
reason but no decision. Neither evaluation measures student learning in a
real class.

The same case can get a different misconception between runs, even at
temperature 0: case 8 did on 24 December 2026. One run does not settle a score.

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
- The answer key is served at `/api/answer-keys` without a login, so a student
  who finds that address can read it.
- For answers that give a reason, the model's feedback and follow-up question
  are not checked for giving the answer away.

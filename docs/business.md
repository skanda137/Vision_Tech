# Misconception Radar: business case

**Evidence so far: teachers interviewed: 0. Paying customers: 0.** Everything
below about buyers, prices and use is an assumption until teachers are asked.

## User and buyer

- **User:** a physics teacher running a class of students aged about 14 to 18.
  Students answer one conceptual question on their phones; the teacher sees which
  misconceptions are common within minutes and sends a follow-up to check whether
  each one is fixed.
- **Buyer: coaching centres teaching classes 9 to 12.** *Assumption, not
  validated.* The reasoning: a centre runs many sections of the same topics, and
  one teacher can reuse a question bank across them. No centre has been asked.

## Price

- **₹499 per teacher per month.** *Assumption, not validated.* No teacher or
  centre has been asked what they would pay.

## Costs

| Item | Cost | Source |
|---|---|---|
| Hosting: one always-on instance (`0.5c-512mb`) | US$7 a month | [render.com/pricing](https://render.com/pricing) |
| Model input, `openai/gpt-oss-120b` | US$0.33 per million tokens | [Groq model page](https://console.groq.com/docs/model/openai/gpt-oss-120b) |
| Model output, same model | US$0.71 per million tokens | same page |
| Tokens per diagnosis | about 760 to 1,580 in, 180 to 630 out | our server logs, 24 December 2026 |

**Cost per model call:** about US$0.0004 to US$0.001, so roughly US$0.40 to
US$1.00 per 1,000 calls. This is calculated from the prices and token counts
above. The follow-up check uses its own prompt, and its token count has not been
measured.

**Per teacher, per month:** *Assumption:* 5 live classes a week, 10 students, one
follow-up round, gives about 20 calls a class and 400 calls a month: about
US$0.15 to US$0.40 in model cost. Hosting is a fixed US$7 a month, shared by all
teachers on one instance.

Whether one teacher's ₹499 covers the US$7 of hosting depends on the exchange
rate on the day; check it before quoting a break-even.

## The rate limit is a cost

- **Free plan:** 10 requests a minute and 100 a day for this model
  ([Groq rate limits](https://console.groq.com/docs/rate-limits)). That is about
  five 10-student classes a day, and a 10-student round takes 75 to 95 seconds
  because calls are spaced 7.5 seconds apart. It is enough for a demo, not for a
  school.
- **Developer plan:** base limits of 1,000 requests and 250,000 tokens a minute
  for this model ([Groq models](https://console.groq.com/docs/models)). Daily
  limits are not shown publicly. The spacing between calls is a setting
  (`MIN_CALL_INTERVAL_SECONDS`), so a paid plan makes a round take seconds, not a
  minute and a half.
- **Spend control:** Groq lets paid accounts set a monthly cap that blocks calls
  when reached ([Groq spend limits](https://console.groq.com/docs/spend-limits)).
  The app has no login, so a cap is required before the link is shared.

## First 10 teachers (plan)

1. Ask before building more: visit coaching centres that teach physics to
   classes 9 to 12, show the live class on three phones, and ask what they use
   now, what a wrong-reason answer costs them and what they would pay. Record the
   answers as they are given.
2. Offer a free trial of one month to the teachers who ask for it, on a deployed
   link with a spend cap.
3. Count, per teacher: live classes run, follow-ups sent, and whether they ran a
   second class without being asked. Those counts, not this page, decide whether
   the ₹499 assumption stands.

No teacher, centre or school has agreed to any of this.

## Risks

- **The model can be wrong.** The team's own 25-case check shows misses, and the
  same answer can get a different label between runs. A diagnosis is a prompt
  for a conversation, not a grade.
- **No validated demand.** Teachers interviewed: 0. The buyer and price above
  may both be wrong.
- **Abuse of the budget.** No login means anyone with the link can use the
  model; the spend cap limits the damage, it does not prevent it.
- **Answers can leak.** For answers that give a reason, the model's feedback and
  follow-up are not checked for stating the answer, and the answer key is
  readable at a public address.
- **Live classes are fragile.** They live in one process's memory; a restart or
  deploy ends every class in progress.
- **Student data goes to a third party.** Every answer is sent to the model
  provider. Nothing stops a student typing a name into an answer.
- **Scope.** Mechanics only: 8 questions and 8 misconceptions.

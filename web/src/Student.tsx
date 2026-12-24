import type { ClipboardEvent, DragEvent } from 'react';
import { useRef, useState } from 'react';
import type { Content, Diagnosis, FollowUpCheck } from './api';
import { ApiError, checkFollowUp, diagnose, FOLLOW_UP_LABEL, misconceptionName, VERDICT_LABEL, verdictOf } from './api';
import { Marked, Skeleton } from './components';

const MAX_CHARS = 600;
const MAX_ATTEMPTS = 3;

const PASTE_OFF = 'Pasting is off. Type your answer in your own words.';

/** Stops a quick paste or drop. Voice typing and keyboard suggestions still get through. */
function useNoPaste() {
  const [blocked, setBlocked] = useState(false);
  const block = (e: ClipboardEvent | DragEvent) => {
    e.preventDefault();
    setBlocked(true);
  };
  return { blocked, clear: () => setBlocked(false), handlers: { onPaste: block, onDrop: block } };
}

/** The first answer and plain follow-ups carry a diagnosis; a follow-up to a named misconception carries a check. */
type Attempt =
  | { asked: string | null; answer: string; diagnosis: Diagnosis; check?: undefined }
  | { asked: string; answer: string; check: FollowUpCheck; diagnosis?: undefined };

export function Student({ content, questionId, onQuestion }: {
  content: Content;
  questionId: string;
  onQuestion: (id: string) => void;
}) {
  const question = content.questions.find((q) => q.id === questionId) ?? content.questions[0];
  const [answer, setAnswer] = useState('');
  const [followAnswer, setFollowAnswer] = useState('');
  const [attempts, setAttempts] = useState<Attempt[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useRef(0);
  const mainPaste = useNoPaste();
  const followPaste = useNoPaste();

  async function send(asked: string | null, text: string) {
    const id = ++run.current;
    setPending(true);
    setError(null);
    try {
      const first = attempts[0]?.diagnosis;
      let next: Attempt;
      if (asked && first?.reasoning === 'misconception' && first.misconception_id) {
        const check = await checkFollowUp({
          question_id: question.id,
          answer: attempts[0].answer,
          misconception_id: first.misconception_id,
          follow_up_question: asked,
          follow_up_answer: text,
        });
        next = { asked, answer: text, check };
      } else {
        const diagnosis = await diagnose({
          question_id: question.id,
          answer: asked ? attempts[0].answer : text,
          ...(asked ? { follow_up_question: asked, follow_up_answer: text } : {}),
        });
        next = { asked, answer: text, diagnosis };
      }
      if (id !== run.current) return;
      setAttempts((prev) => (asked ? [...prev, next] : [next]));
      setFollowAnswer('');
    } catch (e) {
      if (id !== run.current) return;
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Try again.');
    } finally {
      if (id === run.current) setPending(false);
    }
  }

  const last = attempts.at(-1);
  const first = attempts[0]?.diagnosis;
  // After a named misconception, the same follow-up is asked again until it is fixed.
  const checking = first?.reasoning === 'misconception' && !!first.misconception_id;
  const followUp = checking ? first.follow_up : (last?.diagnosis?.follow_up ?? null);
  const fixed = last?.check?.verdict === 'fixed';
  const canFollow = followUp !== null && !fixed && attempts.length < MAX_ATTEMPTS;

  return (
    <div className="student">
      <nav className="qlist" aria-label="Questions">
        <h2 className="qlist__head">Questions</h2>
        <ol>
          {content.questions.map((q, i) => (
            <li key={q.id}>
              <button
                type="button"
                className="qlist__item"
                aria-current={q.id === question.id ? 'true' : undefined}
                onClick={() => onQuestion(q.id)}
              >
                <span className="qlist__n measured">{String(i + 1).padStart(2, '0')}</span>
                <span className="qlist__topic">{q.topic}</span>
                <span className="qlist__prompt">{q.prompt}</span>
              </button>
            </li>
          ))}
        </ol>
      </nav>

      <div className="work">
        <form
          className="panel ask"
          onSubmit={(e) => {
            e.preventDefault();
            if (answer.trim()) send(null, answer.trim());
          }}
        >
          <p className="ask__topic">{question.topic}</p>
          <p className="ask__prompt">{question.prompt}</p>
          <label className="field-label" htmlFor="answer">Your answer, and why</label>
          <textarea
            id="answer"
            name="answer"
            rows={4}
            maxLength={MAX_CHARS}
            value={answer}
            placeholder="Give the answer, then the reason in a sentence."
            aria-describedby={mainPaste.blocked ? 'answer-paste' : undefined}
            {...mainPaste.handlers}
            onChange={(e) => {
              mainPaste.clear();
              setAnswer(e.target.value);
              if (attempts.length || error) {
                run.current++;
                setAttempts([]);
                setError(null);
                setPending(false);
              }
            }}
          />
          {mainPaste.blocked && <p id="answer-paste" className="hint is-bad" role="status">{PASTE_OFF}</p>}
          <div className="ask__row">
            <span className="hint measured">{answer.length} / {MAX_CHARS}</span>
            <button
              type="submit"
              className={attempts.length ? 'btn' : 'btn btn--primary'}
              disabled={!answer.trim() || pending}
              aria-busy={pending && attempts.length === 0 ? 'true' : undefined}
            >
              {pending && attempts.length === 0 ? 'Checking…' : 'Check my reasoning'}
            </button>
          </div>
        </form>

        {attempts.length === 0 && !pending && !error && (
          <section className="panel empty" aria-label="Diagnosis">
            <h2>Your diagnosis appears here</h2>
            <p>Whether the answer is right, whether the reasoning holds, and the words in your answer that decided it.</p>
          </section>
        )}

        {attempts.length > 0 && (
          <ol className="trail" aria-label="Diagnoses">
            {attempts.map((a, i) => (
              <li key={i} className="trail__entry">
                {a.check ? <CheckRecord attempt={a} index={i} content={content} /> : <Record attempt={a} index={i} content={content} />}
              </li>
            ))}
          </ol>
        )}

        {pending && (
          <section className="panel" aria-live="polite" aria-label="Checking">
            <p className="hint">Checking your reasoning…</p>
            <Skeleton lines={3} />
          </section>
        )}

        {error && (
          <section className="panel panel--error" role="alert">
            <h2>That check did not finish</h2>
            <p>{error}</p>
          </section>
        )}

        {canFollow && !pending && (
          <form
            className="panel follow"
            onSubmit={(e) => {
              e.preventDefault();
              if (followAnswer.trim()) send(followUp, followAnswer.trim());
            }}
          >
            <p className="follow__label">{last?.check ? 'Try this one again' : 'One more question'}</p>
            <p className="follow__q">{followUp}</p>
            <label className="visually-hidden" htmlFor="follow">Your answer to the follow-up</label>
            <textarea
              id="follow"
              name="follow"
              rows={3}
              maxLength={MAX_CHARS}
              value={followAnswer}
              placeholder="Answer, and say why."
              aria-describedby={followPaste.blocked ? 'follow-paste' : undefined}
              {...followPaste.handlers}
              onChange={(e) => {
                followPaste.clear();
                setFollowAnswer(e.target.value);
              }}
            />
            {followPaste.blocked && <p id="follow-paste" className="hint is-bad" role="status">{PASTE_OFF}</p>}
            <div className="ask__row">
              <span className="hint">Your first answer is sent with it.</span>
              <button type="submit" className="btn btn--primary" disabled={!followAnswer.trim()}>
                Answer the follow-up
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

const CHECK_CLASS = { fixed: 'sound', still_there: 'misconception', needs_reasoning: 'needs-reasoning' } as const;

function CheckRecord({ attempt, index, content }: { attempt: Attempt; index: number; content: Content }) {
  const c = attempt.check!;
  return (
    <article className={`panel record record--${CHECK_CLASS[c.verdict]}`} aria-live="polite">
      <p className="record__when">{`Follow-up ${index}: checking ${misconceptionName(content.misconceptions, c.misconception_id)}`}</p>
      <h2 className="record__verdict">{FOLLOW_UP_LABEL[c.verdict]}</h2>
      <p className="record__asked">{attempt.asked}</p>
      <blockquote className="record__words">
        <Marked text={attempt.answer} evidence={c.evidence} />
      </blockquote>
      {c.evidence && <p className="hint">The marked words are copied exactly from your answer.</p>}
      <p className="record__feedback">{c.feedback}</p>
    </article>
  );
}

function Record({ attempt, index, content }: { attempt: Attempt; index: number; content: Content }) {
  const d = attempt.diagnosis!;
  const verdict = verdictOf(d);
  const misconception = content.misconceptions.find((m) => m.id === d.misconception_id);
  return (
    <article className={`panel record record--${verdict}`} aria-live="polite">
      <p className="record__when">{index === 0 ? 'Your answer' : `After follow-up ${index}`}</p>
      <h2 className="record__verdict">{VERDICT_LABEL[verdict]}</h2>
      <dl className="record__facts">
        <div>
          <dt>Answer</dt>
          <dd className={d.answer_correct === null ? '' : d.answer_correct ? 'is-ok' : 'is-bad'}>
            {d.answer_correct === null ? 'No clear answer' : d.answer_correct ? 'Right' : 'Not right'}
          </dd>
        </div>
        <div>
          <dt>Reasoning</dt>
          <dd className={d.reasoning === 'sound' ? 'is-ok' : d.reasoning === 'misconception' ? 'is-bad' : ''}>
            {d.reasoning === 'sound' ? 'Holds up' : d.reasoning === 'misconception' ? 'Misconception' : 'Not given'}
          </dd>
        </div>
        {misconception && (
          <div>
            <dt>Suggests</dt>
            <dd className="is-cool">{misconceptionName(content.misconceptions, d.misconception_id)}</dd>
          </div>
        )}
      </dl>
      {attempt.asked && <p className="record__asked">{attempt.asked}</p>}
      <blockquote className="record__words">
        <Marked text={attempt.answer} evidence={d.evidence} />
      </blockquote>
      {d.evidence && <p className="hint">The marked words are copied exactly from your answer.</p>}
      {misconception && <p className="record__desc">{misconception.description}</p>}
      <p className="record__feedback">{d.feedback}</p>
    </article>
  );
}

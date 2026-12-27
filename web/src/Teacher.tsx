import { useEffect, useMemo, useRef, useState } from 'react';
import type { AnswerKey, Content, Source } from './api';
import { ApiError, diagnose, getAnswerKeys } from './api';
import type { ClassRow } from './csv';
import type { Failure } from './Results';
import { LiveTeacher } from './LiveTeacher';
import { AnswerKeyPanel, ClassResults } from './Results';
import { SAMPLE_ANSWERS, SAMPLE_QUESTION_ID, SAMPLE_RESULTS } from './sample';

const MAX_ROWS = 10;

const SOURCE_TAB: Record<Source, string> = { live: 'Check my class', room: 'Live class', sample: 'Simulated sample' };

const rowLabel = (i: number) => `R${String(i + 1).padStart(2, '0')}`;
const linesOf = (text: string) => text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);


export function Teacher({ content, source, onSource }: {
  content: Content;
  source: Source;
  onSource: (s: Source) => void;
}) {
  const [questionId, setQuestionId] = useState(content.questions[0].id);
  const [text, setText] = useState('');
  const [results, setResults] = useState<ClassRow['diagnosis'][]>([]);
  const [running, setRunning] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [ranFor, setRanFor] = useState<string[] | null>(null);
  const run = useRef(0);
  const abort = useRef<AbortController | null>(null);

  const [keys, setKeys] = useState<Record<string, AnswerKey> | null>(null);
  const [keysError, setKeysError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    getAnswerKeys().then(
      (k) => live && setKeys(k),
      (e) => live && setKeysError(e instanceof ApiError ? e.message : 'The answer key could not be loaded.'),
    );
    return () => {
      live = false;
    };
  }, []);

  const lines = useMemo(() => linesOf(text), [text]);
  const tooMany = lines.length > MAX_ROWS;

  function discard() {
    run.current++;
    abort.current?.abort();
    setResults([]);
    setRunning(false);
    setFailure(null);
    setRanFor(null);
  }

  async function analyze() {
    const resume = failure !== null && ranFor !== null;
    const first = resume ? results.length : 0;
    if (resume) {
      run.current++;
      abort.current?.abort();
      setFailure(null);
    } else {
      discard();
    }
    const id = run.current;
    const controller = new AbortController();
    abort.current = controller;
    const rows = resume ? ranFor : lines;
    setRanFor(rows);
    setRunning(true);
    for (let i = first; i < rows.length; i++) {
      try {
        const d = await diagnose({ question_id: questionId, answer: rows[i] }, controller.signal);
        if (id !== run.current) return;
        setResults((prev) => [...prev, d]);
      } catch (e) {
        if (id !== run.current) return;
        setFailure({ row: rowLabel(i), message: e instanceof ApiError ? e.message : 'The request failed.' });
        setRunning(false);
        return;
      }
    }
    if (id === run.current) setRunning(false);
  }

  const view =
    source === 'sample'
      ? {
          questionId: SAMPLE_QUESTION_ID,
          rows: SAMPLE_ANSWERS.map((answer, i) => ({ label: rowLabel(i), answer, diagnosis: SAMPLE_RESULTS[i] })),
          incomplete: false,
        }
      : ranFor && {
          questionId,
          rows: ranFor.map((answer, i) => ({ label: rowLabel(i), answer, diagnosis: results[i] })),
          incomplete: failure !== null,
        };

  return (
    <div className="teacher">
      <fieldset className="seg" aria-label="Data source">
        <legend className="visually-hidden">Data source</legend>
        {(['live', 'room', 'sample'] as const).map((s) => (
          <span key={s}>
            <input type="radio" name="source" id={`source-${s}`} value={s} checked={source === s} onChange={() => onSource(s)} />
            <label htmlFor={`source-${s}`}>{SOURCE_TAB[s]}</label>
          </span>
        ))}
      </fieldset>

      {source === 'room' ? (
        <LiveTeacher content={content} keys={keys} keysError={keysError} />
      ) : (
      <>
      {source === 'live' && (
        <form
          className="panel classform"
          onSubmit={(e) => {
            e.preventDefault();
            if (lines.length && !tooMany && !running) analyze();
          }}
        >
          <div className="classform__q">
            <label className="field-label" htmlFor="question">Question</label>
            <select
              id="question"
              name="question"
              value={questionId}
              onChange={(e) => {
                discard();
                setQuestionId(e.target.value);
              }}
            >
              {content.questions.map((q, i) => (
                <option key={q.id} value={q.id}>{`${i + 1}. ${q.topic}: ${q.prompt}`}</option>
              ))}
            </select>
          </div>
          <div className="classform__answers">
            <label className="field-label" htmlFor="answers">Student answers, one per line</label>
            <textarea
              id="answers"
              name="answers"
              rows={8}
              value={text}
              aria-describedby="answers-note answers-count"
              placeholder={'It keeps going because nothing slows it down.\nIt stops because the engine is off.'}
              onChange={(e) => {
                discard();
                setText(e.target.value);
              }}
            />
            <p id="answers-note" className="hint">
              Paste answers only, never names: rows are labelled R01, R02 and so on. Answers are sent to the model provider to be analyzed, one at a time and paced to its rate limit, so each row can take several seconds.
            </p>
          </div>
          <div className="classform__row">
            <span id="answers-count" className={tooMany ? 'hint is-bad measured' : 'hint measured'}>
              {lines.length} of {MAX_ROWS} answers{tooMany ? ', remove some to continue' : ''}
            </span>
            <button type="submit" className="btn btn--primary" disabled={!lines.length || tooMany || running} aria-busy={running ? 'true' : undefined}>
              {running ? 'Analyzing…' : failure ? 'Retry remaining answers' : 'Analyze class'}
            </button>
          </div>
          {ranFor && (
            <div className="progress" aria-live="polite">
              <span className="progress__text measured">
                {results.length} of {ranFor.length} analyzed
              </span>
              <span className="progress__track" aria-hidden="true">
                <span className="progress__fill keep-motion" style={{ transform: `scaleX(${results.length / ranFor.length})` }} />
              </span>
            </div>
          )}
        </form>
      )}

      <AnswerKeyPanel answerKey={keys?.[source === 'sample' ? SAMPLE_QUESTION_ID : questionId]} error={keysError} />

      {view ? (
        <ClassResults
          content={content}
          source={source}
          questionId={view.questionId}
          rows={view.rows}
          incomplete={view.incomplete}
          failure={failure}
          running={running}
        />
      ) : (
        <section className="panel empty" aria-label="Results">
          <h2>Results appear here, row by row</h2>
          <p>Choose a question, paste up to 10 answers and press Analyze class. Or open the simulated sample to see a finished view.</p>
        </section>
      )}
      </>
      )}
    </div>
  );
}


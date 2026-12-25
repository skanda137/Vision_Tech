import { useEffect, useMemo, useRef, useState } from 'react';
import type { AnswerKey, Content, Source } from './api';
import { ApiError, diagnose, getAnswerKeys, misconceptionName, SOURCE_LABEL, verdictOf } from './api';
import { Bars, Marked, VerdictChip } from './components';
import type { ClassRow } from './csv';
import { download, toCsv } from './csv';
import { SAMPLE_ANSWERS, SAMPLE_QUESTION_ID, SAMPLE_RESULTS } from './sample';

const MAX_ROWS = 10;

const rowLabel = (i: number) => `R${String(i + 1).padStart(2, '0')}`;
const linesOf = (text: string) => text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

type Failure = { row: string; message: string };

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
    discard();
    const id = run.current;
    const controller = new AbortController();
    abort.current = controller;
    const rows = lines;
    setRanFor(rows);
    setRunning(true);
    for (let i = 0; i < rows.length; i++) {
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
        {(['live', 'sample'] as const).map((s) => (
          <span key={s}>
            <input type="radio" name="source" id={`source-${s}`} value={s} checked={source === s} onChange={() => onSource(s)} />
            <label htmlFor={`source-${s}`}>{s === 'live' ? 'Check my class' : 'Simulated sample'}</label>
          </span>
        ))}
      </fieldset>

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
              {running ? 'Analyzing…' : 'Analyze class'}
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
    </div>
  );
}

function AnswerKeyPanel({ answerKey, error }: { answerKey: AnswerKey | undefined; error: string | null }) {
  return (
    <section className="panel key" aria-label="Answer key">
      <h3>Answer key</h3>
      {error ? (
        <p className="hint">{error}</p>
      ) : answerKey ? (
        <dl className="key__list">
          <div><dt>Reference answer</dt><dd>{answerKey.answer}</dd></div>
          <div><dt>Sound reasoning includes</dt><dd>{answerKey.sound_reasoning}</dd></div>
        </dl>
      ) : (
        <p className="hint">Loading the answer key…</p>
      )}
      <p className="hint">For teachers. Students are not shown this.</p>
    </section>
  );
}

function ClassResults({ content, source, questionId, rows, incomplete, failure, running }: {
  content: Content;
  source: Source;
  questionId: string;
  rows: ClassRow[];
  incomplete: boolean;
  failure: Failure | null;
  running: boolean;
}) {
  const label = SOURCE_LABEL[source];
  const done = rows.filter((r) => r.diagnosis);
  const verdicts = done.map((r) => verdictOf(r.diagnosis!));
  const count = (...vs: string[]) => verdicts.filter((v) => vs.includes(v)).length;
  const sound = count('sound');
  const misc = count('misconception', 'right-wrong-reason');
  const rightWrong = count('right-wrong-reason');
  const needs = count('needs-reasoning');
  const other = count('incorrect');
  const noAnswer = count('no-answer');

  const bars = content.misconceptions
    .map((m) => ({ id: m.id, label: m.name, count: done.filter((r) => r.diagnosis!.misconception_id === m.id).length }))
    .filter((b) => b.count > 0)
    .sort((a, b) => b.count - a.count);
  const top = bars[0] && content.misconceptions.find((m) => m.id === bars[0].id);
  const question = content.questions.find((q) => q.id === questionId);

  return (
    <section className="results" aria-label={`Results: ${label}`}>
      <header className="results__head">
        <div>
          <h2>{source === 'sample' ? 'A simulated class of 24' : 'Your class'}</h2>
          <p className="results__q">{question?.prompt}</p>
        </div>
        <div className="results__tools">
          <span className={`chip ${source === 'sample' ? 'chip--quiet' : 'chip--cool'}`}>{label}</span>
          <button
            type="button"
            className="btn"
            disabled={!done.length || running}
            onClick={() =>
              download(
                `misconception-radar-${source === 'sample' ? 'simulated-sample' : 'your-class'}${incomplete ? '-incomplete' : ''}.csv`,
                toCsv(rows, label, questionId, content.misconceptions),
              )
            }
          >
            Export CSV
          </button>
        </div>
      </header>

      {incomplete && failure && (
        <div className="panel panel--error" role="alert">
          <h3>Incomplete: row {failure.row} failed</h3>
          <p>{failure.message}</p>
          <p className="hint">
            {done.length} of {rows.length} rows were analyzed before it stopped. Everything below covers those rows only. Press Analyze class to run again.
          </p>
        </div>
      )}

      <dl className="stats">
        <div><dt>Analyzed</dt><dd className="measured">{done.length}<span className="stats__of"> / {rows.length}</span></dd></div>
        <div><dt>Sound reasoning</dt><dd className="measured">{sound}</dd></div>
        <div>
          <dt>Misconception</dt>
          <dd className="measured">{misc}</dd>
          <p className="stats__note">{rightWrong} with the right answer</p>
        </div>
        <div><dt>Needs reasoning</dt><dd className="measured">{needs}</dd></div>
        {noAnswer > 0 && <div><dt>No clear answer</dt><dd className="measured">{noAnswer}</dd></div>}
        {other > 0 && <div><dt>Wrong, unnamed</dt><dd className="measured">{other}</dd></div>}
      </dl>

      <div className="split">
        <div className="panel">
          <h3>Misconceptions, most common first</h3>
          {bars.length ? <Bars data={bars} total={done.length} /> : <p className="hint">None found in the rows analyzed so far.</p>}
        </div>
        <div className="panel action">
          <h3>Teach this next</h3>
          {top ? (
            <>
              <p className="action__name">{top.name}</p>
              <p className="hint measured">{bars[0].count} of {done.length} answers</p>
              <p>{top.teaching_action}</p>
            </>
          ) : (
            <p className="hint">A teaching action appears once a misconception is found.</p>
          )}
        </div>
      </div>

      <div className="tablewrap">
        <table className="table">
          <thead>
            <tr><th scope="col">Row</th><th scope="col">Answer</th><th scope="col">Verdict</th><th scope="col">Misconception</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label} className={r.diagnosis ? '' : 'is-pending'}>
                <th scope="row" className="measured">{r.label}</th>
                <td><Marked text={r.answer} evidence={r.diagnosis?.evidence ?? null} /></td>
                <td>{r.diagnosis ? <VerdictChip diagnosis={r.diagnosis} /> : <span className="hint">{running ? 'Waiting' : 'Not analyzed'}</span>}</td>
                <td>{misconceptionName(content.misconceptions, r.diagnosis?.misconception_id ?? null)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="footnote">
        Source: {label}.{' '}
        {source === 'sample'
          ? 'These answers and results were written by the team to show the view. They are not real students.'
          : 'Each row was diagnosed by the model when you pressed Analyze class. Needs reasoning is counted neither as sound nor as a misconception.'}
      </p>
    </section>
  );
}

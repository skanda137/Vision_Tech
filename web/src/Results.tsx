import type { AnswerKey, Content, Source } from './api';
import { misconceptionName, SOURCE_LABEL, verdictOf } from './api';
import { Bars, Marked, VerdictChip } from './components';
import type { ClassRow } from './csv';
import { download, toCsv } from './csv';

export type Failure = { row: string; message: string };

export function AnswerKeyPanel({ answerKey, error }: { answerKey: AnswerKey | undefined; error: string | null }) {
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

export function ClassResults({ content, source, questionId, rows, incomplete, failure, running }: {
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
                <td>
                  {r.diagnosis ? (
                    <VerdictChip diagnosis={r.diagnosis} />
                  ) : r.error ? (
                    <span className="hint is-bad">Failed: {r.error}</span>
                  ) : (
                    <span className="hint">{running ? 'Waiting' : 'Not analyzed'}</span>
                  )}
                </td>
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
          : source === 'room'
            ? 'Each row was typed on a phone and diagnosed by the model as it arrived, one at a time. Needs reasoning is counted neither as sound nor as a misconception.'
            : 'Each row was diagnosed by the model when you pressed Analyze class. Needs reasoning is counted neither as sound nor as a misconception.'}
      </p>
    </section>
  );
}

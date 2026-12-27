import { useEffect, useState } from 'react';
import type { AnswerKey, Content, LiveTeacherView } from './api';
import { ApiError, endLive, FOLLOW_UP_LABEL, getLiveTeacher, liveQrPath, misconceptionName, poll, sendLiveFollowUps, startLive } from './api';
import type { BarDatum } from './components';
import { Bars, Marked, Skeleton } from './components';
import type { ClassRow } from './csv';
import { AnswerKeyPanel, ClassResults } from './Results';

const POLL_MS = 2000;
const STORE = 'misconception-radar-live-teacher';

type Saved = { code: string; token: string };

/** The teacher tab remembers its session, so a reload does not lose the class. */
function loadSaved(): Saved | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(STORE) ?? 'null');
    return v && typeof v.code === 'string' && typeof v.token === 'string' ? v : null;
  } catch {
    return null;
  }
}
function save(v: Saved | null) {
  try {
    if (v) sessionStorage.setItem(STORE, JSON.stringify(v));
    else sessionStorage.removeItem(STORE);
  } catch {
    /* private mode: the class still runs until the tab is reloaded */
  }
}

const messageOf = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);
const isLocalhost = () => ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);

export function LiveTeacher({ content, keys, keysError }: {
  content: Content;
  keys: Record<string, AnswerKey> | null;
  keysError: string | null;
}) {
  const [saved, setSaved] = useState<Saved | null>(loadSaved);
  const [questionId, setQuestionId] = useState(content.questions[0].id);
  const [view, setView] = useState<LiveTeacherView | null>(null);
  const [ended, setEnded] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<number | null>(null);

  // Every 2 s, fetch the class. No model calls: the server's queue does the analysis.
  const code = saved?.code ?? null;
  const token = saved?.token ?? null;
  useEffect(() => {
    if (!code || !token) return;
    let live = true;
    const tick = () =>
      getLiveTeacher(code, token).then(
        (v) => {
          if (!live) return;
          setView(v);
          setOffline(false);
        },
        (e) => {
          if (!live) return;
          if (e instanceof ApiError && (e.status === 404 || e.status === 403)) {
            save(null);
            setEnded(e.message);
          } else setOffline(true);
        },
      );
    const stop = poll(tick, POLL_MS);
    return () => {
      live = false;
      stop();
    };
  }, [code, token]);

  async function start() {
    setBusy(true);
    setError(null);
    try {
      const s = await startLive(questionId);
      const next = { code: s.code, token: s.teacher_token };
      save(next);
      setView(null);
      setEnded(null);
      setSent(null);
      setSaved(next);
    } catch (e) {
      setError(messageOf(e, 'The class could not be started.'));
    } finally {
      setBusy(false);
    }
  }

  async function followUp() {
    if (!code || !token) return;
    setBusy(true);
    setError(null);
    try {
      setSent((await sendLiveFollowUps(code, token)).sent);
    } catch (e) {
      setError(messageOf(e, 'The follow-up could not be sent.'));
    } finally {
      setBusy(false);
    }
  }

  async function closeClass() {
    if (!code || !token || !window.confirm('End this class? The join link and results will expire.')) return;
    setBusy(true);
    setError(null);
    try {
      try {
        await endLive(code, token);
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 404)) throw e;
      }
      save(null);
      setSaved(null);
      setView(null);
      setEnded(null);
      setSent(null);
    } catch (e) {
      setError(messageOf(e, 'The class could not be ended.'));
    } finally {
      setBusy(false);
    }
  }

  if (!saved || ended) {
    return (
      <>
        {ended && (
          <section className="panel panel--error" role="alert">
            <h3>Session ended</h3>
            <p>{ended}</p>
          </section>
        )}
        <form className="panel classform" onSubmit={(e) => { e.preventDefault(); start(); }}>
          <div className="classform__q">
            <label className="field-label" htmlFor="live-question">Question</label>
            <select id="live-question" name="question" value={questionId} onChange={(e) => setQuestionId(e.target.value)}>
              {content.questions.map((q, i) => (
                <option key={q.id} value={q.id}>{`${i + 1}. ${q.topic}: ${q.prompt}`}</option>
              ))}
            </select>
          </div>
          <p className="hint">
            Students join on their phones with a code or QR code, up to 10 of them. Their answers are analyzed one at a time, paced to the model provider's rate limit.
          </p>
          {error && <p className="hint is-bad" role="alert">{error}</p>}
          <div className="classform__row">
            <span />
            <button type="submit" className="btn btn--primary" disabled={busy}>
              {busy ? 'Starting…' : ended ? 'Start a new class' : 'Start live class'}
            </button>
          </div>
        </form>
        <AnswerKeyPanel answerKey={keys?.[questionId]} error={keysError} />
      </>
    );
  }

  // The server's link is the QR code's content, so the text always matches what phones scan.
  const joinLink = view?.join_url ?? `${window.location.origin}${window.location.pathname}#/join?code=${saved.code}`;
  const students = view?.students ?? [];
  const answered = students.length;
  const flaggedRows = students.filter((s) => s.follow_up_question);
  const canFollowUp = view?.phase === 'answering' && view.queued === 0 && !offline && sent === null &&
    students.some((s) => s.diagnosis?.reasoning === 'misconception');
  const rows: ClassRow[] = students.map((s) => ({
    label: s.label,
    answer: s.answer,
    diagnosis: s.diagnosis ?? undefined,
    error: s.error ?? undefined,
  }));

  return (
    <>
      <section className="panel live" aria-label="Live class">
        <div className="live__join">
          <img className="live__qr" src={liveQrPath(saved.code)} alt={`QR code for the join link, class code ${saved.code}`} width={176} height={176} />
          <div>
            <p className="field-label">Class code</p>
            <p className="live__code measured">{saved.code}</p>
            <a className="hint live__link" href={joinLink} target="_blank" rel="noopener noreferrer">{joinLink}</a>
            {isLocalhost() && (
              <p className="hint is-bad">
                Phones cannot reach this address. Open this page at the laptop's network address, for example http://192.168.x.x:8000, so the QR code works.
              </p>
            )}
          </div>
        </div>
        <div className="live__status">
          <p className="measured" aria-live="polite">
            {answered} of {view?.max_students ?? 10} answered
            {view && view.queued > 0 ? `, ${view.queued} waiting to be analyzed` : ''}
          </p>
          {offline && <p className="hint">Can't reach the server right now. Still trying…</p>}
          <div className="live__actions">
            {view?.phase === 'follow_up' ? (
              <p className="hint">Follow-up sent to {sent ?? flaggedRows.length} {(sent ?? flaggedRows.length) === 1 ? 'student' : 'students'}. New answers are closed.</p>
            ) : (
              <>
                <button type="button" className="btn btn--primary" disabled={!canFollowUp || busy} onClick={followUp}>
                  Send follow-up
                </button>
                <p className="hint">{sent !== null ? 'Sending the follow-up…'
                  : view && view.queued > 0 ? 'Wait for every answer to be analyzed before sending.'
                  : 'This closes new answers.'}</p>
              </>
            )}
            <button type="button" className="btn" disabled={busy} onClick={closeClass}>End class</button>
          </div>
          {error && <p className="hint is-bad" role="alert">{error}</p>}
        </div>
      </section>

      {view && <AnswerKeyPanel answerKey={keys?.[view.question.id]} error={keysError} />}

      {view?.phase === 'follow_up' && <FollowUpResults view={view} content={content} />}

      {!view ? (
        <section className="panel" aria-label="Loading class results" aria-busy="true"><Skeleton /></section>
      ) : students.length > 0 ? (
        <ClassResults
          content={content}
          source="room"
          questionId={view.question.id}
          rows={rows}
          incomplete={rows.some((r) => Boolean(r.error))}
          failure={null}
          running={view.queued > 0}
        />
      ) : (
        <section className="panel empty" aria-label="Results">
          <h2>Waiting for the first answer</h2>
          <p>Answers appear here as phones send them, and the bars fill as each one is analyzed.</p>
        </section>
      )}
    </>
  );
}

function FollowUpResults({ view, content }: { view: LiveTeacherView; content: Content }) {
  const groups = new Map<string, LiveTeacherView['students']>();
  for (const s of view.students) {
    const id = s.diagnosis?.misconception_id;
    if (s.follow_up_question && id) groups.set(id, [...(groups.get(id) ?? []), s]);
  }
  const all = [...groups.values()].flat();
  const fixed = all.filter((s) => s.check?.verdict === 'fixed').length;

  return (
    <section className="panel" aria-label="Follow-up results">
      <h3>Follow-up results</h3>
      <p className="hint measured">Fixed on this check: {fixed} of {all.length}</p>
      {[...groups.entries()].map(([id, rows]) => {
        const count = (pred: (s: (typeof rows)[number]) => boolean) => rows.filter(pred).length;
        const data: BarDatum[] = [
          { id: 'fixed', label: 'Fixed', count: count((s) => s.check?.verdict === 'fixed') },
          { id: 'still', label: 'Still there', count: count((s) => s.check?.verdict === 'still_there') },
          { id: 'needs', label: 'Needs reasoning', count: count((s) => s.check?.verdict === 'needs_reasoning') },
          { id: 'waiting', label: 'Waiting', count: count((s) => s.follow_up_answer === null) },
          { id: 'checking', label: 'Checking', count: count((s) => s.check_status === 'queued') },
        ];
        const failed = count((s) => s.check_status === 'failed');
        const name = misconceptionName(content.misconceptions, id);
        return (
          <div key={id} className="followup__group">
            <p className="action__name">{name}</p>
            <Bars data={data} total={rows.length} scaleTo={rows.length} label={`Follow-up results: ${name}`} />
            {failed > 0 && <p className="hint is-bad">{failed} could not be checked.</p>}
            <details>
              <summary>Read follow-up answers</summary>
              <p className="hint">{rows[0].follow_up_question}</p>
              <ul className="followup__answers">
                {rows.map((row) => (
                  <li key={row.label}>
                    <strong>{row.label}</strong>
                    {' · '}
                    {row.check ? FOLLOW_UP_LABEL[row.check.verdict]
                      : row.check_status === 'failed' ? 'Could not check'
                      : row.check_status === 'queued' ? 'Checking' : 'Waiting'}
                    {row.follow_up_answer && <p><Marked text={row.follow_up_answer} evidence={row.check?.evidence ?? null} /></p>}
                    {(row.check?.feedback || row.check_error) && <p className="hint">{row.check?.feedback || row.check_error}</p>}
                  </li>
                ))}
              </ul>
            </details>
          </div>
        );
      })}
    </section>
  );
}

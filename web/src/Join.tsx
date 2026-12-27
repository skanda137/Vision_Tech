import { useEffect, useRef, useState } from 'react';
import type { LivePublic } from './api';
import { ApiError, getLive, getLiveStudent, poll, sendLiveAnswer, sendLiveFollowUp } from './api';
import { Skeleton } from './components';
import { PASTE_OFF, useNoPaste } from './noPaste';

const MAX_CHARS = 600;
const POLL_MS = 2000;

/** The phone keeps the id the server issued, so a reload still shows "Received". */
const storeKey = (code: string) => `misconception-radar-live-${code}`;
const savedId = (code: string) => {
  try {
    return localStorage.getItem(storeKey(code));
  } catch {
    return null;
  }
};
const saveId = (code: string, id: string | null) => {
  try {
    if (id) localStorage.setItem(storeKey(code), id);
    else localStorage.removeItem(storeKey(code));
  } catch {
    /* private mode: the page still works until it is reloaded */
  }
};

function loadSubmissionKey(code: string) {
  const generated = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
  try {
    const key = `${storeKey(code)}-submission`;
    const existing = localStorage.getItem(key);
    if (existing && /^[0-9a-f]{32}$/.test(existing)) return existing;
    localStorage.setItem(key, generated);
  } catch {
    // Retrying in the same tab still works when storage is unavailable.
  }
  return generated;
}

type Stage =
  | { kind: 'code' }
  | { kind: 'loading' }
  | { kind: 'answer'; session: LivePublic }
  | { kind: 'waiting'; session: LivePublic; id: string }
  | { kind: 'follow'; session: LivePublic; id: string; question: string }
  | { kind: 'done'; session: LivePublic }
  | { kind: 'nothing'; session: LivePublic }
  | { kind: 'ended'; message: string };

const messageOf = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Try again.');
const isEnded = (e: unknown) => e instanceof ApiError && e.status === 404;

export function Join({ code: initialCode, onCode }: { code: string | null; onCode: (code: string | null) => void }) {
  const [stage, setStage] = useState<Stage>(initialCode ? { kind: 'loading' } : { kind: 'code' });
  const [typedCode, setTypedCode] = useState('');
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const paste = useNoPaste();
  const submission = useRef<{ code: string; key: string } | null>(null);

  // Open the session named in the link.
  useEffect(() => {
    if (!initialCode) return;
    let live = true;
    getLive(initialCode).then(
      (session) => {
        if (!live) return;
        const id = savedId(session.code);
        setStage(id ? { kind: 'waiting', session, id } : { kind: 'answer', session });
      },
      (e) => live && setStage(isEnded(e) ? { kind: 'ended', message: messageOf(e) } : { kind: 'code' }),
    );
    return () => {
      live = false;
    };
  }, [initialCode]);

  // While waiting, ask every 2 s whether a follow-up has arrived.
  const waitingId = stage.kind === 'waiting' ? stage.id : null;
  const waitingCode = stage.kind === 'waiting' ? stage.session.code : null;
  useEffect(() => {
    if (!waitingId || !waitingCode) return;
    let live = true;
    const tick = () =>
      getLiveStudent(waitingCode, waitingId).then(
        (s) => {
          if (!live) return;
          setOffline(false);
          if (s.follow_up_question && !s.follow_up_answered) setStage({ kind: 'follow', session: s, id: waitingId, question: s.follow_up_question });
          else if (s.follow_up_answered) setStage({ kind: 'done', session: s });
          else if (s.phase === 'follow_up') setStage({ kind: 'nothing', session: s });
        },
        (e) => {
          if (!live) return;
          if (isEnded(e)) {
            saveId(waitingCode, null);
            setStage({ kind: 'ended', message: messageOf(e) });
          } else setOffline(true);
        },
      );
    const stop = poll(tick, POLL_MS);
    return () => {
      live = false;
      stop();
    };
  }, [waitingId, waitingCode]);

  async function join(code: string) {
    setError(null);
    setSending(true);
    try {
      const session = await getLive(code);
      onCode(session.code);
      const id = savedId(session.code);
      setStage(id ? { kind: 'waiting', session, id } : { kind: 'answer', session });
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setSending(false);
    }
  }

  async function send() {
    if (stage.kind !== 'answer' && stage.kind !== 'follow') return;
    const answer = text.trim();
    if (!answer) return;
    setError(null);
    setSending(true);
    try {
      if (stage.kind === 'answer') {
        const code = stage.session.code;
        if (submission.current?.code !== code) submission.current = { code, key: loadSubmissionKey(code) };
        const { student_id } = await sendLiveAnswer(code, answer, submission.current.key);
        saveId(stage.session.code, student_id);
        setStage({ kind: 'waiting', session: stage.session, id: student_id });
      } else {
        await sendLiveFollowUp(stage.session.code, stage.id, answer);
        setStage({ kind: 'done', session: stage.session });
      }
      setText('');
      paste.clear();
    } catch (e) {
      if (isEnded(e)) setStage({ kind: 'ended', message: messageOf(e) });
      else setError(messageOf(e));
    } finally {
      setSending(false);
    }
  }

  const restart = () => {
    setError(null);
    setTypedCode('');
    onCode(null);
    setStage({ kind: 'code' });
  };

  if (stage.kind === 'loading') {
    return <section className="panel join" aria-live="polite" aria-busy="true"><p className="hint">Opening your class…</p><Skeleton /></section>;
  }

  if (stage.kind === 'code') {
    return (
      <form className="panel join" onSubmit={(e) => { e.preventDefault(); if (typedCode.trim()) join(typedCode); }}>
        <label className="field-label" htmlFor="code">Class code</label>
        <input
          id="code"
          name="code"
          className="join__code measured"
          value={typedCode}
          maxLength={6}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          placeholder="ABC234"
          onChange={(e) => setTypedCode(e.target.value.toUpperCase())}
        />
        <p className="hint">Your teacher shows the code on the board.</p>
        {error && <p className="hint is-bad" role="alert">{error}</p>}
        <button type="submit" className="btn btn--primary join__go" disabled={!typedCode.trim() || sending}>
          {sending ? 'Joining…' : 'Join'}
        </button>
      </form>
    );
  }

  if (stage.kind === 'ended') {
    return (
      <section className="panel join" role="alert">
        <h2>Session ended</h2>
        <p>{stage.message}</p>
        <button type="button" className="btn join__go" onClick={restart}>Enter a new code</button>
      </section>
    );
  }

  const { session } = stage;
  const asking = stage.kind === 'answer' || stage.kind === 'follow';

  return (
    <div className="join">
      <section className="panel ask">
        <p className="ask__topic">{session.question.topic}</p>
        <p className="ask__prompt">{session.question.prompt}</p>
      </section>

      {asking && (
        <form className={stage.kind === 'follow' ? 'panel follow' : 'panel'} onSubmit={(e) => { e.preventDefault(); send(); }}>
          {stage.kind === 'follow' && (
            <>
              <p className="follow__label">One more question</p>
              <p className="follow__q">{stage.question}</p>
            </>
          )}
          <label className="field-label" htmlFor="live-answer">
            {stage.kind === 'follow' ? 'Your answer to the follow-up' : 'Your answer, and why'}
          </label>
          <textarea
            id="live-answer"
            name="answer"
            rows={5}
            maxLength={MAX_CHARS}
            value={text}
            aria-describedby={paste.blocked ? 'live-paste' : undefined}
            {...paste.handlers}
            onChange={(e) => {
              paste.clear();
              setText(e.target.value);
            }}
          />
          {paste.blocked && <p id="live-paste" className="hint is-bad" role="status">{PASTE_OFF}</p>}
          {error && <p className="hint is-bad" role="alert">{error}</p>}
          <div className="ask__row">
            <span className="hint measured">{text.length} / {MAX_CHARS}</span>
            <button type="submit" className="btn btn--primary" disabled={!text.trim() || sending}>
              {sending ? 'Sending…' : 'Send answer'}
            </button>
          </div>
        </form>
      )}

      {stage.kind === 'waiting' && (
        <section className="panel" aria-live="polite">
          <h2>Received</h2>
          <p>Your teacher will go through the answers. Keep this page open: a follow-up question may appear here.</p>
          {offline && <p className="hint">Can't reach the class right now. Still trying…</p>}
        </section>
      )}
      {stage.kind === 'done' && (
        <section className="panel" aria-live="polite">
          <h2>Received</h2>
          <p>That's everything for this round. Thanks.</p>
        </section>
      )}
      {stage.kind === 'nothing' && (
        <section className="panel" aria-live="polite">
          <h2>Nothing more for you</h2>
          <p>There's no follow-up for you this round. Thanks for answering.</p>
        </section>
      )}
    </div>
  );
}

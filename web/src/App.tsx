import { useEffect, useState } from 'react';
import type { Content, Source } from './api';
import { ApiError, getContent } from './api';
import { Skeleton } from './components';
import { Demo } from './Demo';
import { Join } from './Join';
import { Student } from './Student';
import { Teacher } from './Teacher';

type Route =
  | { page: 'demo' }
  | { page: 'student'; q: string | null }
  | { page: 'teacher'; source: Source }
  | { page: 'join'; code: string | null };

function parseHash(hash: string): Route {
  const [path, query = ''] = hash.replace(/^#\/?/, '').split('?');
  const params = new URLSearchParams(query);
  if (path === 'demo') return { page: 'demo' };
  if (path === 'join') return { page: 'join', code: params.get('code')?.trim().toUpperCase() || null };
  if (path === 'teacher') return { page: 'teacher', source: params.get('source') === 'sample' ? 'sample' : params.get('source') === 'room' ? 'room' : 'live' };
  return { page: 'student', q: params.get('q') };
}

const hrefOf = (r: Route) =>
  r.page === 'teacher'
    ? `#/teacher?source=${r.source}`
    : r.page === 'join'
      ? `#/join${r.code ? `?code=${r.code}` : ''}`
      : r.page === 'demo' ? '#/demo' : `#/student${r.q ? `?q=${r.q}` : ''}`;

function useRoute(): [Route, (r: Route) => void] {
  const [route, setRoute] = useState(() => parseHash(window.location.hash));
  useEffect(() => {
    const onHash = () => setRoute(parseHash(window.location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  return [route, (r) => (window.location.hash = hrefOf(r))];
}

export default function App() {
  const [route, go] = useRoute();
  const [content, setContent] = useState<Content | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const needsContent = route.page === 'student' || route.page === 'teacher';

  useEffect(() => {
    if (!needsContent || content) return;
    let live = true;
    getContent()
      .then((c) => live && setContent(c))
      .catch((e) => live && setError(e instanceof ApiError ? e.message : 'The questions could not be loaded.'));
    return () => {
      live = false;
    };
  }, [attempt, content, needsContent]);

  return (
    <>
      <a className="skip" href="#main" onClick={(event) => {
        event.preventDefault();
        document.getElementById('main')?.focus();
      }}>Skip to content</a>
      <header className="topbar">
        <div className="container topbar__inner">
          <a className="wordmark" href="#/student" aria-label="Misconception Radar, home">Misconception Radar</a>
          {route.page !== 'join' && <nav aria-label="Pages" className="tabs">
            <a href="#/student" aria-current={route.page === 'student' ? 'page' : undefined}>Student</a>
            <a href="#/teacher?source=live" aria-current={route.page === 'teacher' ? 'page' : undefined}>Teacher</a>
            <a href="#/demo" aria-current={route.page === 'demo' ? 'page' : undefined}>Demo</a>
          </nav>}
          <button type="button" className="linkbtn" aria-label="How it works" onClick={() => (document.getElementById('about') as HTMLDialogElement).showModal()}>
            <span className="linkbtn__long">How it works</span>
            <span className="linkbtn__short" aria-hidden="true">About</span>
          </button>
        </div>
      </header>

      <main id="main" className="container page" tabIndex={-1}>
        {route.page !== 'demo' && <header className="page__head">
          <h1>{route.page === 'join' ? 'Join your class' : route.page === 'student' ? 'The right answer is half of it' : 'See what your class believes'}</h1>
          <p className="lead">
            {route.page === 'join'
              ? 'Answer on this phone, in your own words. Your teacher sees the class results, not your name.'
              : route.page === 'student'
                ? 'Answer a physics question and say why. We check the reason, not only the result.'
                : route.source === 'room'
                  ? 'Students scan the code and answer on their phones. Watch the misconceptions appear, then send a follow-up.'
                  : 'Paste one question’s answers. See which misconceptions are common and what to teach next.'}
          </p>
        </header>}

        {route.page === 'demo' ? (
          <Demo />
        ) : route.page === 'join' ? (
          // key: a new code in the link starts a fresh join
          <Join key={route.code ?? ''} code={route.code} onCode={(code) => window.history.replaceState(null, '', hrefOf({ page: 'join', code }))} />
        ) : error ? (
          <section className="panel panel--error" role="alert">
            <h2>The questions did not load</h2>
            <p>{error}</p>
            <button type="button" className="btn" onClick={() => {
                setError(null);
                setAttempt((n) => n + 1);
              }}>Try again</button>
          </section>
        ) : !content ? (
          <section className="panel" aria-label="Loading questions">
            <Skeleton lines={5} />
          </section>
        ) : route.page === 'student' ? (
          <Student
            key={route.q ?? content.questions[0].id}
            content={content}
            questionId={route.q ?? content.questions[0].id}
            onQuestion={(q) => go({ page: 'student', q })}
          />
        ) : (
          <Teacher content={content} source={route.source} onSource={(source) => go({ page: 'teacher', source })} />
        )}
      </main>

      <dialog id="about" className="about" aria-labelledby="about-title">
        <h2 id="about-title">How it works</h2>
        <p>Each answer goes to a language model with the question, its correct answer and a fixed list of eight physics misconceptions. The model must reply in a strict format; the server rejects anything else.</p>
        <p>The marked words in an answer are only shown when they appear exactly in what the student wrote.</p>
        <p>An answer with no reason is marked Needs reasoning. It is never counted as sound or as a misconception.</p>
        <p>The model can be wrong. Treat a diagnosis as a prompt for a conversation, not a grade.</p>
        <form method="dialog">
          <button type="submit" className="btn">Close</button>
        </form>
      </dialog>
    </>
  );
}

import { useState } from 'react';
import { Marked, VerdictChip } from './components';
import { SAMPLE_ANSWERS, SAMPLE_QUESTION_ID, SAMPLE_RESULTS } from './sample';

const examples = [
  { name: 'Student A', answer: SAMPLE_ANSWERS[0], diagnosis: SAMPLE_RESULTS[0] },
  { name: 'Student B', answer: SAMPLE_ANSWERS[1], diagnosis: SAMPLE_RESULTS[1] },
];

export function Demo() {
  const [step, setStep] = useState(0);

  return (
    <div className="demo">
      <header className="demo__header">
        <p className="demo__source">Simulated walkthrough</p>
        <h1>Same answer. Different thinking.</h1>
        <p className="lead">See how a teacher spots a misconception and checks it with one follow-up.</p>
      </header>

      <section className="demo__exercise" aria-label="Physics question and example answers">
        <div className="demo__question">
          <h2>The engine switches off. What happens to the probe’s speed?</h2>
          <p>A space probe is moving at 3 km/s, far from any star or planet.</p>
        </div>
        <div className="demo__answers">
          {examples.map(({ name, answer, diagnosis }) => (
            <figure className="demo__answer" key={name}>
              <figcaption>{name}</figcaption>
              <blockquote><Marked text={answer} evidence={step > 0 ? diagnosis.evidence : null} /></blockquote>
              <div className="demo__verdict">{step > 0 && <VerdictChip diagnosis={diagnosis} />}</div>
            </figure>
          ))}
        </div>
      </section>

      <div className="demo__reveal" aria-live="polite">
        {step > 0 && (
          <section className="demo__lesson" aria-label="Teaching response">
            <h2>Teach this next</h2>
            <p>Student B has the right speed but assumes there is no gravity anywhere in space. Contrast the distant probe with the Moon, where Earth’s gravity bends the Moon’s path.</p>
          </section>
        )}
        {step > 1 && (
          <section className="demo__lesson" aria-label="Follow-up result">
            <h2>Check the idea in a new situation</h2>
            <p>What keeps the Moon moving in a curve around Earth?</p>
            <blockquote>Earth’s gravity pulls the Moon inward, changing its direction as it moves.</blockquote>
            <span className="chip chip--ok">Fixed on this check</span>
          </section>
        )}
      </div>

      <div className="demo__actions">
        {step < 2 ? (
          <button type="button" className="btn btn--primary" onClick={() => setStep(step + 1)}>
            {step === 0 ? 'Reveal the reasoning' : 'See the follow-up'}
          </button>
        ) : (
          <a className="btn btn--primary" href={`#/student?q=${SAMPLE_QUESTION_ID}`}>Try your own answer</a>
        )}
        {step > 0 && <button type="button" className="btn" onClick={() => setStep(0)}>Restart demo</button>}
        <a className="demo__class" href="#/teacher?source=room">Open live class</a>
      </div>
      <p className="hint">The example answers and verdicts are scripted.</p>
    </div>
  );
}

import type { Diagnosis, Verdict } from './api';
import { VERDICT_LABEL, verdictOf } from './api';

/** The student's own words, with the verified evidence phrase marked. */
export function Marked({ text, evidence }: { text: string; evidence: string | null }) {
  const at = evidence ? text.toLowerCase().indexOf(evidence.trim().toLowerCase()) : -1;
  if (!evidence || at < 0) return <>{text}</>;
  const end = at + evidence.trim().length;
  return (
    <>
      {text.slice(0, at)}
      <mark>{text.slice(at, end)}</mark>
      {text.slice(end)}
    </>
  );
}

const CHIP_TONE: Record<Verdict, string> = {
  sound: 'chip--ok',
  'right-wrong-reason': 'chip--person',
  misconception: 'chip--bad',
  'needs-reasoning': 'chip--quiet',
  'no-answer': 'chip--quiet',
  incorrect: 'chip--bad',
};

export function VerdictChip({ diagnosis }: { diagnosis: Diagnosis }) {
  const v = verdictOf(diagnosis);
  return <span className={`chip ${CHIP_TONE[v]}`}>{VERDICT_LABEL[v]}</span>;
}

export type BarDatum = { id: string; label: string; count: number };

/** Ranked horizontal bars: one series, counts out of `total`. */
export function Bars({ data, total, label = 'Misconceptions, most common first', scaleTo }: {
  data: BarDatum[];
  total: number;
  label?: string;
  /** Fixed scale, so bars can be compared as counts move between them. */
  scaleTo?: number;
}) {
  const max = Math.max(1, scaleTo ?? Math.max(...data.map((d) => d.count)));
  return (
    <ol className="bars" aria-label={label}>
      {data.map((d) => (
        <li key={d.id} className="bars__row">
          <span className="bars__label">{d.label}</span>
          <span className="bars__track" aria-hidden="true">
            <span className="bars__fill" style={{ transform: `scaleX(${d.count / max})` }} />
          </span>
          <span className="bars__value measured">
            {d.count}
            <span className="visually-hidden"> of {total} answers</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

export function Skeleton({ lines = 3 }: { lines?: number }) {
  return (
    <div className="skeleton" aria-hidden="true">
      {Array.from({ length: lines }, (_, i) => (
        <span key={i} className="skeleton__line" />
      ))}
    </div>
  );
}

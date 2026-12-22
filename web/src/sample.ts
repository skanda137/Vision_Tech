import type { Diagnosis } from './api';

/**
 * A simulated class, written by the team to show the Teacher view without a live model.
 * Every screen and export that shows it says "Simulated sample".
 */
export const SAMPLE_QUESTION_ID = 'probe-engine-off';

type Row = [answer: string, d: Omit<Diagnosis, 'question_id' | 'evidence_verified' | 'feedback' | 'follow_up'>];

const sound = (answer_correct = true) =>
  ({ answer_correct, reasoning: 'sound', misconception_id: null, evidence: null }) as const;
const mis = (answer_correct: boolean, misconception_id: string, evidence: string) =>
  ({ answer_correct, reasoning: 'misconception', misconception_id, evidence }) as const;
const unclear = { answer_correct: null, reasoning: 'unclear', misconception_id: null, evidence: null } as const;

const ROWS: Row[] = [
  ['It stays at 3 km/s. No force acts on it, so nothing changes its velocity.', sound()],
  ['It keeps going at 3 km/s because there is no gravity in space to slow it down.', mis(true, 'no-gravity-in-space', 'no gravity in space')],
  ['It slows down and eventually stops because the engine is not pushing it anymore.', mis(false, 'motion-needs-force', 'the engine is not pushing it anymore')],
  ['Same speed. Newton’s first law: no net force, no acceleration.', sound()],
  ['It slows down gradually since the force from the engine runs out.', mis(false, 'motion-needs-force', 'the force from the engine runs out')],
  ['Stays the same.', unclear],
  ['It keeps its speed because space has no air and no gravity.', mis(true, 'no-gravity-in-space', 'no gravity')],
  ['It will slow down because it needs a force to keep moving.', mis(false, 'motion-needs-force', 'it needs a force to keep moving')],
  ['Constant speed, nothing is there to exert a force on it.', sound()],
  ['It goes slower because the speed was caused by the engine force.', mis(false, 'force-equals-velocity', 'the speed was caused by the engine force')],
  ['I think it stops.', unclear],
  ['It keeps moving at 3 km/s. An object in motion stays in motion unless a net force acts.', sound()],
  ['The speed stays the same because there is no gravity to pull it back.', mis(true, 'no-gravity-in-space', 'there is no gravity to pull it back')],
  ['It slows because the push from the engine is gone.', mis(false, 'motion-needs-force', 'the push from the engine is gone')],
  ['Stays at 3 km/s since the net force is zero far from any planet.', sound()],
  ['It decreases. Without thrust it loses its energy over time.', mis(false, 'motion-needs-force', 'Without thrust it loses its energy')],
  ['3 km/s.', unclear],
  ['It continues at the same velocity because no forces act on it.', sound()],
  ['It slows to a stop because things stop when you stop pushing them.', mis(false, 'motion-needs-force', 'things stop when you stop pushing them')],
  ['Same speed because there is no gravity out there.', mis(true, 'no-gravity-in-space', 'there is no gravity out there')],
  ['It keeps going forever at 3 km/s, no friction or other forces.', sound()],
  ['Speed drops slowly as the engine force fades.', mis(false, 'motion-needs-force', 'the engine force fades')],
  ['It stays constant, because velocity only changes when there is a net force.', sound()],
  ['It slows down because a constant force is needed for constant speed.', mis(false, 'force-equals-velocity', 'a constant force is needed for constant speed')],
];

export const SAMPLE_ANSWERS: string[] = ROWS.map(([answer]) => answer);

export const SAMPLE_RESULTS: Diagnosis[] = ROWS.map(([, d]) => ({
  ...d,
  question_id: SAMPLE_QUESTION_ID,
  evidence_verified: d.evidence !== null,
  feedback: '',
  follow_up: null,
}));

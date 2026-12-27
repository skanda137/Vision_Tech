export type Question = { id: string; topic: string; prompt: string };

export type Misconception = {
  id: string;
  name: string;
  description: string;
  teaching_action: string;
};

export type Content = { questions: Question[]; misconceptions: Misconception[] };

export type Diagnosis = {
  question_id: string;
  answer_correct: boolean | null;
  reasoning: 'sound' | 'misconception' | 'unclear';
  misconception_id: string | null;
  evidence: string | null;
  evidence_verified: boolean;
  feedback: string;
  follow_up: string | null;
};

export type DiagnoseInput = {
  question_id: string;
  answer: string;
  follow_up_question?: string;
  follow_up_answer?: string;
};

export class ApiError extends Error {
  status: number | null;
  constructor(message: string, status: number | null = null) {
    super(message);
    this.status = status;
  }
}

function detailOf(body: unknown): string | null {
  if (!body || typeof body !== 'object' || !('detail' in body)) return null;
  const detail = (body as { detail: unknown }).detail;
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail) && detail[0] && typeof detail[0].msg === 'string') return detail[0].msg;
  return null;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  let text: string;
  try {
    response = await fetch(path, init);
    text = await response.text();
  } catch {
    throw new ApiError('The server could not be reached. Check your connection and try again.');
  }
  if (response.status === 204) return undefined as T;
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (!response.ok) {
    throw new ApiError(detailOf(body) ?? `The server is unavailable (${response.status}). Try again.`, response.status);
  }
  if (body === null) throw new ApiError('The server sent an empty or unreadable reply.');
  return body as T;
}

export const getContent = () => request<Content>('/api/content');

export function poll(tick: () => Promise<void>, interval: number) {
  let stopped = false;
  let timer = 0;
  async function next() {
    try {
      await tick();
    } finally {
      if (!stopped) timer = window.setTimeout(next, interval);
    }
  }
  void next();
  return () => {
    stopped = true;
    window.clearTimeout(timer);
  };
}

export type AnswerKey = { answer: string; sound_reasoning: string };

/** Teacher page only: the Student page never calls this. */
export const getAnswerKeys = () => request<Record<string, AnswerKey>>('/api/answer-keys');

export const diagnose = (input: DiagnoseInput, signal?: AbortSignal) =>
  request<Diagnosis>('/api/diagnose', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
    signal,
  });

// --- Live class: the phone's side ---------------------------------------------------------

export type LivePublic = { code: string; phase: 'answering' | 'follow_up'; question: Question };
export type LiveStudent = LivePublic & { follow_up_question: string | null; follow_up_answered: boolean };

const postJson = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

const codePath = (code: string) => `/api/live/${encodeURIComponent(code.trim().toUpperCase())}`;

export const getLive = (code: string) => request<LivePublic>(codePath(code));
export const sendLiveAnswer = (code: string, answer: string, submissionKey: string) =>
  request<{ student_id: string; label: string }>(`${codePath(code)}/answers`, postJson({ answer, submission_key: submissionKey }));
export const getLiveStudent = (code: string, id: string) =>
  request<LiveStudent>(`${codePath(code)}/students/${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(9000) });
export const sendLiveFollowUp = (code: string, id: string, answer: string) =>
  request<{ ok: true }>(`${codePath(code)}/students/${encodeURIComponent(id)}/follow-up`, postJson({ answer }));

// --- Live class: the teacher's side -------------------------------------------------------

export type LiveRow = {
  label: string;
  answer: string;
  status: 'queued' | 'done' | 'failed';
  diagnosis: Diagnosis | null;
  error: string | null;
  follow_up_question: string | null;
  follow_up_answer: string | null;
  check_status: 'queued' | 'done' | 'failed' | null;
  check: FollowUpCheck | null;
  check_error: string | null;
};
export type LiveTeacherView = LivePublic & { join_url: string; max_students: number; queued: number; students: LiveRow[] };

const teacherInit = (token: string, init: RequestInit = {}): RequestInit => ({
  ...init,
  headers: { ...(init.headers as Record<string, string>), 'X-Teacher-Token': token },
});

export const startLive = (questionId: string) =>
  request<{ code: string; teacher_token: string; max_students: number; join_url: string }>('/api/live', postJson({ question_id: questionId }));
export const getLiveTeacher = (code: string, token: string) =>
  request<LiveTeacherView>(`${codePath(code)}/teacher`, teacherInit(token, { signal: AbortSignal.timeout(9000) }));
export const sendLiveFollowUps = (code: string, token: string) =>
  request<{ sent: number }>(`${codePath(code)}/follow-up`, teacherInit(token, { method: 'POST' }));
export const endLive = (code: string, token: string) =>
  request<void>(codePath(code), teacherInit(token, { method: 'DELETE', signal: AbortSignal.timeout(9000) }));
export const liveQrPath = (code: string) => `${codePath(code)}/qr.svg`;

export type FollowUpVerdict = 'fixed' | 'still_there' | 'needs_reasoning';

export type FollowUpCheck = {
  question_id: string;
  misconception_id: string;
  verdict: FollowUpVerdict;
  evidence: string | null;
  evidence_verified: boolean;
  feedback: string;
};

export type FollowUpInput = {
  question_id: string;
  answer: string;
  misconception_id: string;
  follow_up_question: string;
  follow_up_answer: string;
};

export const checkFollowUp = (input: FollowUpInput) =>
  request<FollowUpCheck>('/api/follow-up-check', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });

export const FOLLOW_UP_LABEL: Record<FollowUpVerdict, string> = {
  fixed: 'Fixed on this check',
  still_there: 'Still there',
  needs_reasoning: 'Needs reasoning',
};

/** One label per result, used everywhere a result is shown or exported. */
export type Verdict = 'sound' | 'no-answer' | 'right-wrong-reason' | 'misconception' | 'needs-reasoning' | 'incorrect';

export function verdictOf(d: Diagnosis): Verdict {
  if (d.reasoning === 'unclear') return 'needs-reasoning';
  if (d.reasoning === 'misconception') return d.answer_correct ? 'right-wrong-reason' : 'misconception';
  if (d.answer_correct === null) return 'no-answer'; // a sound reason with no answer is not "Sound reasoning"
  return d.answer_correct ? 'sound' : 'incorrect';
}

export const VERDICT_LABEL: Record<Verdict, string> = {
  sound: 'Sound reasoning',
  'no-answer': 'No clear answer',
  'right-wrong-reason': 'Right answer, wrong reason',
  misconception: 'Misconception',
  'needs-reasoning': 'Needs reasoning',
  incorrect: 'Wrong answer, no named misconception',
};

export function misconceptionName(list: Misconception[], id: string | null): string {
  if (!id) return '';
  return list.find((m) => m.id === id)?.name ?? id;
}

export type Source = 'sample' | 'live' | 'room';

export const SOURCE_LABEL: Record<Source, string> = {
  sample: 'Simulated sample',
  live: 'Your class, analyzed live',
  room: 'Live class, answered on phones',
};

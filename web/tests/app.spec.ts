import { expect, test, type Page, type Route } from '@playwright/test';

const CONTENT = {
  questions: [
    { id: 'probe-engine-off', topic: 'Inertia', prompt: 'A space probe moving at 3 km/s switches its engine off. What happens to its speed?' },
    { id: 'ball-at-top', topic: 'Forces in free fall', prompt: 'What is the net force on a ball at the top of its path?' },
  ],
  misconceptions: [
    { id: 'motion-needs-force', name: 'Motion needs a force', description: 'd', teaching_action: 'Slide a puck on an air table.' },
    { id: 'no-gravity-in-space', name: 'No gravity in space', description: 'd', teaching_action: 'Ask what keeps the Moon in orbit.' },
  ],
};

const KEYS = {
  'probe-engine-off': { answer: 'Its speed stays at 3 km/s.', sound_reasoning: 'With no net force there is no acceleration.' },
  'ball-at-top': { answer: 'Its weight, acting downwards.', sound_reasoning: 'Gravity acts the whole time.' },
};

const misconception = (answer: string, id: string, evidence: string, answer_correct = false) => ({
  question_id: 'probe-engine-off', answer_correct, reasoning: 'misconception', misconception_id: id,
  evidence, evidence_verified: true, feedback: 'Rethink why.', follow_up: 'What keeps the Moon in orbit?',
});
const sound = { question_id: 'probe-engine-off', answer_correct: true, reasoning: 'sound', misconception_id: null, evidence: null, evidence_verified: false, feedback: 'Well reasoned.', follow_up: null };
const unclear = { question_id: 'probe-engine-off', answer_correct: null, reasoning: 'unclear', misconception_id: null, evidence: null, evidence_verified: false, feedback: 'Say why.', follow_up: 'Why?' };

type Reply = { status?: number; body: unknown; raw?: string };

async function mockApi(page: Page, reply: (answer: string, n: number) => Reply | Promise<Reply>) {
  const seen: string[] = [];
  await page.route('**/api/content', (r) => r.fulfill({ json: CONTENT }));
  await page.route('**/api/answer-keys', (r) => r.fulfill({ json: KEYS }));
  await page.route('**/api/diagnose', async (r: Route) => {
    const { answer } = r.request().postDataJSON();
    seen.push(answer);
    const out = await reply(answer, seen.length);
    if (out.raw !== undefined) return r.fulfill({ status: out.status ?? 200, body: out.raw, contentType: 'text/html' });
    return r.fulfill({ status: out.status ?? 200, json: out.body });
  });
  return seen;
}

async function analyze(page: Page, answers: string[]) {
  await page.goto('/#/teacher?source=live');
  await page.getByLabel('Student answers, one per line').fill(answers.join('\n'));
  await page.getByRole('button', { name: 'Analyze class' }).click();
}

test('student sees right answer, wrong reason with their words marked, then a follow-up', async ({ page }) => {
  const answer = 'It stays at 3 km/s because there is no gravity in space.';
  await mockApi(page, () => ({ body: misconception(answer, 'no-gravity-in-space', 'no gravity in space', true) }));
  await page.goto('/#/student');
  await page.getByLabel('Your answer, and why').fill(answer);
  await page.getByRole('button', { name: 'Check my reasoning' }).click();
  await expect(page.getByRole('heading', { name: 'Right answer, wrong reason' })).toBeVisible();
  await expect(page.locator('mark')).toHaveText('no gravity in space');
  await expect(page.getByText('What keeps the Moon in orbit?')).toBeVisible();
});

test('all rows succeed, in order, with live source labels', async ({ page }) => {
  const seen = await mockApi(page, (a) =>
    a.includes('pushing') ? { body: misconception(a, 'motion-needs-force', 'nothing is pushing') } : { body: sound },
  );
  await analyze(page, ['It stays the same, no net force.', 'It stops because nothing is pushing it.', 'Same speed, no force acts.']);
  await expect(page.getByText('3 of 3 analyzed')).toBeVisible();
  expect(seen).toEqual(['It stays the same, no net force.', 'It stops because nothing is pushing it.', 'Same speed, no force acts.']);
  await expect(page.getByText('Your class, analyzed live').first()).toBeVisible();
  await expect(page.getByRole('rowheader', { name: 'R02' })).toBeVisible();
  await expect(page.locator('.action__name')).toHaveText('Motion needs a force');
  await expect(page.getByText('Simulated sample', { exact: true })).toHaveCount(1); // only the source switch
});

test('row 3 fails: stop, keep finished rows, show the server message', async ({ page }) => {
  const seen = await mockApi(page, (_a, n) =>
    n === 3 ? { status: 503, body: { detail: 'The model took too long to answer.' } } : { body: sound },
  );
  await analyze(page, ['a, no force', 'b, no force', 'c, no force', 'd, no force']);
  await expect(page.getByRole('heading', { name: 'Incomplete: row R03 failed' })).toBeVisible();
  await expect(page.getByText('The model took too long to answer.')).toBeVisible();
  await expect(page.getByText('2 of 4 analyzed')).toBeVisible();
  expect(seen).toHaveLength(3); // no retry, no row 4
  await expect(page.getByRole('row', { name: /R04/ })).toContainText('Not analyzed');
  await page.getByRole('button', { name: 'Retry remaining answers' }).click();
  await expect(page.getByText('4 of 4 analyzed')).toBeVisible();
  expect(seen).toEqual(['a, no force', 'b, no force', 'c, no force', 'c, no force', 'd, no force']);
});

test('a non-JSON 502 shows a plain message, not a parser error', async ({ page }) => {
  await mockApi(page, () => ({ status: 502, body: null, raw: '<html>Bad Gateway</html>' }));
  await analyze(page, ['one answer']);
  await expect(page.getByText('The server is unavailable (502). Try again.')).toBeVisible();
  await expect(page.getByText(/JSON|Unexpected token/)).toHaveCount(0);
});

test('a clarification row is Needs reasoning, counted neither sound nor misconception', async ({ page }) => {
  await mockApi(page, (a) => (a === 'Zero.' ? { body: unclear } : { body: sound }));
  await analyze(page, ['Zero.', 'Constant, no net force.']);
  await expect(page.getByText('2 of 2 analyzed')).toBeVisible();
  const stat = (name: string) => page.locator('.stats > div', { has: page.getByText(name, { exact: true }) }).locator('dd');
  await expect(stat('Needs reasoning')).toHaveText('1');
  await expect(stat('Sound reasoning')).toHaveText('1');
  await expect(stat('Misconception')).toHaveText('0');
  await expect(page.getByRole('row', { name: /R01/ })).toContainText('Needs reasoning');
});

test('editing the text mid-run discards results, including late replies', async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  await mockApi(page, async (_a, n) => {
    if (n === 2) await gate;
    return { body: sound };
  });
  await analyze(page, ['first, no force', 'second, no force', 'third, no force']);
  await expect(page.getByText('1 of 3 analyzed')).toBeVisible();
  await page.getByLabel('Student answers, one per line').fill('changed, no force');
  release();
  await expect(page.getByRole('heading', { name: 'Results appear here, row by row' })).toBeVisible();
  await page.waitForTimeout(300);
  await expect(page.getByText(/analyzed$/)).toHaveCount(0);
  await expect(page.getByRole('table')).toHaveCount(0);
});

test('simulated sample is labelled everywhere it shows', async ({ page }) => {
  await mockApi(page, () => ({ body: sound }));
  await page.goto('/#/teacher?source=sample');
  await expect(page.locator('.results__tools .chip')).toHaveText('Simulated sample');
  await expect(page.locator('.footnote')).toContainText('Source: Simulated sample.');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('misconception-radar-simulated-sample.csv');
  const text = await (await file.createReadStream()).toArray();
  const csv = Buffer.concat(text).toString('utf8');
  expect(csv.split('\r\n')[1].startsWith('Simulated sample,')).toBe(true);
});

test('more than 10 answers cannot be sent', async ({ page }) => {
  await mockApi(page, () => ({ body: sound }));
  await page.goto('/#/teacher?source=live');
  await page.getByLabel('Student answers, one per line').fill(Array.from({ length: 11 }, (_, i) => `answer ${i}`).join('\n'));
  await expect(page.getByText('11 of 10 answers, remove some to continue')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Analyze class' })).toBeDisabled();
});

test('teacher sees the answer key for the selected question; the student page never asks for it', async ({ page }) => {
  const keyRequests: string[] = [];
  page.on('request', (r) => { if (r.url().includes('/api/answer-keys')) keyRequests.push(page.url()); });
  await mockApi(page, () => ({ body: sound }));

  await page.goto('/#/student');
  await expect(page.getByLabel('Your answer, and why')).toBeVisible();
  expect(keyRequests).toEqual([]);
  await expect(page.getByText('Its speed stays at 3 km/s.')).toHaveCount(0);

  await page.goto('/#/teacher?source=live');
  const key = page.getByRole('region', { name: 'Answer key' });
  await expect(key.getByText('Its speed stays at 3 km/s.')).toBeVisible();
  await page.getByLabel('Question').selectOption('ball-at-top');
  await expect(key.getByText('Its weight, acting downwards.')).toBeVisible();
  await expect(key.getByText('Gravity acts the whole time.')).toBeVisible();
});

const PASTE_OFF = 'Pasting is off. Type your answer in your own words.';

async function pasteInto(page: Page, label: string, text: string) {
  await page.getByLabel(label).evaluate((el, t) => {
    const data = new DataTransfer();
    data.setData('text/plain', t);
    const event = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true });
    if (el.dispatchEvent(event)) (el as HTMLTextAreaElement).value += t; // what the browser would do if not blocked
  }, text);
}

async function dropInto(page: Page, label: string, text: string) {
  await page.getByLabel(label).evaluate((el, t) => {
    const data = new DataTransfer();
    data.setData('text/plain', t);
    const event = new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true });
    if (el.dispatchEvent(event)) (el as HTMLTextAreaElement).value += t;
  }, text);
}

test('students cannot paste or drop into either answer box; typing clears the notice', async ({ page }) => {
  await mockApi(page, (a) => ({ body: misconception(a, 'no-gravity-in-space', 'no gravity in space') }));
  await page.goto('/#/student');
  const box = page.getByLabel('Your answer, and why');

  await pasteInto(page, 'Your answer, and why', 'Copied from somewhere.');
  await expect(box).toHaveValue('');
  await expect(page.getByText(PASTE_OFF)).toBeVisible();
  await box.pressSequentially('It stops');
  await expect(page.getByText(PASTE_OFF)).toHaveCount(0);

  await box.fill('');
  await dropInto(page, 'Your answer, and why', 'Dragged in.');
  await expect(box).toHaveValue('');
  await expect(page.getByText(PASTE_OFF)).toBeVisible();

  await box.fill('It slows down because there is no gravity in space.');
  await page.getByRole('button', { name: 'Check my reasoning' }).click();
  const follow = page.getByLabel('Your answer to the follow-up');
  await expect(follow).toBeVisible();
  await pasteInto(page, 'Your answer to the follow-up', 'Copied answer.');
  await expect(follow).toHaveValue('');
  await dropInto(page, 'Your answer to the follow-up', 'Dragged answer.');
  await expect(follow).toHaveValue('');
  await expect(page.getByText(PASTE_OFF)).toBeVisible();
});

test('teachers can still paste class answers', async ({ page }) => {
  await mockApi(page, () => ({ body: sound }));
  await page.goto('/#/teacher?source=live');
  // Wait for the answer key: its re-render would reset text written straight into the box.
  await expect(page.getByRole('region', { name: 'Answer key' }).getByText('Reference answer')).toBeVisible();
  await pasteInto(page, 'Student answers, one per line', 'It keeps going.\nIt stops.');
  await expect(page.getByLabel('Student answers, one per line')).toHaveValue('It keeps going.\nIt stops.');
  await expect(page.getByText(PASTE_OFF)).toHaveCount(0);
});

test('after a named misconception: still there, then fixed on the same follow-up, which ends the loop', async ({ page }) => {
  await mockApi(page, (a) => ({ body: misconception(a, 'no-gravity-in-space', 'no gravity in space', true) }));
  const checks: { misconception_id: string; follow_up_question: string; follow_up_answer: string }[] = [];
  const verdicts = [
    { verdict: 'still_there', evidence: 'nothing pulls it', feedback: 'Rethink what acts on it.' },
    { verdict: 'fixed', evidence: null, feedback: 'Good, gravity reaches that far.' },
  ];
  await page.route('**/api/follow-up-check', (r) => {
    const body = r.request().postDataJSON();
    checks.push(body);
    const v = verdicts[checks.length - 1];
    return r.fulfill({ json: { question_id: 'probe-engine-off', misconception_id: body.misconception_id, evidence_verified: !!v.evidence, ...v } });
  });

  await page.goto('/#/student');
  await page.getByLabel('Your answer, and why').fill('It stays at 3 km/s because there is no gravity in space.');
  await page.getByRole('button', { name: 'Check my reasoning' }).click();

  const follow = page.getByLabel('Your answer to the follow-up');
  await follow.fill('Nothing pulls it, it just drifts.');
  await page.getByRole('button', { name: 'Answer the follow-up' }).click();
  await expect(page.getByRole('heading', { name: 'Still there' })).toBeVisible();
  await expect(page.locator('mark').last()).toHaveText('Nothing pulls it');
  await expect(page.getByText('Try this one again')).toBeVisible();

  await follow.fill('Earth’s gravity pulls the Moon toward it all the time.');
  await page.getByRole('button', { name: 'Answer the follow-up' }).click();
  await expect(page.getByRole('heading', { name: 'Fixed on this check' })).toBeVisible();
  await expect(follow).toHaveCount(0);

  expect(checks.map((c) => c.follow_up_question)).toEqual(['What keeps the Moon in orbit?', 'What keeps the Moon in orbit?']);
  expect(checks[0].misconception_id).toBe('no-gravity-in-space');
});

test('needs reasoning allows another try, up to three attempts in all', async ({ page }) => {
  await mockApi(page, (a) => ({ body: misconception(a, 'no-gravity-in-space', 'no gravity in space') }));
  await page.route('**/api/follow-up-check', (r) =>
    r.fulfill({ json: { question_id: 'probe-engine-off', misconception_id: 'no-gravity-in-space', verdict: 'needs_reasoning', evidence: null, evidence_verified: false, feedback: 'Say why.' } }),
  );
  await page.goto('/#/student');
  await page.getByLabel('Your answer, and why').fill('It slows because there is no gravity in space.');
  await page.getByRole('button', { name: 'Check my reasoning' }).click();
  const follow = page.getByLabel('Your answer to the follow-up');
  for (const text of ['Gravity.', 'Gravity again.']) {
    await follow.fill(text);
    await page.getByRole('button', { name: 'Answer the follow-up' }).click();
    await expect(page.getByRole('heading', { name: 'Needs reasoning' }).last()).toBeVisible();
  }
  await expect(page.getByRole('heading', { name: 'Needs reasoning' })).toHaveCount(2);
  await expect(follow).toHaveCount(0);
});

test('a malformed follow-up check shows as an error', async ({ page }) => {
  await mockApi(page, (a) => ({ body: misconception(a, 'no-gravity-in-space', 'no gravity in space') }));
  await page.route('**/api/follow-up-check', (r) => r.fulfill({ status: 502, json: { detail: "The model reply had a bad 'verdict' field." } }));
  await page.goto('/#/student');
  await page.getByLabel('Your answer, and why').fill('It slows because there is no gravity in space.');
  await page.getByRole('button', { name: 'Check my reasoning' }).click();
  await page.getByLabel('Your answer to the follow-up').fill('Because gravity is gone.');
  await page.getByRole('button', { name: 'Answer the follow-up' }).click();
  await expect(page.getByRole('alert')).toContainText("The model reply had a bad 'verdict' field.");
});

test('when no misconception was named, the follow-up is diagnosed as before', async ({ page }) => {
  const seen = await mockApi(page, (_a, n) => ({ body: n === 1 ? unclear : sound }));
  let checks = 0;
  await page.route('**/api/follow-up-check', (r) => { checks++; return r.abort(); });
  await page.goto('/#/student');
  await page.getByLabel('Your answer, and why').fill('Same.');
  await page.getByRole('button', { name: 'Check my reasoning' }).click();
  await page.getByLabel('Your answer to the follow-up').fill('No net force acts, so it keeps its speed.');
  await page.getByRole('button', { name: 'Answer the follow-up' }).click();
  await expect(page.getByRole('heading', { name: 'Sound reasoning' })).toBeVisible();
  expect(seen).toHaveLength(2);
  expect(checks).toBe(0);
});

test('a sound reason with no clear answer shows "No clear answer", never "Sound reasoning"', async ({ page }) => {
  const noAnswer = { ...sound, answer_correct: null };
  await mockApi(page, () => ({ body: noAnswer }));
  await analyze(page, ['Once the engine shuts off, thrust drops to zero, it does not take fuel just to coast.']);
  await expect(page.getByText('1 of 1 analyzed')).toBeVisible();
  const row = page.getByRole('row', { name: /R01/ });
  await expect(row.getByText('No clear answer')).toBeVisible();
  await expect(row.getByText('Sound reasoning')).toHaveCount(0);
  await expect(page.locator('.stats div', { hasText: 'Sound reasoning' }).locator('dd')).toHaveText('0');
  await expect(page.locator('.stats div', { hasText: 'No clear answer' }).locator('dd')).toHaveText('1');
});

// --- Live class: the phone page ----------------------------------------------------------

const LIVE = { code: 'ABC234', phase: 'answering', question: { id: 'vacuum-drop', topic: 'Free fall', prompt: 'Which lands first in a vacuum?' } };

async function mockLive(page: Page, opts: { followUp?: () => string | null; ended?: boolean } = {}) {
  const sent: { answers: string[]; followUps: string[] } = { answers: [], followUps: [] };
  let answeredFollowUp = false;
  await page.route('**/api/content', (r) => r.fulfill({ json: CONTENT }));
  await page.route('**/api/live/**', async (r) => {
    const url = new URL(r.request().url());
    if (opts.ended) return r.fulfill({ status: 404, json: { detail: 'This session has ended. Ask your teacher for a new code.' } });
    if (url.pathname === '/api/live/ABC234') return r.fulfill({ json: LIVE });
    if (url.pathname === '/api/live/ABC234/answers') {
      sent.answers.push(r.request().postDataJSON().answer);
      return r.fulfill({ json: { student_id: 'server-issued-id', label: 'R01' } });
    }
    if (url.pathname === '/api/live/ABC234/students/server-issued-id') {
      const q = opts.followUp?.() ?? null;
      return r.fulfill({ json: { ...LIVE, phase: q ? 'follow_up' : 'answering', follow_up_question: q, follow_up_answered: answeredFollowUp } });
    }
    if (url.pathname === '/api/live/ABC234/students/server-issued-id/follow-up') {
      sent.followUps.push(r.request().postDataJSON().answer);
      answeredFollowUp = true;
      return r.fulfill({ json: { ok: true } });
    }
    return r.fulfill({ status: 404, json: { detail: 'Unknown code.' } });
  });
  return sent;
}

test('phone: type the code, answer (paste blocked), see Received, then answer the follow-up', async ({ page }) => {
  let followUp: string | null = null;
  const sent = await mockLive(page, { followUp: () => followUp });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/join');
  await expect(page.getByRole('navigation', { name: 'Pages' })).toHaveCount(0);

  await page.getByLabel('Class code').fill('abc234');
  await page.getByRole('button', { name: 'Join' }).click();
  await expect(page.getByText('Which lands first in a vacuum?')).toBeVisible();
  await expect(page).toHaveURL(/#\/join\?code=ABC234$/);

  await pasteInto(page, 'Your answer, and why', 'Copied.');
  await expect(page.getByLabel('Your answer, and why')).toHaveValue('');
  await expect(page.getByText(PASTE_OFF)).toBeVisible();

  await page.getByLabel('Your answer, and why').fill('The bowling ball, it is heavier.');
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(page.getByRole('heading', { name: 'Received' })).toBeVisible();
  expect(sent.answers).toEqual(['The bowling ball, it is heavier.']);

  followUp = 'On the Moon, which lands first, a hammer or a feather?';
  await expect(page.getByText(followUp)).toBeVisible({ timeout: 5000 });
  await pasteInto(page, 'Your answer to the follow-up', 'Copied.');
  await expect(page.getByLabel('Your answer to the follow-up')).toHaveValue('');
  await page.getByLabel('Your answer to the follow-up').fill('Together, there is no air.');
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(page.getByText('That\'s everything for this round. Thanks.')).toBeVisible();
  expect(sent.followUps).toEqual(['Together, there is no air.']);
});

test('phone: a reload after answering still shows Received, using the server-issued id', async ({ page }) => {
  await mockLive(page);
  await page.goto('/#/join?code=ABC234');
  await page.getByLabel('Your answer, and why').fill('Same time.');
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(page.getByRole('heading', { name: 'Received' })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('misconception-radar-live-ABC234'))).toBe('server-issued-id');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Received' })).toBeVisible();
  await expect(page.getByLabel('Your answer, and why')).toHaveCount(0);
});

test('phone: an ended session says so and offers a new code', async ({ page }) => {
  await mockLive(page, { ended: true });
  await page.goto('/#/join?code=ABC234');
  await expect(page.getByRole('heading', { name: 'Session ended' })).toBeVisible();
  await expect(page.getByText('Ask your teacher for a new code.')).toBeVisible();
  await page.getByRole('button', { name: 'Enter a new code' }).click();
  await expect(page.getByLabel('Class code')).toBeVisible();
});

test('phone: a wrong code shows the server message and stays on the code form', async ({ page }) => {
  await mockLive(page);
  await page.goto('/#/join');
  await page.getByLabel('Class code').fill('ZZZ999');
  await page.getByRole('button', { name: 'Join' }).click();
  await expect(page.getByRole('alert')).toHaveText('Unknown code.');
  await expect(page.getByLabel('Class code')).toBeVisible();
});

// --- Live class: the teacher view --------------------------------------------------------

const liveRow = (label: string, answer: string, over: Record<string, unknown> = {}) => ({
  label, answer, status: 'done', diagnosis: null, error: null, follow_up_question: null, follow_up_answer: null,
  check_status: null, check: null, check_error: null, ...over,
});
const heavier = { question_id: 'probe-engine-off', answer_correct: false, reasoning: 'misconception', misconception_id: 'motion-needs-force', evidence: 'nothing is pushing', evidence_verified: true, feedback: 'f', follow_up: null };

async function mockTeacherLive(page: Page, views: () => unknown) {
  const calls = { started: [] as string[], followUps: 0, tokens: new Set<string>() };
  await page.route('**/api/content', (r) => r.fulfill({ json: CONTENT }));
  await page.route('**/api/answer-keys', (r) => r.fulfill({ json: KEYS }));
  await page.route('**/api/live', (r) => {
    calls.started.push(r.request().postDataJSON().question_id);
    return r.fulfill({ json: { code: 'ABC234', teacher_token: 'secret-token', max_students: 10 } });
  });
  await page.route('**/api/live/ABC234/**', (r) => {
    const path = new URL(r.request().url()).pathname;
    if (path.endsWith('/qr.svg')) return r.fulfill({ body: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>', contentType: 'image/svg+xml' });
    calls.tokens.add(r.request().headers()['x-teacher-token'] ?? '');
    if (path.endsWith('/follow-up')) {
      calls.followUps++;
      return r.fulfill({ json: { sent: 1 } });
    }
    const v = views();
    if (v === 404) return r.fulfill({ status: 404, json: { detail: 'This session has ended. Ask your teacher for a new code.' } });
    return r.fulfill({ json: v });
  });
  return calls;
}

const base = { code: 'ABC234', question: CONTENT.questions[0], max_students: 10 };

test('live class: start shows the code, QR and link; rows and bars fill as answers are analyzed', async ({ page }) => {
  let step = 0;
  const views = [
    { ...base, phase: 'answering', queued: 0, students: [] },
    { ...base, phase: 'answering', queued: 2, students: [liveRow('R01', 'It stops, nothing is pushing it.', { status: 'queued' }), liveRow('R02', 'Same speed.', { status: 'queued' })] },
    { ...base, phase: 'answering', queued: 1, students: [liveRow('R01', 'It stops, nothing is pushing it.', { diagnosis: heavier }), liveRow('R02', 'Same speed.', { status: 'queued' })] },
    { ...base, phase: 'answering', queued: 0, students: [liveRow('R01', 'It stops, nothing is pushing it.', { diagnosis: heavier }), liveRow('R02', 'Same speed.', { status: 'failed', error: 'Try again.' })] },
  ];
  const calls = await mockTeacherLive(page, () => views[Math.min(step, views.length - 1)]);
  await page.goto('/#/teacher?source=room');
  await page.getByLabel('Question').selectOption('probe-engine-off');
  await page.getByRole('button', { name: 'Start live class' }).click();

  await expect(page.getByText('ABC234', { exact: true })).toBeVisible();
  await expect(page.getByText('Students scan the code and answer on their phones. Watch the misconceptions appear, then send a follow-up.')).toBeVisible();
  await expect(page.getByText('Paste one question’s answers', { exact: false })).toHaveCount(0);
  await expect(page.getByRole('img', { name: /QR code for the join link, class code ABC234/ })).toBeVisible();
  await expect(page.getByText(/#\/join\?code=ABC234$/)).toBeVisible();
  await expect(page.getByText('Phones cannot reach this address.', { exact: false })).toBeVisible(); // the tests run on 127.0.0.1
  await expect(page.getByText('0 of 10 answered')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send follow-up' })).toBeDisabled();
  await expect(page.getByText('This closes new answers.')).toBeVisible();
  expect(calls.started).toEqual(['probe-engine-off']);

  step = 1;
  await expect(page.getByText('2 of 10 answered, 2 waiting to be analyzed')).toBeVisible({ timeout: 5000 });
  step = 2;
  await expect(page.getByText('2 of 10 answered, 1 waiting to be analyzed')).toBeVisible({ timeout: 5000 });
  await expect(page.getByRole('list', { name: 'Misconceptions, most common first' })).toContainText('Motion needs a force');
  await expect(page.getByRole('button', { name: 'Send follow-up' })).toBeDisabled();
  step = 3;
  await expect(page.getByRole('button', { name: 'Send follow-up' })).toBeEnabled();
  expect([...calls.tokens]).toEqual(['secret-token']);
});

test('the simulated walkthrough works without the API', async ({ page }) => {
  await page.route('**/api/**', (route) => route.abort());
  await page.goto('/#/demo');
  await expect(page.getByText('Simulated walkthrough')).toBeVisible();
  await expect(page.locator('mark')).toHaveCount(0);
  await page.getByRole('button', { name: 'Reveal the reasoning' }).click();
  await expect(page.locator('mark')).toHaveText('no gravity in space');
  await expect(page.getByText('Right answer, wrong reason')).toBeVisible();
  await page.getByRole('button', { name: 'See the follow-up' }).click();
  await expect(page.getByText('Fixed on this check')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Try your own answer' })).toHaveAttribute('href', '#/student?q=probe-engine-off');
  await page.getByRole('button', { name: 'Restart demo' }).click();
  await expect(page.locator('mark')).toHaveCount(0);
});

test('live class: send follow-up, then bars move from Waiting to Fixed and Still there', async ({ page }) => {
  let step = 0;
  const flagged = (over: Record<string, unknown>) => liveRow('R01', 'It stops, nothing is pushing it.', { diagnosis: heavier, follow_up_question: 'Is a forward force acting on the stone?', ...over });
  const flagged2 = (over: Record<string, unknown>) => liveRow('R02', 'It slows, the push is used up.', { diagnosis: heavier, follow_up_question: 'Is a forward force acting on the stone?', ...over });
  const views = [
    { ...base, phase: 'answering', queued: 0, students: [liveRow('R01', 'It stops, nothing is pushing it.', { diagnosis: heavier }), liveRow('R02', 'It slows, the push is used up.', { diagnosis: heavier })] },
    { ...base, phase: 'follow_up', queued: 0, students: [flagged({}), flagged2({})] },
    { ...base, phase: 'follow_up', queued: 0, students: [
      flagged({ follow_up_answer: 'No force, so speed stays.', check_status: 'done', check: { verdict: 'fixed', evidence: null, evidence_verified: false, feedback: 'ok', question_id: 'probe-engine-off', misconception_id: 'motion-needs-force' } }),
      flagged2({ follow_up_answer: 'The push keeps it going.', check_status: 'done', check: { verdict: 'still_there', evidence: 'push keeps it going', evidence_verified: true, feedback: 'no', question_id: 'probe-engine-off', misconception_id: 'motion-needs-force' } }),
    ] },
  ];
  const calls = await mockTeacherLive(page, () => views[step]);
  await page.goto('/#/teacher?source=room');
  await page.getByRole('button', { name: 'Start live class' }).click();
  await expect(page.getByRole('button', { name: 'Send follow-up' })).toBeEnabled({ timeout: 5000 });

  step = 1;
  await page.getByRole('button', { name: 'Send follow-up' }).click();
  expect(calls.followUps).toBe(1);
  await expect(page.getByText('New answers are closed.', { exact: false })).toBeVisible({ timeout: 5000 });
  const results = page.getByRole('region', { name: 'Follow-up results' });
  await expect(results.getByText('Fixed on this check: 0 of 2')).toBeVisible();
  await expect(results.getByRole('listitem').filter({ hasText: 'Waiting' })).toContainText('2');

  step = 2;
  await expect(results.getByText('Fixed on this check: 1 of 2')).toBeVisible({ timeout: 5000 });
  await expect(results.getByRole('listitem').filter({ hasText: 'Fixed' })).toContainText('1');
  await expect(results.getByRole('listitem').filter({ hasText: 'Still there' })).toContainText('1');
  await expect(results.getByRole('listitem').filter({ hasText: 'Waiting' })).toContainText('0');
});

test('live class: a reload keeps the session, and an ended session offers a new class', async ({ page }) => {
  let ended = false;
  await mockTeacherLive(page, () => (ended ? 404 : { ...base, phase: 'answering', queued: 0, students: [] }));
  await page.goto('/#/teacher?source=room');
  await page.getByRole('button', { name: 'Start live class' }).click();
  await expect(page.getByText('ABC234', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText('ABC234', { exact: true })).toBeVisible();

  ended = true;
  await expect(page.getByRole('heading', { name: 'Session ended' })).toBeVisible({ timeout: 5000 });
  await expect(page.getByRole('button', { name: 'Start a new class' })).toBeVisible();
});

test('live class: a failed row shows its error', async ({ page }) => {
  await mockTeacherLive(page, () => ({ ...base, phase: 'answering', queued: 0, students: [
    liveRow('R01', 'Same speed.', { status: 'failed', error: "The model provider's rate limit was hit (requests per minute)." }),
  ] }));
  await page.goto('/#/teacher?source=room');
  await page.getByRole('button', { name: 'Start live class' }).click();
  await expect(page.getByRole('row', { name: /R01/ })).toContainText('Failed: The model provider\'s rate limit was hit (requests per minute).');
});

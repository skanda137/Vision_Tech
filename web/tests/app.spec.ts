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

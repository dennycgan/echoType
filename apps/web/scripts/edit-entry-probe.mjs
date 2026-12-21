// Typing-page Edit entry probe (local only; NOT wired into CI, ADR-0040).
// Currently contains E22: manual Save while paused must not subtract paused time.
//
// Prereq: web dev server on :5173. API requests are mocked with page.route.
// Run all:  pnpm --filter @echotype/web probe:edit-entry
// Run E22:  pnpm --filter @echotype/web probe:edit-entry -- --only E22

import { chromium } from 'playwright';

const WEB = process.env.WEB_URL ?? 'http://localhost:5173';
const WEB_ORIGIN = new URL(WEB).origin;
const courseId = 'e22-repro-course';

const args = process.argv.slice(2);
const onlyIndex = args.indexOf('--only');
const only = onlyIndex >= 0 ? args[onlyIndex + 1] : null;

function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERT: ${msg}`);
}

function b64url(obj) {
  return Buffer.from(JSON.stringify(obj)).toString('base64url');
}

/** Test-only session generated at runtime. The browser decodes exp; it does not verify the signature. */
function makeTestSession() {
  const exp = Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 365;
  const jwt = `${b64url({ alg: 'none', typ: 'JWT' })}.${b64url({
    exp,
    sub: 'probe-user',
    username: 'probe-user',
    name: 'Probe',
    email: 'probe@example.com',
    token_use: 'access',
  })}.probe`;
  return {
    username: 'probe-user',
    accessToken: jwt,
    idToken: jwt,
    refreshToken: 'probe-refresh',
  };
}

const stats = {
  totalDurationSec: 0,
  totalCompletedPasses: 0,
  sessionCount: 0,
  lastPracticedAt: null,
  avgWpm: null,
  avgAccuracy: null,
};

const course = {
  id: courseId,
  title: 'E22 reproduction',
  content: 'The quick brown fox jumps over the lazy dog.',
  mode: 'SHORT',
  categoryId: null,
  categoryName: null,
  description: null,
  annotations: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  stats,
  lastPracticeHere: false,
};

async function createAuthedPage(browser) {
  const context = await browser.newContext({ viewport: { width: 1100, height: 900 } });
  const page = await context.newPage();
  const requests = [];
  const externalRequests = [];
  const sessionPosts = [];

  await page.addInitScript((session) => {
    localStorage.setItem('echotype.auth.session', JSON.stringify(session));
    localStorage.removeItem('echotype-session-timer-hidden');
  }, makeTestSession());

  await context.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== WEB_ORIGIN && url.protocol !== 'data:' && url.protocol !== 'blob:') {
      externalRequests.push(`${req.method()} ${req.url()}`);
      return route.abort('blockedbyclient');
    }
    if (!url.pathname.startsWith('/api/')) return route.continue();

    const path = url.pathname;
    requests.push(`${req.method()} ${path}`);
    const json = (status, body) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

    if (req.method() === 'GET' && path === `/api/courses/${courseId}`) return json(200, course);
    if (req.method() === 'GET' && path === '/api/account') {
      return json(200, {
        id: 'probe-user',
        email: 'probe@example.com',
        name: 'Probe',
        needsNicknameSetup: false,
        onboardingSeededAt: '2026-01-01T00:00:00.000Z',
      });
    }
    if (req.method() === 'POST' && path === '/api/sessions') {
      const body = req.postDataJSON();
      sessionPosts.push(body);
      return json(201, {
        session: {
          id: `session-${sessionPosts.length}`,
          courseId,
          startedAt: body.startedAt,
          endedAt: body.endedAt,
          durationSec: body.durationSec,
          charCount: body.charCount,
          errorCount: body.errorCount,
          wpm: body.wpm,
          accuracy: body.accuracy,
          loopCount: body.loopCount,
          pasteRanges: body.pasteRanges ?? [],
          usedAnyKey: body.usedAnyKey === true,
        },
        courseStats: { ...stats, sessionCount: sessionPosts.length, totalDurationSec: body.durationSec },
      });
    }
    if (req.method() === 'GET' && path === '/api/courses') return json(200, [course]);
    return json(200, {});
  });

  return { context, page, requests, externalRequests, sessionPosts };
}

async function e22(browser) {
  const { context, page, externalRequests, sessionPosts } = await createAuthedPage(browser);
  try {
    await page.clock.install();
    await page.goto(`${WEB}/courses/${courseId}/type`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="typing-input"]');

    assert(await page.getByTestId('auth-logout').isVisible(), 'E22: simulated signed-in header shows Log out');

    await page.evaluate(() => window.__phase6Timer?.armTimed(30));
    await page.locator('[data-testid="typing-input"]').pressSequentially('The');
    await page.clock.runFor(3000);

    const readRemaining = () => page.evaluate(() => window.__phase6Timer?.getRemainingSec() ?? null);
    const readPaused = () => page.evaluate(() => window.__phase7Pause?.isPaused() ?? null);

    await page.getByTestId('pause-session').click();
    const pausedRemaining = await readRemaining();
    assert(await readPaused(), 'E22: paused after manual pause');
    console.log(`E22 after manual pause: remaining=${pausedRemaining}`);

    await page.clock.fastForward(5 * 60 * 1000);
    const duringPause = await readRemaining();
    console.log(`E22 after +5 min while paused: remaining=${duringPause}`);
    assert(duringPause === pausedRemaining, 'E22: remaining time stays frozen while paused');

    await page.getByRole('button', { name: 'Save session' }).click();
    await page.getByText('Last session saved').waitFor({ timeout: 5000 });
    assert(sessionPosts.length === 1, `E22: one POST /sessions, got ${sessionPosts.length}`);

    await page.clock.runFor(1500);
    const afterSave = await readRemaining();
    const strip = await page.getByTestId('session-timer-strip').innerText();
    console.log(`E22 1.5s after save: remaining=${afterSave} paused=${await readPaused()} strip=${JSON.stringify(strip)}`);

    const drop = duringPause - afterSave;
    assert(
      afterSave != null && drop >= 0 && drop <= 3,
      `E22: remaining time should continue from ${duringPause}s after save, got ${afterSave}s (drop ${drop}s)`,
    );
    assert(!(await readPaused()), 'E22: pause cleared after save');

    await page.clock.fastForward(10_000);
    const afterAdvance = await readRemaining();
    const pausedAfterAdvance = await readPaused();
    const pauseHintVisible = await page.getByTestId('pause-hint').isVisible().catch(() => false);
    const timerEndVisible = await page.getByRole('dialog', { name: "Time's up" }).isVisible().catch(() => false);
    console.log(
      `E22 +10s after save: remaining=${afterAdvance} paused=${pausedAfterAdvance} pauseHint=${pauseHintVisible} timerEndDialog=${timerEndVisible}`,
    );
    assert(
      afterAdvance != null && afterAdvance >= 1786 && afterAdvance <= 1788,
      `E22: countdown should keep running after save; expected 1786–1788s, got ${afterAdvance}s`,
    );
    assert(pausedAfterAdvance === false, 'E22: not paused 10s after save');
    assert(!pauseHintVisible, 'E22: no "Paused — type to resume" hint 10s after save');
    assert(!timerEndVisible, 'E22: timer-end dialog did not appear');

    assert(externalRequests.length === 0, `E22: external requests: ${externalRequests.join(', ')}`);
    console.log('E22 PASS');
  } finally {
    await context.close();
  }
}

const scenarios = { E22: e22 };

async function main() {
  const names = only ? [only] : Object.keys(scenarios);
  for (const name of names) {
    if (!scenarios[name]) throw new Error(`Unknown scenario: ${name}`);
  }

  const browser = await chromium.launch();
  const failures = [];
  try {
    for (const name of names) {
      try {
        await scenarios[name](browser);
      } catch (err) {
        failures.push(`${name}: ${err instanceof Error ? err.message : String(err)}`);
        console.error(`${name} FAIL: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  } finally {
    await browser.close();
  }

  if (failures.length > 0) {
    console.error(`==== edit-entry probe FAIL (${failures.length}) ====`);
    process.exitCode = 1;
    return;
  }
  console.log(`==== edit-entry probe PASS (${names.join(', ')}) ====`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

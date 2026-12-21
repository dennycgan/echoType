// Typing-page Edit entry probe (local only; NOT wired into CI, ADR-0040).
//
// Prereq: web dev server on :5173. API requests are mocked. Requests to hosts
// other than the local dev server are aborted and recorded.
// Run all:  pnpm --filter @echotype/web probe:edit-entry
// Run one:  pnpm --filter @echotype/web probe:edit-entry -- --only E22
// Screenshots for E20: tmp/echotype-edit-entry/

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const WEB = process.env.WEB_URL ?? 'http://localhost:5173';
const WEB_ORIGIN = new URL(WEB).origin;
const courseId = 'edit-entry-course';
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const SHOT_DIR = path.join(REPO_ROOT, 'tmp', 'echotype-edit-entry');
const READONLY_GUEST_ID = '00000000-0000-4000-8001-000000000101';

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

function makeCourse(overrides = {}) {
  return {
    id: courseId,
    title: 'Edit entry course',
    content: 'The quick brown fox jumps over the lazy dog.',
    mode: 'SHORT',
    categoryId: null,
    categoryName: null,
    description: 'Original description',
    annotations: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    stats,
    lastPracticeHere: false,
    ...overrides,
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function createPage(browser, options = {}) {
  const {
    authed = true,
    viewport = { width: 1100, height: 900 },
    course: initialCourse = makeCourse(),
    colorScheme = 'light',
  } = options;
  const context = await browser.newContext({
    viewport,
    colorScheme,
    acceptDownloads: true,
  });
  const page = await context.newPage();
  const state = {
    course: { ...initialCourse },
    requests: [],
    externalRequests: [],
    sessionPosts: [],
    puts: [],
    sessionMode: 'success', // success | fail | abort | hold | delay
    sessionDelayMs: 0,
    heldSessions: [],
    sessionInFlight: 0,
    maxSessionInFlight: 0,
    dialogs: [],
    dialogAction: 'accept',
  };

  if (authed) {
    await page.addInitScript((session) => {
      localStorage.setItem('echotype.auth.session', JSON.stringify(session));
    }, makeTestSession());
  } else {
    await page.addInitScript(() => {
      localStorage.removeItem('echotype.auth.session');
    });
  }
  await page.addInitScript(() => {
    localStorage.removeItem('echotype-session-timer-hidden');
    localStorage.removeItem('echotype-immersive-mode');
  });

  page.on('dialog', async (dialog) => {
    state.dialogs.push({ type: dialog.type(), message: dialog.message() });
    if (state.dialogAction === 'dismiss') await dialog.dismiss();
    else await dialog.accept();
  });

  const json = (route, status, body) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

  async function respondSession(route, body) {
    state.sessionInFlight += 1;
    state.maxSessionInFlight = Math.max(state.maxSessionInFlight, state.sessionInFlight);
    try {
      const mode = state.sessionMode;
      if (mode === 'hold') {
        await new Promise((resolve) => state.heldSessions.push(resolve));
      } else if (mode === 'delay') {
        await sleep(state.sessionDelayMs);
      }
      const finalMode = mode === 'hold' || mode === 'delay' ? state.releaseMode ?? 'success' : mode;
      if (finalMode === 'abort') {
        await route.abort('failed');
        return;
      }
      if (finalMode === 'fail') {
        await json(route, 500, { error: 'server_error' });
        return;
      }
      await json(route, 201, {
        session: {
          id: `session-${state.sessionPosts.length}`,
          courseId: body.courseId,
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
        courseStats: {
          ...stats,
          sessionCount: state.sessionPosts.length,
          totalDurationSec: body.durationSec,
        },
      });
    } finally {
      state.sessionInFlight -= 1;
    }
  }

  await context.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== WEB_ORIGIN && url.protocol !== 'data:' && url.protocol !== 'blob:') {
      state.externalRequests.push(`${req.method()} ${req.url()}`);
      return route.abort('blockedbyclient');
    }
    if (!url.pathname.startsWith('/api/')) return route.continue();

    const path = url.pathname;
    state.requests.push({ method: req.method(), path, at: Date.now() });

    if (req.method() === 'GET' && path === `/api/courses/${state.course.id}`) return json(route, 200, state.course);
    if (req.method() === 'PUT' && path === `/api/courses/${state.course.id}`) {
      const body = req.postDataJSON();
      state.puts.push(body);
      state.course = {
        ...state.course,
        title: body.title,
        content: body.content,
        description: body.description ?? null,
        annotations: (body.annotations ?? []).map((a, i) => ({
          id: `ann-${i}`,
          startIndex: a.startIndex,
          endIndex: a.endIndex,
          noteText: a.noteText,
          anchoredText: body.content.slice(a.startIndex, a.endIndex + 1),
        })),
        updatedAt: new Date().toISOString(),
      };
      return json(route, 200, state.course);
    }
    if (req.method() === 'GET' && path === '/api/courses/title-available') {
      return json(route, 200, { available: true });
    }
    if (req.method() === 'GET' && path === '/api/account') {
      return json(route, 200, {
        id: 'probe-user',
        email: 'probe@example.com',
        name: 'Probe',
        needsNicknameSetup: false,
        onboardingSeededAt: '2026-01-01T00:00:00.000Z',
      });
    }
    if (req.method() === 'POST' && path === '/api/sessions') {
      const body = req.postDataJSON();
      state.sessionPosts.push(body);
      return respondSession(route, body);
    }
    if (req.method() === 'GET' && path === '/api/courses') return json(route, 200, [state.course]);
    if (req.method() === 'GET' && path === '/api/categories') return json(route, 200, []);
    return json(route, 200, {});
  });

  function releaseHeld(mode = 'success') {
    state.releaseMode = mode;
    const held = state.heldSessions.splice(0);
    for (const resolve of held) resolve();
  }

  return { context, page, state, releaseHeld };
}

async function openTyping(page, id = courseId, clock = false) {
  if (clock) await page.clock.install();
  await page.goto(`${WEB}/courses/${id}/type`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="typing-input"]');
}

const input = (page) => page.locator('[data-testid="typing-input"]');
const editButton = (page) => page.locator('[data-testid="edit-course-button"]');
const editorTitle = (page) => page.getByRole('heading', { name: /Edit course - Step 1 \/ 4: Course details/ });

async function typeText(page, text) {
  await input(page).focus();
  await input(page).pressSequentially(text);
}

async function inputValue(page) {
  return input(page).inputValue();
}

const readRemaining = (page) => page.evaluate(() => window.__phase6Timer?.getRemainingSec() ?? null);
const readPaused = (page) => page.evaluate(() => window.__phase7Pause?.isPaused() ?? null);

async function closeEditor(page) {
  await page.getByTestId('editor-close').click();
  await editorTitle(page).waitFor({ state: 'hidden' });
}

async function saveEditor(page) {
  for (let i = 0; i < 6; i++) {
    const save = page.getByRole('button', { name: 'Save course' });
    if (await save.isVisible().catch(() => false)) {
      await save.click();
      await editorTitle(page).waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
      await page.getByRole('heading', { name: /Edit course/ }).waitFor({ state: 'hidden', timeout: 5000 });
      return;
    }
    const no = page.getByRole('button', { name: 'No', exact: true });
    if (await no.isVisible().catch(() => false)) await no.click();
    await page.getByRole('button', { name: 'Next', exact: true }).click();
    await page.waitForTimeout(150);
  }
  throw new Error('editor did not reach Save course');
}

function assertNoExternal(state, name) {
  assert(state.externalRequests.length === 0, `${name}: external requests: ${state.externalRequests.join(', ')}`);
}

async function focusIsInEditor(page) {
  return page.evaluate(() => {
    const el = document.activeElement;
    const heading = [...document.querySelectorAll('h2')].find((h) => h.textContent?.includes('Edit course'));
    const modal = heading?.closest('.fixed');
    return Boolean(el && modal && modal.contains(el));
  });
}

async function focusIsTypingInput(page) {
  return page.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'typing-input');
}

async function passageText(page) {
  return page.locator('[data-testid="typing-passage-scroll"]').innerText();
}

async function e1(browser) {
  const { context, page, state } = await createPage(browser);
  try {
    state.sessionMode = 'delay';
    state.sessionDelayMs = 3000;
    await openTyping(page);
    assert(await page.getByTestId('auth-logout').isVisible(), 'E1: signed-in header');
    await typeText(page, 'The q');
    const started = Date.now();
    await editButton(page).click();
    await editorTitle(page).waitFor({ timeout: 200 });
    const elapsed = Date.now() - started;
    assert(elapsed <= 200, `E1: editor visible within 200ms, took ${elapsed}ms`);
    assert(state.sessionInFlight === 1, 'E1: session request still in flight when editor opened');
    assert((await inputValue(page)) === '', 'E1: input cleared');
    assert(state.sessionPosts.length === 1, 'E1: one session POST');
    assert(state.sessionPosts[0].charCount === 5, `E1: charCount 5, got ${state.sessionPosts[0].charCount}`);
    assert(state.sessionPosts[0].usedAnyKey === false, 'E1: usedAnyKey false');
    await page.getByText('Last session saved').waitFor({ timeout: 6000 });
    const savedText = await page.getByText(/Stats from your most recent save/).innerText();
    assert(savedText.includes('chars 5'), `E1: saved stats show chars 5: ${savedText}`);
    assertNoExternal(state, 'E1');
    console.log(`E1 PASS (editor visible after ${elapsed}ms)`);
  } finally {
    await context.close();
  }
}

async function e2(browser) {
  const { context, page, state } = await createPage(browser);
  try {
    await openTyping(page);
    await typeText(page, 'The');
    await editButton(page).click();
    await editorTitle(page).waitFor();
    await page.getByText('Last session saved').waitFor();
    await closeEditor(page);
    assert(page.url().endsWith(`/courses/${courseId}/type`), 'E2: stays on typing page');
    assert((await inputValue(page)) === '', 'E2: input empty');
    assert(await page.getByText('Last session saved').isVisible(), 'E2: saved stats remain');
    assert(state.puts.length === 0, 'E2: no PUT');
    assert(await focusIsTypingInput(page), 'E2: focus returned to typing input');
    assertNoExternal(state, 'E2');
    console.log('E2 PASS');
  } finally {
    await context.close();
  }
}

async function e3(browser) {
  const { context, page, state } = await createPage(browser);
  try {
    await openTyping(page);
    await editButton(page).click();
    await editorTitle(page).waitFor();
    await page.locator('#step1-content').fill('Zebra crossing ahead.');
    const requestsBeforePut = state.requests.length;
    await saveEditor(page);
    await page.waitForFunction(() =>
      document.querySelector('[data-testid="typing-passage-scroll"]')?.textContent?.includes('Zebra crossing ahead.'),
    );
    assert(state.puts.length === 1, 'E3: one PUT');
    const putIndex = state.requests.findIndex((r) => r.method === 'PUT');
    const laterGets = state.requests
      .slice(putIndex + 1)
      .filter((r) => r.method === 'GET' && r.path === `/api/courses/${courseId}`);
    assert(laterGets.length === 0, `E3: no GET /courses/:id after PUT, got ${laterGets.length}`);
    assert(requestsBeforePut >= 0, 'E3');

    const readErrors = () =>
      page.evaluate(() => {
        const label = [...document.querySelectorAll('span')].find((s) => s.textContent?.trim().toLowerCase() === 'errors');
        return label?.parentElement?.querySelector('div')?.textContent?.trim() ?? '';
      });
    const redChars = () =>
      page.locator('[data-testid="typing-passage-scroll"] [class*="bg-red-200"]').allTextContents();

    await typeText(page, 'X');
    assert((await inputValue(page)) === 'X', 'E3: typed character recorded');
    assert((await readErrors()) === '1', `E3: wrong first character counted as error, errors=${await readErrors()}`);
    const wrongMarks = await redChars();
    assert(wrongMarks.join('').includes('Z'), `E3: first character of new content marked wrong (${JSON.stringify(wrongMarks)})`);

    await input(page).press('Backspace');
    await typeText(page, 'Z');
    assert((await inputValue(page)) === 'Z', 'E3: correct character recorded');
    const correctMarks = await redChars();
    assert(!correctMarks.join('').includes('Z'), `E3: correct first character of new content accepted (${JSON.stringify(correctMarks)})`);
    const accuracy = await page.evaluate(() => {
      const label = [...document.querySelectorAll('span')].find((s) => s.textContent?.trim().toLowerCase() === 'accuracy');
      return label?.parentElement?.querySelector('div')?.textContent?.trim() ?? '';
    });
    assert(accuracy === '100.0%', `E3: accuracy after correct character is 100.0%, got ${accuracy}`);

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('txt-export-button').click(),
    ]);
    const file = await download.path();
    const exported = fs.readFileSync(file, 'utf8');
    assert(exported.includes('Zebra crossing ahead.'), 'E3: export contains new content');
    assert(!exported.includes('The quick brown fox'), 'E3: export does not contain old content');
    assertNoExternal(state, 'E3');
    console.log('E3 PASS');
  } finally {
    await context.close();
  }
}

async function e4(browser) {
  const { context, page, state } = await createPage(browser);
  try {
    await openTyping(page);
    await editButton(page).click();
    await editorTitle(page).waitFor();
    await page.locator('input').filter({ hasNot: page.locator('[type=file]') }).first().fill('Renamed title');
    await page.getByLabel('Description (optional)').fill('Updated description');
    await saveEditor(page);
    await page.waitForFunction(() => document.querySelector('h1')?.textContent?.includes('Renamed title'));
    assert((await page.locator('h1').innerText()).includes('Renamed title'), 'E4: title updated');
    await page.getByTestId('description-show').click();
    assert(await page.getByText('Updated description').isVisible(), 'E4: description updated');
    assert(state.puts.length === 1, 'E4: one PUT');
    assertNoExternal(state, 'E4');
    console.log('E4 PASS');
  } finally {
    await context.close();
  }
}

async function failedSnapshot(browser, stateMode = 'fail') {
  const created = await createPage(browser);
  created.state.sessionMode = stateMode;
  await openTyping(created.page);
  await typeText(created.page, 'The');
  await editButton(created.page).click();
  await editorTitle(created.page).waitFor();
  return created;
}

async function e5(browser) {
  {
    const { context, page, state } = await failedSnapshot(browser);
    try {
      await page.locator('#step1-content').fill('The quick brown fox jumps over the lazy dog!');
      assert(await page.locator('#step1-content').isEditable(), 'E5: editor usable after failed save');
      await page.locator('#step1-content').fill('The quick brown fox jumps over the lazy dog.');
      await closeEditor(page);
      await page.getByTestId('edit-snapshot-failed').waitFor();
      assert(await input(page).evaluate((el) => el.readOnly), 'E5: typing input read-only');
      state.sessionMode = 'success';
      await page.getByTestId('edit-snapshot-retry').click();
      await page.getByTestId('edit-snapshot-failed').waitFor({ state: 'hidden' });
      await page.getByText('Last session saved').waitFor();
      assert(state.sessionPosts.length === 2, `E5: POST count 2, got ${state.sessionPosts.length}`);
      assert(!(await input(page).evaluate((el) => el.readOnly)), 'E5: input editable after retry');
      await typeText(page, 'T');
      assert((await inputValue(page)) === 'T', 'E5: typing works after retry');
      assertNoExternal(state, 'E5 retry');
    } finally {
      await context.close();
    }
  }
  {
    const { context, page, state } = await failedSnapshot(browser);
    try {
      await closeEditor(page);
      await page.getByTestId('edit-snapshot-failed').waitFor();
      await page.getByTestId('edit-snapshot-discard').click();
      await page.getByTestId('edit-snapshot-failed').waitFor({ state: 'hidden' });
      assert(!(await input(page).evaluate((el) => el.readOnly)), 'E5: input editable after discard');
      await typeText(page, 'T');
      assert((await inputValue(page)) === 'T', 'E5: typing works after discard');
      assert(state.sessionPosts.length === 1, 'E5: discard sends no extra POST');
      assertNoExternal(state, 'E5 discard');
    } finally {
      await context.close();
    }
  }
  console.log('E5 PASS');
}

async function e6(browser) {
  const { context, page, state } = await failedSnapshot(browser);
  try {
    await closeEditor(page);
    await page.getByTestId('edit-snapshot-failed').waitFor();
    state.sessionMode = 'delay';
    state.sessionDelayMs = 1500;
    state.maxSessionInFlight = 0;
    await page.getByTestId('edit-snapshot-retry').evaluate((el) => {
      el.click();
      el.click();
    });
    await page.waitForTimeout(300);
    assert(state.sessionInFlight <= 1, `E6: in flight ${state.sessionInFlight}`);
    await page.getByText('Last session saved').waitFor({ timeout: 5000 });
    assert(state.maxSessionInFlight === 1, `E6: max concurrent requests ${state.maxSessionInFlight}`);
    assert(state.sessionPosts.length === 2, `E6: initial + one retry, got ${state.sessionPosts.length}`);
    assertNoExternal(state, 'E6');
    console.log('E6 PASS');
  } finally {
    await context.close();
  }
}

async function e7(browser) {
  const { context, page, state } = await failedSnapshot(browser);
  try {
    await closeEditor(page);
    await page.getByTestId('edit-snapshot-failed').waitFor();
    await page.getByRole('link', { name: '← Back' }).click();
    await page.getByRole('heading', { name: 'Leave typing page?' }).waitFor();
    state.sessionMode = 'success';
    await page.getByRole('button', { name: 'Save and leave' }).click();
    await page.waitForURL((url) => !url.pathname.endsWith('/type'));
    assert(state.sessionPosts.length === 2, `E7: two POSTs, got ${state.sessionPosts.length}`);
    assert(
      JSON.stringify(state.sessionPosts[1]) === JSON.stringify(state.sessionPosts[0]),
      'E7: Save and leave submitted the original snapshot',
    );
    assertNoExternal(state, 'E7');
    console.log('E7 PASS');
  } finally {
    await context.close();
  }
}

async function e8(browser) {
  const { context, page, state, releaseHeld } = await createPage(browser);
  try {
    state.sessionMode = 'hold';
    await openTyping(page, courseId, true);
    await page.evaluate(() => window.__phase6Timer?.armTimed(30));
    await typeText(page, 'The');
    await editButton(page).click();
    await editorTitle(page).waitFor();
    const remainingAtClick = await readRemaining(page);
    await closeEditor(page);
    await page.getByTestId('edit-snapshot-saving').waitFor();
    assert(await input(page).evaluate((el) => el.readOnly), 'E8: input read-only while saving');
    await input(page).focus();
    await page.keyboard.type('abc');
    await page.evaluate(() => {
      const el = document.querySelector('[data-testid="typing-input"]');
      const dt = new DataTransfer();
      dt.setData('text', 'pasted');
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    });
    assert((await inputValue(page)) === '', 'E8: keystrokes and paste not recorded');
    await page.clock.fastForward(60_000);
    assert(await readPaused(page), 'E8: countdown remains frozen');
    assert((await readRemaining(page)) === remainingAtClick, 'E8: remaining time unchanged');
    state.sessionMode = 'success';
    releaseHeld('success');
    await page.getByTestId('edit-snapshot-saving').waitFor({ state: 'hidden' });
    await page.getByText('Last session saved').waitFor();
    assert(!(await input(page).evaluate((el) => el.readOnly)), 'E8: input editable after save');
    await input(page).focus();
    await page.keyboard.type('T');
    assert((await inputValue(page)) === 'T', 'E8: first key recorded after save');
    assert(!(await readPaused(page)), 'E8: countdown resumed on first key');
    await page.clock.fastForward(3000);
    const after = await readRemaining(page);
    assert(after < remainingAtClick && after >= remainingAtClick - 5, `E8: countdown continues from remaining (${remainingAtClick} -> ${after})`);
    assertNoExternal(state, 'E8');
    console.log('E8 PASS');
  } finally {
    await context.close();
  }
}

async function e9(browser) {
  const { context, page, state, releaseHeld } = await createPage(browser);
  try {
    state.sessionMode = 'hold';
    await openTyping(page);
    await typeText(page, 'The');
    await editButton(page).click();
    await editorTitle(page).waitFor();
    await page.locator('#step1-content').focus();
    releaseHeld('success');
    await page.getByText('Last session saved').waitFor();
    assert(await focusIsInEditor(page), 'E9: focus stays inside editor');
    assert(!(await focusIsTypingInput(page)), 'E9: focus not moved to typing input');
    assertNoExternal(state, 'E9');
    console.log('E9 PASS');
  } finally {
    await context.close();
  }
}

async function e10(browser) {
  const { context, page, state } = await createPage(browser);
  try {
    await openTyping(page, courseId, true);
    await page.evaluate(() => window.__phase6Timer?.armTimed(30));
    await typeText(page, 'The');
    await page.clock.runFor(3000);
    await editButton(page).click();
    await editorTitle(page).waitFor();
    const atClick = await readRemaining(page);
    await page.clock.fastForward(10 * 60 * 1000);
    assert(!(await page.getByRole('dialog', { name: "Time's up" }).isVisible().catch(() => false)), 'E10: no timer-end dialog');
    await closeEditor(page);
    assert((await readRemaining(page)) === atClick, `E10: remaining unchanged (${atClick} -> ${await readRemaining(page)})`);
    assert(await page.getByTestId('pause-hint').isVisible(), 'E10: paused hint shown');
    assert((await page.getByTestId('session-timer-strip').innerText()).includes('Paused'), 'E10: strip shows Paused');
    await input(page).focus();
    await page.keyboard.type('T');
    assert(!(await readPaused(page)), 'E10: resumed after key');
    await page.clock.fastForward(2000);
    const after = await readRemaining(page);
    assert(after < atClick && after >= atClick - 4, `E10: continues from remaining (${atClick} -> ${after})`);
    assert(!(await page.getByRole('dialog', { name: "Time's up" }).isVisible().catch(() => false)), 'E10: no timer-end dialog after close');
    assertNoExternal(state, 'E10');
    console.log(`E10 PASS (remaining ${atClick})`);
  } finally {
    await context.close();
  }
}

async function e11(browser) {
  const { context, page, state } = await createPage(browser);
  try {
    await openTyping(page, courseId, true);
    await page.evaluate(() => window.__phase6Timer?.armTimed(30));
    await typeText(page, 'The');
    await page.clock.runFor(3000);
    await page.getByTestId('pause-session').click();
    const paused = await readRemaining(page);
    await page.clock.fastForward(5 * 60 * 1000);
    await editButton(page).click();
    await editorTitle(page).waitFor();
    await page.clock.fastForward(10 * 60 * 1000);
    await closeEditor(page);
    assert((await readRemaining(page)) === paused, `E11: remaining unchanged (${paused} -> ${await readRemaining(page)})`);
    assert(await page.getByTestId('pause-hint').isVisible(), 'E11: paused hint shown');
    await input(page).focus();
    await page.keyboard.type('T');
    await page.clock.fastForward(2000);
    const after = await readRemaining(page);
    assert(after < paused && after >= paused - 4, `E11: continues from remaining (${paused} -> ${after})`);
    assertNoExternal(state, 'E11');
    console.log(`E11 PASS (remaining ${paused})`);
  } finally {
    await context.close();
  }
}

async function e12(browser) {
  const { context, page, state } = await createPage(browser);
  try {
    await openTyping(page, courseId, true);
    await page.evaluate(() => window.__phase6Timer?.armTimed(30));
    await editButton(page).click();
    await editorTitle(page).waitFor();
    await closeEditor(page);
    assert((await page.getByTestId('session-timer-strip').innerText()).includes('Start typing to begin'), 'E12: countdown still armed');
    await input(page).focus();
    await page.keyboard.type('T');
    const remaining = await readRemaining(page);
    assert(remaining === 1800 || remaining === 1799, `E12: starts from full duration, got ${remaining}`);
    assertNoExternal(state, 'E12');
    console.log(`E12 PASS (remaining ${remaining})`);
  } finally {
    await context.close();
  }
}

async function e13(browser) {
  const { context, page, state } = await createPage(browser);
  try {
    await openTyping(page);
    await page.getByTestId('any-key-mode').click();
    assert((await page.getByTestId('any-key-mode').getAttribute('aria-checked')) === 'true', 'E13: any-key on');
    await typeText(page, 'zzz');
    await editButton(page).click();
    await editorTitle(page).waitFor();
    assert(state.sessionPosts.length === 1, 'E13: snapshot sent');
    assert(state.sessionPosts[0].usedAnyKey === true, 'E13: snapshot usedAnyKey true');
    await closeEditor(page);
    assert((await page.getByTestId('any-key-mode').getAttribute('aria-checked')) === 'true', 'E13: any-key still on');
    assertNoExternal(state, 'E13');
    console.log('E13 PASS');
  } finally {
    await context.close();
  }
}

async function e14(browser) {
  {
    const { context, page, state, releaseHeld } = await createPage(browser);
    try {
      await openTyping(page);
      await typeText(page, 'The');
      state.sessionMode = 'hold';
      await page.getByRole('button', { name: 'Save session' }).click();
      await page.waitForFunction(() => document.querySelector('[data-testid="edit-course-button"]')?.disabled === true);
      assert(await editButton(page).isDisabled(), 'E14: disabled while manual save pending');
      releaseHeld('success');
      await page.getByText('Last session saved').waitFor();
      assert(!(await editButton(page).isDisabled()), 'E14: enabled after save');
      assertNoExternal(state, 'E14 save');
    } finally {
      await context.close();
    }
  }
  {
    const { context, page, state } = await createPage(browser);
    try {
      await openTyping(page);
      await page.evaluate(() => window.__phase6Timer?.armTimed(10));
      await typeText(page, 'T');
      await page.evaluate(() => window.__phase6Timer?.expireNow());
      await page.getByRole('dialog', { name: "Time's up" }).waitFor();
      assert(await editButton(page).isDisabled(), 'E14: disabled while timer-end dialog open');
      assertNoExternal(state, 'E14 timer');
    } finally {
      await context.close();
    }
  }
  console.log('E14 PASS');
}

async function e15(browser) {
  const { context, page, state } = await createPage(browser);
  try {
    await openTyping(page);
    await typeText(page, 'The');
    await input(page).evaluate((el) => {
      el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    });
    await editButton(page).evaluate((el) => el.click());
    await page.waitForTimeout(300);
    assert(!(await editorTitle(page).isVisible().catch(() => false)), 'E15: editor not opened during composition');
    assert(state.sessionPosts.length === 0, 'E15: no snapshot saved during composition');
    assert((await inputValue(page)) === 'The', 'E15: progress kept');
    await input(page).evaluate((el) => {
      el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    });
    assertNoExternal(state, 'E15');
    console.log('E15 PASS');
  } finally {
    await context.close();
  }
}

async function e16(browser) {
  const { context, page, state } = await createPage(browser);
  try {
    await openTyping(page);
    await editButton(page).click();
    await editorTitle(page).waitFor();
    await input(page).evaluate((el) => el.focus());
    assert(await focusIsTypingInput(page), 'E16: typing input focused behind editor');
    await page.keyboard.type('hello');
    assert((await inputValue(page)) === '', 'E16: no input recorded');
    assert(await editorTitle(page).isVisible(), 'E16: editor still open');
    assertNoExternal(state, 'E16');
    console.log('E16 PASS');
  } finally {
    await context.close();
  }
}

async function addGuestCourse(page, course) {
  await page.evaluate((c) => {
    const key = 'echotype-guest-courses';
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : { version: 1, catalogVersion: 0, categories: [], courses: [] };
    const ts = new Date().toISOString();
    parsed.courses = (parsed.courses ?? []).filter((x) => x.id !== c.id);
    parsed.courses.push({
      id: c.id,
      title: c.title,
      content: c.content,
      mode: 'SHORT',
      categoryId: null,
      description: c.description ?? null,
      annotations: [],
      createdAt: ts,
      updatedAt: ts,
      isReadOnly: false,
      source: 'guest',
    });
    localStorage.setItem(key, JSON.stringify(parsed));
  }, course);
}

async function e17(browser) {
  const { context, page, state } = await createPage(browser, { authed: false });
  try {
    const guest = makeCourse({ id: 'guest-edit-course', title: 'Guest editable' });
    await page.goto(`${WEB}/courses/short`, { waitUntil: 'networkidle' });
    await addGuestCourse(page, guest);
    await openTyping(page, guest.id, true);
    assert(await page.getByTestId('auth-login').isVisible(), 'E17: guest header');
    await page.evaluate(() => window.__phase6Timer?.armTimed(30));
    await typeText(page, 'The');
    await page.getByTestId('pause-session').click();
    const before = await inputValue(page);
    state.dialogAction = 'dismiss';
    await editButton(page).click();
    await page.waitForTimeout(200);
    assert(
      state.dialogs.some((d) => d.message === 'Editing this course will discard your current progress. Continue?'),
      'E17: confirm shown',
    );
    assert(!(await editorTitle(page).isVisible().catch(() => false)), 'E17: cancel keeps editor closed');
    assert((await inputValue(page)) === before, 'E17: cancel keeps progress');
    assert(await readPaused(page), 'E17: cancel keeps pause state');

    state.dialogAction = 'accept';
    await editButton(page).click();
    await editorTitle(page).waitFor();
    assert((await inputValue(page)) === '', 'E17: confirm clears progress');
    assert(await readPaused(page), 'E17: countdown frozen after confirm');
    assert(state.sessionPosts.length === 0, 'E17: guest sends no session POST');
    assertNoExternal(state, 'E17');
    console.log('E17 PASS');
  } finally {
    await context.close();
  }
}

async function e18(browser) {
  const { context, page, state } = await createPage(browser, { authed: false });
  try {
    const guest = makeCourse({ id: 'guest-edit-course', title: 'Guest editable' });
    await page.goto(`${WEB}/courses/short`, { waitUntil: 'networkidle' });
    await addGuestCourse(page, guest);
    await openTyping(page, guest.id);
    await editButton(page).click();
    await editorTitle(page).waitFor();
    assert(state.dialogs.length === 0, 'E18: no confirm without progress');
    assertNoExternal(state, 'E18');
    console.log('E18 PASS');
  } finally {
    await context.close();
  }
}

async function e19(browser) {
  const { context, page, state } = await createPage(browser, { authed: false });
  try {
    await openTyping(page, READONLY_GUEST_ID);
    assert((await editButton(page).count()) === 0, 'E19: read-only sample has no Edit button');

    const guest = makeCourse({ id: 'guest-edit-course', title: 'Guest editable' });
    await page.goto(`${WEB}/courses/short`, { waitUntil: 'networkidle' });
    await addGuestCourse(page, guest);
    await page.reload({ waitUntil: 'networkidle' });
    const card = page.locator('li').filter({ hasText: 'Guest editable' });
    assert(await card.getByRole('button', { name: 'Edit', exact: true }).isVisible(), 'E19: Short list card still shows Edit');

    await openTyping(page, guest.id);
    assert(await editButton(page).isVisible(), 'E19: guest editable course shows Edit button');
    await editButton(page).click();
    await editorTitle(page).waitFor();
    await page.locator('#step1-content').fill('Guest updated content here.');
    await saveEditor(page);
    await page.waitForFunction(() =>
      document.querySelector('[data-testid="typing-passage-scroll"]')?.textContent?.includes('Guest updated content here.'),
    );
    assert((await passageText(page)).includes('Guest updated content here.'), 'E19: guest content updated immediately');
    assertNoExternal(state, 'E19');
    console.log('E19 PASS');
  } finally {
    await context.close();
  }
}

const STYLE_PROPS = [
  'fontSize',
  'fontWeight',
  'fontFamily',
  'color',
  'textDecorationLine',
  'textDecorationStyle',
  'textDecorationColor',
  'textUnderlineOffset',
  'cursor',
];

async function baselines(page) {
  return page.evaluate(() => {
    function baselineOf(el, textNode) {
      const marker = document.createElement('span');
      marker.style.display = 'inline-block';
      marker.style.width = '0';
      marker.style.height = '0';
      marker.style.overflow = 'hidden';
      marker.style.verticalAlign = 'baseline';
      if (textNode && textNode.nextSibling) textNode.parentNode.insertBefore(marker, textNode.nextSibling);
      else el.appendChild(marker);
      const top = marker.getBoundingClientRect().top;
      marker.remove();
      return top;
    }
    const h1 = document.querySelector('h1');
    const btn = document.querySelector('[data-testid="edit-course-button"]');
    const titleText = [...h1.childNodes].find((n) => n.nodeType === Node.TEXT_NODE);
    const btnText = [...btn.childNodes].find((n) => n.nodeType === Node.TEXT_NODE);
    return {
      title: baselineOf(h1, titleText),
      button: baselineOf(btn, btnText),
    };
  });
}

async function heightsWithoutLink(page) {
  return page.evaluate(() => {
    const btn = document.querySelector('[data-testid="edit-course-button"]');
    const h1 = document.querySelector('h1');
    const row = h1.parentElement;
    const previousDisplay = btn.style.display;
    btn.style.display = 'none';
    const heights = {
      h1: h1.getBoundingClientRect().height,
      row: row.getBoundingClientRect().height,
    };
    btn.style.display = previousDisplay;
    return heights;
  });
}

async function computed(locator) {
  return locator.evaluate((el, props) => {
    const cs = getComputedStyle(el);
    const out = {};
    for (const p of props) out[p] = cs[p];
    return out;
  }, STYLE_PROPS);
}

async function checkEditButtonLayout(browser, { title, width, scheme, label, requireSameLine }) {
  const { context, page, state } = await createPage(browser, {
    viewport: { width, height: 900 },
    course: makeCourse({ title }),
    colorScheme: scheme,
  });
  try {
        await openTyping(page);
        const headingName = await page.locator('h1').evaluate((el) => el.textContent);
        assert(headingName === title, `${label}: h1 text is only the title, got ${JSON.stringify(headingName)}`);
        assert(
          await page.locator('h1 [data-testid="edit-course-button"]').count() === 0,
          `${label}: edit button is outside h1`,
        );
        const layout = await page.evaluate(() => {
          const h1 = document.querySelector('h1');
          const btn = document.querySelector('[data-testid="edit-course-button"]');
          const textNode = [...h1.childNodes].find((n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim());
          const range = document.createRange();
          const text = textNode.textContent;
          let end = text.length;
          while (end > 0 && /\s/.test(text[end - 1])) end--;
          range.setStart(textNode, end - 1);
          range.setEnd(textNode, end);
          const last = range.getBoundingClientRect();
          const b = btn.getBoundingClientRect();
          const lineHeight = parseFloat(getComputedStyle(h1).lineHeight);
          const row = h1.parentElement;
          return {
            lastRight: last.right,
            lastTop: last.top,
            lastBottom: last.bottom,
            btnLeft: b.left,
            btnTop: b.top,
            btnBottom: b.bottom,
            h1Left: h1.getBoundingClientRect().left,
            h1Height: h1.getBoundingClientRect().height,
            rowHeight: row.getBoundingClientRect().height,
            rowLineHeight: parseFloat(getComputedStyle(row).lineHeight),
            lineHeight,
          };
        });
        const sameLine = layout.btnTop < layout.lastBottom && layout.btnBottom > layout.lastTop;
        const nextLine = layout.btnTop >= layout.lastBottom - 2;
        if (requireSameLine) {
          assert(sameLine, `${label}: button is on the same line as the title`);
        } else {
          assert(sameLine || nextLine, `${label}: button on last line or next line`);
        }
        const gap = layout.btnLeft - layout.lastRight;
        if (sameLine) {
          assert(gap >= 8 && gap <= 16, `${label}: gap after last character ${gap}px, expected 8–16px`);
        } else {
          const leftDiff = Math.abs(layout.btnLeft - layout.h1Left);
          layout.leftDiff = leftDiff;
          assert(leftDiff <= 1, `${label}: wrapped link left edge differs from h1 left edge by ${leftDiff.toFixed(2)}px`);
        }
        const editStyle = await computed(editButton(page));
        const exportStyle = await computed(page.getByTestId('txt-export-button'));
        for (const prop of STYLE_PROPS) {
          assert(
            editStyle[prop] === exportStyle[prop],
            `${label}: ${prop} differs: edit=${editStyle[prop]} export=${exportStyle[prop]}`,
          );
        }

        await editButton(page).hover();
        const editHover = (await computed(editButton(page))).color;
        await page.getByTestId('txt-export-button').hover();
        const exportHover = (await computed(page.getByTestId('txt-export-button'))).color;
        assert(editHover === exportHover, `${label}: hover color differs: edit=${editHover} export=${exportHover}`);
        await page.mouse.move(0, 0);

        const withoutLink = await heightsWithoutLink(page);
        assert(
          Math.abs(layout.h1Height - withoutLink.h1) < 0.5,
          `${label}: h1 height with link ${layout.h1Height}px differs from hidden link ${withoutLink.h1}px`,
        );
        layout.rowHeightWithout = withoutLink.row;
        layout.h1HeightWithout = withoutLink.h1;

        assert(await editButton(page).isVisible(), `${label}: edit link is visible after restoring display`);
        await editButton(page).click({ trial: true });

        if (sameLine) {
          const base = await baselines(page);
          const diff = Math.abs(base.title - base.button);
          assert(diff <= 2, `${label}: baseline difference ${diff.toFixed(2)}px exceeds 2px`);
          assert(
            Math.abs(layout.rowHeight - withoutLink.row) < 0.5,
            `${label}: outer container height with link ${layout.rowHeight}px differs from hidden link ${withoutLink.row}px`,
          );
          layout.baselineDiff = diff;
        } else {
          assert(Number.isFinite(layout.rowLineHeight), `${label}: outer container line-height is ${layout.rowLineHeight}`);
          const increase = layout.rowHeight - withoutLink.row;
          layout.heightIncrease = increase;
          assert(
            increase <= layout.rowLineHeight,
            `${label}: outer container height increased by ${increase.toFixed(2)}px, more than its line-height ${layout.rowLineHeight}px`,
          );
        }

        assert((await editButton(page).evaluate((el) => el.tagName)) === 'BUTTON', `${label}: edit control is a button`);

        const shot = path.join(SHOT_DIR, `${label}.png`);
        await page.mouse.move(0, 0);
        await page.screenshot({ path: shot, fullPage: true });

        await page.evaluate(() => window.__phase6Timer?.armTimed(10));
        await page.evaluate(() => window.__phase6Timer?.expireNow());
        await page.getByRole('dialog', { name: "Time's up" }).waitFor();
        assert(await editButton(page).isDisabled(), `${label}: edit disabled while timer-end dialog is open`);
        assert(await page.getByTestId('txt-export-button').isDisabled(), `${label}: export disabled while timer-end dialog is open`);
        const editDisabled = await computed(editButton(page));
        const exportDisabled = await computed(page.getByTestId('txt-export-button'));
        for (const prop of ['color', 'cursor', 'fontSize', 'textDecorationLine', 'textUnderlineOffset']) {
          assert(
            editDisabled[prop] === exportDisabled[prop],
            `${label}: disabled ${prop} differs: edit=${editDisabled[prop]} export=${exportDisabled[prop]}`,
          );
        }
        assert(editDisabled.cursor === 'not-allowed', `${label}: disabled cursor is not-allowed`);

        console.log(
          `${label}: ${sameLine ? 'same line' : 'next line'}, gap=${gap.toFixed(2)}px, leftDiff=${layout.leftDiff == null ? 'n/a' : layout.leftDiff.toFixed(2) + 'px'}, baselineDiff=${layout.baselineDiff == null ? 'n/a' : layout.baselineDiff.toFixed(2) + 'px'}, h1Height=${layout.h1Height.toFixed(2)}/${layout.h1HeightWithout.toFixed(2)}, rowHeight=${layout.rowHeight.toFixed(2)}/${layout.rowHeightWithout.toFixed(2)}, rowLineHeight=${layout.rowLineHeight}px, heightIncrease=${layout.heightIncrease == null ? 'n/a' : layout.heightIncrease.toFixed(2) + 'px'}, fontSize=${editStyle.fontSize}, disabledColor=${editDisabled.color}, screenshot=${shot}`,
        );
        assertNoExternal(state, label);
  } finally {
    await context.close();
  }
}

async function e20(browser) {
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  const longTitle = 'Long title '.repeat(20).slice(0, 200).trimEnd().padEnd(200, 'x');
  assert(longTitle.length === 200, 'E20: title length 200');
  for (const scheme of ['light', 'dark']) {
    for (const width of [390, 768, 1280]) {
      await checkEditButtonLayout(browser, {
        title: longTitle,
        width,
        scheme,
        label: `e20-${scheme}-${width}`,
        requireSameLine: false,
      });
    }
  }
  for (const scheme of ['light', 'dark']) {
    for (const width of [1280, 768]) {
      await checkEditButtonLayout(browser, {
        title: '3层结构',
        width,
        scheme,
        label: `e20-short-${scheme}-${width}`,
        requireSameLine: true,
      });
    }
  }
  console.log('E20 PASS');
}

async function e21(browser) {
  const { context, page, state } = await createPage(browser);
  try {
    await openTyping(page);

    // Manual Save
    await typeText(page, 'The');
    await page.getByRole('button', { name: 'Save session' }).click();
    await page.getByText('Last session saved').waitFor();
    assert(state.sessionPosts.length === 1, 'E21: manual save posted');
    assert((await inputValue(page)) === '', 'E21: manual save clears input');

    // Start over with confirmation
    await typeText(page, 'Th');
    state.dialogAction = 'dismiss';
    await page.getByRole('button', { name: 'Start over' }).click();
    assert((await inputValue(page)) === 'Th', 'E21: Start over cancel keeps input');
    state.dialogAction = 'accept';
    await page.getByRole('button', { name: 'Start over' }).click();
    assert((await inputValue(page)) === '', 'E21: Start over confirm clears input');
    assert(
      state.dialogs.some((d) => d.message === 'Discard this session and start from scratch?'),
      'E21: Start over confirmation',
    );

    // Any-key boundary save
    await typeText(page, 'The');
    await page.getByTestId('any-key-mode').click();
    await page.waitForFunction(() => document.querySelector('[data-testid="typing-input"]').value === '');
    assert(state.sessionPosts.length === 2, `E21: Any-key toggle saved, posts=${state.sessionPosts.length}`);
    assert(state.sessionPosts[1].usedAnyKey === false, 'E21: boundary save uses previous mode');
    await page.getByTestId('any-key-mode').click();

    // Leave confirmation
    await typeText(page, 'The');
    await page.getByRole('link', { name: '← Back' }).click();
    await page.getByRole('heading', { name: 'Leave typing page?' }).waitFor();
    await page.getByRole('button', { name: 'Stay' }).click();
    assert(page.url().endsWith('/type'), 'E21: Stay remains on typing page');
    assert((await inputValue(page)) === 'The', 'E21: Stay keeps progress');

    // Timer-end dialog
    await page.evaluate(() => window.__phase6Timer?.armTimed(10));
    await page.evaluate(() => window.__phase6Timer?.expireNow());
    await page.getByRole('dialog', { name: "Time's up" }).waitFor();
    await page.getByRole('dialog', { name: "Time's up" }).getByRole('button', { name: "Don't save" }).click();
    await page.getByRole('dialog', { name: "Time's up" }).waitFor({ state: 'hidden' });
    assert((await inputValue(page)) === '', 'E21: timer-end discard clears input');
    assertNoExternal(state, 'E21');
    console.log('E21 PASS');
  } finally {
    await context.close();
  }
}

async function e22(browser) {
  const { context, page, state } = await createPage(browser, {
    course: makeCourse({ id: 'e22-repro-course', title: 'E22 reproduction', description: null }),
  });
  try {
    state.course.id = 'e22-repro-course';
    await openTyping(page, 'e22-repro-course', true);
    assert(await page.getByTestId('auth-logout').isVisible(), 'E22: simulated signed-in header shows Log out');

    await page.evaluate(() => window.__phase6Timer?.armTimed(30));
    await typeText(page, 'The');
    await page.clock.runFor(3000);

    await page.getByTestId('pause-session').click();
    const pausedRemaining = await readRemaining(page);
    assert(await readPaused(page), 'E22: paused after manual pause');
    console.log(`E22 after manual pause: remaining=${pausedRemaining}`);

    await page.clock.fastForward(5 * 60 * 1000);
    const duringPause = await readRemaining(page);
    console.log(`E22 after +5 min while paused: remaining=${duringPause}`);
    assert(duringPause === pausedRemaining, 'E22: remaining time stays frozen while paused');

    await page.getByRole('button', { name: 'Save session' }).click();
    await page.getByText('Last session saved').waitFor({ timeout: 5000 });
    assert(state.sessionPosts.length === 1, `E22: one POST /sessions, got ${state.sessionPosts.length}`);

    await page.clock.runFor(1500);
    const afterSave = await readRemaining(page);
    const strip = await page.getByTestId('session-timer-strip').innerText();
    console.log(`E22 1.5s after save: remaining=${afterSave} paused=${await readPaused(page)} strip=${JSON.stringify(strip)}`);

    const drop = duringPause - afterSave;
    assert(
      afterSave != null && drop >= 0 && drop <= 3,
      `E22: remaining time should continue from ${duringPause}s after save, got ${afterSave}s (drop ${drop}s)`,
    );
    assert(!(await readPaused(page)), 'E22: pause cleared after save');

    await page.clock.fastForward(10_000);
    const afterAdvance = await readRemaining(page);
    const pausedAfterAdvance = await readPaused(page);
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

    assertNoExternal(state, 'E22');
    console.log('E22 PASS');
  } finally {
    await context.close();
  }
}

async function setTimerViaUi(page, minutes) {
  await page.getByTestId('session-timer-set').click();
  await page.getByRole('button', { name: `${minutes} min`, exact: true }).click();
  await page.getByTestId('session-timer-confirm').click();
  await page.getByText('Start typing to begin').waitFor();
}

async function expireTimerViaClock(page, minutes) {
  await page.clock.fastForward(minutes * 60 * 1000 + 1500);
  await page.getByRole('dialog', { name: "Time's up" }).waitFor();
}

async function dismissTimerEnd(page, choice) {
  const dialog = page.getByRole('dialog', { name: "Time's up" });
  await dialog.getByRole('button', { name: choice, exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
}

async function assertTimerButtonReturned(page, label) {
  await page.getByTestId('session-timer-set').waitFor({ state: 'visible' });
  assert(await page.getByTestId('session-timer-set').isVisible(), `${label}: session-timer-set visible`);
  assert(await page.getByRole('button', { name: 'Set session timer', exact: true }).isVisible(), `${label}: idle Set session timer button`);
}

async function e23(browser) {
  const { context, page, state } = await createPage(browser);
  try {
    await openTyping(page, courseId, true);
    await setTimerViaUi(page, 10);
    await typeText(page, 'The');
    await expireTimerViaClock(page, 10);
    await dismissTimerEnd(page, 'Save session');
    await assertTimerButtonReturned(page, 'E23');
    assert(state.sessionPosts.length === 1, `E23: Save session posted once, got ${state.sessionPosts.length}`);

    await setTimerViaUi(page, 10);
    await typeText(page, 'T');
    const remaining = await readRemaining(page);
    const strip = await page.getByTestId('session-timer-strip').innerText();
    assert(remaining === 600 || remaining === 599, `E23: second countdown starts from 10:00, remaining=${remaining}`);
    assert(/10:00 left|9:59 left/.test(strip), `E23: displayed countdown starts from 10:00, strip=${JSON.stringify(strip)}`);
    assertNoExternal(state, 'E23');
    console.log(`E23 PASS (second countdown remaining=${remaining})`);
  } finally {
    await context.close();
  }
}

async function e24(browser) {
  const { context, page, state } = await createPage(browser);
  try {
    await openTyping(page, courseId, true);
    await setTimerViaUi(page, 10);
    await typeText(page, 'The');
    await expireTimerViaClock(page, 10);
    const postsBefore = state.sessionPosts.length;
    await dismissTimerEnd(page, "Don't save");
    await assertTimerButtonReturned(page, 'E24');
    assert(
      state.sessionPosts.length === postsBefore,
      `E24: Don't save added no POST /sessions (${postsBefore} -> ${state.sessionPosts.length})`,
    );
    assert(state.sessionPosts.length === 0, `E24: no POST /sessions, got ${state.sessionPosts.length}`);
    assertNoExternal(state, 'E24');
    console.log('E24 PASS');
  } finally {
    await context.close();
  }
}

async function e25(browser) {
  const { context, page, state } = await createPage(browser);
  try {
    await openTyping(page, courseId, true);
    await page.getByTestId('session-timer-hide').click();
    await page.getByTestId('session-timer-show').waitFor();
    assert(
      (await page.evaluate(() => localStorage.getItem('echotype-session-timer-hidden'))) === '1',
      'E25: Hide stores the hidden preference',
    );
    await page.getByTestId('session-timer-show').click();
    await setTimerViaUi(page, 10);
    await typeText(page, 'The');
    await expireTimerViaClock(page, 10);
    await dismissTimerEnd(page, "Don't save");
    await assertTimerButtonReturned(page, 'E25');
    assert((await page.getByTestId('session-timer-show').count()) === 0, 'E25: collapsed control is not shown');
    const hidden = await page.evaluate(() => localStorage.getItem('echotype-session-timer-hidden'));
    assert(hidden === null || hidden !== '1', `E25: hidden preference cleared, got ${JSON.stringify(hidden)}`);
    assertNoExternal(state, 'E25');
    console.log(`E25 PASS (hidden preference=${JSON.stringify(hidden)})`);
  } finally {
    await context.close();
  }
}

async function selectedPreset(page) {
  return page.evaluate(() => {
    const buttons = [...document.querySelectorAll('[data-testid="session-timer-strip"] button')];
    const selected = buttons.find((b) => b.className.includes('bg-slate-900') && /min|h/.test(b.textContent ?? ''));
    return selected?.textContent?.trim() ?? null;
  });
}

async function e26(browser) {
  const { context, page, state } = await createPage(browser);
  try {
    await openTyping(page, courseId, true);
    await setTimerViaUi(page, 45);
    await typeText(page, 'The');
    await expireTimerViaClock(page, 45);
    await dismissTimerEnd(page, "Don't save");
    await assertTimerButtonReturned(page, 'E26');
    await page.getByTestId('session-timer-set').click();
    await page.getByTestId('session-timer-confirm').waitFor();
    const selected = await selectedPreset(page);
    assert(selected === '45 min', `E26: previous duration 45 min stays selected, got ${JSON.stringify(selected)}`);
    assertNoExternal(state, 'E26');
    console.log(`E26 PASS (selected=${selected})`);
  } finally {
    await context.close();
  }
}

async function e27(browser) {
  const { context, page, state } = await createPage(browser);
  try {
    await openTyping(page, courseId, true);
    await setTimerViaUi(page, 45);
    await typeText(page, 'The');
    await expireTimerViaClock(page, 45);
    await dismissTimerEnd(page, "Don't save");
    await assertTimerButtonReturned(page, 'E27');
    await page.getByRole('button', { name: 'Start over', exact: true }).click();
    await assertTimerButtonReturned(page, 'E27 after Start over');
    await page.getByTestId('session-timer-set').click();
    await page.getByTestId('session-timer-confirm').waitFor();
    const selected = await selectedPreset(page);
    assert(selected === '30 min', `E27: Start over resets default to 30 min, got ${JSON.stringify(selected)}`);
    assertNoExternal(state, 'E27');
    console.log(`E27 PASS (selected=${selected})`);
  } finally {
    await context.close();
  }
}

async function e28(browser) {
  const { context, page, state } = await createPage(browser, { authed: false });
  try {
    const guest = makeCourse({ id: 'guest-edit-course', title: 'Guest editable' });
    await page.goto(`${WEB}/courses/short`, { waitUntil: 'networkidle' });
    await addGuestCourse(page, guest);
    await openTyping(page, guest.id, true);
    assert(await page.getByTestId('auth-login').isVisible(), 'E28: guest header');
    await setTimerViaUi(page, 10);
    await typeText(page, 'The');
    await expireTimerViaClock(page, 10);
    await dismissTimerEnd(page, "Don't save");
    await assertTimerButtonReturned(page, 'E28');
    assert(state.sessionPosts.length === 0, 'E28: guest sends no session POST');
    assertNoExternal(state, 'E28');
    console.log('E28 PASS');
  } finally {
    await context.close();
  }
}

async function leaveDialogText(page) {
  const dialog = page.getByRole('dialog', { name: 'Leave typing page?' });
  await dialog.waitFor();
  return (await dialog.innerText()).replace(/\s+/g, ' ');
}

async function e29(browser) {
  {
    const { context, page, state } = await createPage(browser);
    try {
      await openTyping(page);
      await typeText(page, 'The');
      await page.getByRole('link', { name: '← Back' }).click();
      const text = await leaveDialogText(page);
      assert(
        text.includes('You have unsaved typing progress.'),
        `E29a: original progress copy, got ${JSON.stringify(text)}`,
      );
      assert(
        !text.includes("Your session from before editing hasn't been saved."),
        'E29a: snapshot copy is not shown for current progress',
      );
      await page.getByRole('button', { name: 'Stay' }).click();
      assertNoExternal(state, 'E29a');
      console.log('E29a PASS');
    } finally {
      await context.close();
    }
  }
  {
    const { context, page, state } = await failedSnapshot(browser);
    try {
      await closeEditor(page);
      await page.getByTestId('edit-snapshot-failed').waitFor();
      await page.getByRole('link', { name: '← Back' }).click();
      const text = await leaveDialogText(page);
      assert(
        text.includes("Your session from before editing hasn't been saved."),
        `E29b: snapshot copy, got ${JSON.stringify(text)}`,
      );
      assert(
        text.includes("Your session from before editing hasn't been saved. Course statistics update only when you save a session."),
        `E29b: full snapshot copy, got ${JSON.stringify(text)}`,
      );
      assert(!text.includes('You have unsaved typing progress.'), 'E29b: original progress copy is not shown');
      await page.getByRole('button', { name: 'Stay' }).click();
      assertNoExternal(state, 'E29b');
      console.log('E29b PASS');
    } finally {
      await context.close();
    }
  }
  console.log('E29 PASS');
}

async function e30(browser) {
  const { context, page, state } = await createPage(browser);
  try {
    await openTyping(page, courseId, true);
    await setTimerViaUi(page, 10);
    await typeText(page, 'The');
    await expireTimerViaClock(page, 10);
    await dismissTimerEnd(page, "Don't save");
    await assertTimerButtonReturned(page, 'E30');

    await editButton(page).click();
    await editorTitle(page).waitFor();
    await closeEditor(page);
    const pauseHint = await page.getByTestId('pause-hint').isVisible().catch(() => false);
    assert(!pauseHint, 'E30: no "Paused — type to resume" after closing Edit');
    assert(!(await readPaused(page)), 'E30: countdown is not paused');
    await assertTimerButtonReturned(page, 'E30 after Edit');
    assert((await page.getByTestId('session-timer-strip').count()) === 0, 'E30: timer stays in the unset state');
    assertNoExternal(state, 'E30');
    console.log('E30 PASS');
  } finally {
    await context.close();
  }
}

async function iconMetrics(container) {
  return container.evaluate((root) => {
    const icons = [...root.querySelectorAll('svg[aria-hidden="true"]')];
    const svg = icons[0];
    if (!svg) return { count: icons.length };
    const iconRect = svg.getBoundingClientRect();
    const textNodes = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      if (node.textContent.trim() && !svg.contains(node)) textNodes.push(node);
    }
    let textRect = null;
    if (textNodes.length > 0) {
      const range = document.createRange();
      range.setStart(textNodes[0], 0);
      const last = textNodes[textNodes.length - 1];
      range.setEnd(last, last.textContent.length);
      textRect = range.getBoundingClientRect();
    }
    const next = svg.nextElementSibling;
    const gap = textRect ? textRect.left - iconRect.right : null;
    const iconCenter = iconRect.top + iconRect.height / 2;
    const textCenter = textRect ? textRect.top + textRect.height / 2 : null;
    const iconColor = getComputedStyle(svg).color;
    const textColorSource = textNodes[0]?.parentElement ?? root;
    const row = root.closest('button, p') ?? root;
    return {
      count: icons.length,
      width: iconRect.width,
      height: iconRect.height,
      focusable: svg.getAttribute('focusable'),
      gap,
      centerDiff: textCenter == null ? null : Math.abs(iconCenter - textCenter),
      iconColor,
      textColor: getComputedStyle(textColorSource).color,
      containerColor: getComputedStyle(row).color,
      firstChildIsIcon: root.firstElementChild === svg || svg.parentElement === root && root.firstElementChild === svg,
      svgIsFirst: (() => {
        const first = [...root.childNodes].find((n) => n.nodeType === Node.ELEMENT_NODE || (n.nodeType === Node.TEXT_NODE && n.textContent.trim()));
        return first === svg;
      })(),
      text: root.textContent,
      nextTag: next?.tagName ?? null,
    };
  });
}

async function assertIcon(container, label, { checkTextColor = true } = {}) {
  const m = await iconMetrics(container);
  assert(m.count === 1, `${label}: exactly one svg[aria-hidden="true"], got ${m.count}`);
  assert(Math.abs(m.width - 18) < 0.5 && Math.abs(m.height - 18) < 0.5, `${label}: icon is 18px, got ${m.width}x${m.height}`);
  assert(m.focusable === 'false', `${label}: icon focusable=false, got ${m.focusable}`);
  assert(m.svgIsFirst, `${label}: icon is before the text`);
  assert(m.gap != null && Math.abs(m.gap - 6) <= 1, `${label}: gap between icon and text is 6px, got ${m.gap}`);
  assert(m.centerDiff != null && m.centerDiff <= 1, `${label}: icon and text vertical centers differ by <= 1px, got ${m.centerDiff}`);
  if (checkTextColor) {
    assert(m.iconColor === m.textColor, `${label}: icon color ${m.iconColor} matches text color ${m.textColor}`);
  }
  return m;
}

async function e31(browser) {
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  const shots = [];
  for (const scheme of ['light', 'dark']) {
    const { context, page, state } = await createPage(browser, { colorScheme: scheme });
    try {
      await openTyping(page, courseId, true);
      const dark = await page.evaluate(() => document.documentElement.classList.contains('dark'));
      assert(dark === (scheme === 'dark'), `E31 ${scheme}: document dark class is ${dark}`);

      const button = page.getByTestId('session-timer-set');
      const idle = await assertIcon(button, `E31 ${scheme} idle`);
      const name = await button.evaluate((el) => {
        // Accessible name from visible text, excluding aria-hidden descendants.
        const clone = el.cloneNode(true);
        clone.querySelectorAll('[aria-hidden="true"]').forEach((n) => n.remove());
        return clone.textContent.trim();
      });
      assert(
        (await page.getByRole('button', { name: 'Set session timer', exact: true }).count()) === 1,
        `E31 ${scheme}: accessible name is "Set session timer"`,
      );
      assert(name === 'Set session timer', `E31 ${scheme}: button text is "Set session timer", got ${JSON.stringify(name)}`);
      const height = await button.evaluate((el) => el.getBoundingClientRect().height);
      assert(Math.abs(height - 38) <= 0.5, `E31 ${scheme}: button height is 38px, got ${height}`);
      const buttonColor = await button.evaluate((el) => getComputedStyle(el).color);
      assert(idle.iconColor === buttonColor, `E31 ${scheme}: icon color ${idle.iconColor} matches button text color ${buttonColor}`);

      await page.getByTestId('session-timer-hide').click();
      const collapsed = page.getByTestId('session-timer-show');
      await collapsed.waitFor();
      assert((await collapsed.locator('svg').count()) === 0, `E31 ${scheme}: collapsed control has no icon`);
      await collapsed.click();

      const idleShot = path.join(SHOT_DIR, `e31-${scheme}-idle.png`);
      await page.getByTestId('session-timer-set').scrollIntoViewIfNeeded();
      await page.screenshot({ path: idleShot, fullPage: true });
      shots.push(idleShot);

      await page.getByTestId('session-timer-set').click();
      await page.getByRole('button', { name: '30 min', exact: true }).click();
      await page.getByTestId('session-timer-confirm').click();
      await page.getByText('Start typing to begin').waitFor();
      const armedLine = page.getByTestId('session-timer-strip').locator('p').first();
      // The duration label inside the armed line is darker than the line itself.
      // Compare the icon with the line color, which the icon inherits.
      const armed = await assertIcon(armedLine, `E31 ${scheme} armed`, { checkTextColor: false });
      const armedColor = await armedLine.evaluate((el) => getComputedStyle(el).color);
      assert(armed.iconColor === armedColor, `E31 ${scheme}: armed icon color ${armed.iconColor} matches line color ${armedColor}`);
      assert((await armedLine.innerText()).includes('30 min · Start typing to begin'), `E31 ${scheme}: armed line text`);
      const armedShot = path.join(SHOT_DIR, `e31-${scheme}-armed.png`);
      await page.screenshot({ path: armedShot, fullPage: true });
      shots.push(armedShot);

      await typeText(page, 'The');
      const runningLine = page.locator('[data-testid="session-timer-strip"] p[aria-live="polite"]');
      await runningLine.waitFor();
      const running = await assertIcon(runningLine, `E31 ${scheme} running`, { checkTextColor: false });
      const runningText = (await runningLine.innerText()).replace(/\s+/g, ' ').trim();
      const liveText = (await runningLine.evaluate((el) => el.textContent)).replace(/\s+/g, ' ').trim();
      assert(!runningText.includes('⏱') && !liveText.includes('⏱'), `E31 ${scheme}: running line no longer contains emoji, got ${JSON.stringify(liveText)}`);
      assert(/^\d{1,2}:\d{2} left$/.test(liveText), `E31 ${scheme}: aria-live text is "MM:SS left", got ${JSON.stringify(liveText)}`);
      const runningColor = await runningLine.evaluate((el) => getComputedStyle(el).color);
      assert(running.iconColor === runningColor, `E31 ${scheme}: running icon color ${running.iconColor} matches line color ${runningColor}`);
      const runningShot = path.join(SHOT_DIR, `e31-${scheme}-running.png`);
      await page.screenshot({ path: runningShot, fullPage: true });
      shots.push(runningShot);

      console.log(
        `E31 ${scheme}: idle height=${height.toFixed(2)} gap=${idle.gap.toFixed(2)} centerDiff=${idle.centerDiff.toFixed(2)} color=${idle.iconColor}; armed gap=${armed.gap.toFixed(2)} centerDiff=${armed.centerDiff.toFixed(2)}; running gap=${running.gap.toFixed(2)} centerDiff=${running.centerDiff.toFixed(2)} text=${JSON.stringify(liveText)}`,
      );
      assertNoExternal(state, `E31 ${scheme}`);
    } finally {
      await context.close();
    }
  }
  console.log(`E31 screenshots: ${shots.join(', ')}`);
  console.log('E31 PASS');
}

const scenarios = {
  E1: e1,
  E2: e2,
  E3: e3,
  E4: e4,
  E5: e5,
  E6: e6,
  E7: e7,
  E8: e8,
  E9: e9,
  E10: e10,
  E11: e11,
  E12: e12,
  E13: e13,
  E14: e14,
  E15: e15,
  E16: e16,
  E17: e17,
  E18: e18,
  E19: e19,
  E20: e20,
  E21: e21,
  E22: e22,
  E23: e23,
  E24: e24,
  E25: e25,
  E26: e26,
  E27: e27,
  E28: e28,
  E29: e29,
  E30: e30,
  E31: e31,
};

async function main() {
  const names = only ? only.split(',') : Object.keys(scenarios);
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
        console.error(`${name} FAIL: ${err instanceof Error ? err.stack : String(err)}`);
      }
    }
  } finally {
    await browser.close();
  }

  if (failures.length > 0) {
    console.error(`==== edit-entry probe FAIL (${failures.length}/${names.length}) ====`);
    for (const f of failures) console.error(`- ${f}`);
    process.exitCode = 1;
    return;
  }
  console.log(`==== edit-entry probe PASS (${names.join(', ')}) ====`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

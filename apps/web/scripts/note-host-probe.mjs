// Cross-line note host probe (local only; NOT wired into CI, ADR-0040).
//
// Prereq: web dev server on :5173. API requests are mocked. Requests to hosts
// other than the local dev server are aborted and recorded.
// Run all:  pnpm --filter @echotype/web probe:note-host
// Run one:  pnpm --filter @echotype/web probe:note-host -- --only N1
// Screenshots for N1, N4, N5: tmp/echotype-note-host/
//
// The expected host line is computed here from the per-character positions in
// annotated-mirror. This file does not import the product's host selection.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const WEB = process.env.WEB_URL ?? 'http://localhost:5173';
const WEB_ORIGIN = new URL(WEB).origin;
const courseId = 'note-host-course';
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const SHOT_DIR = path.join(REPO_ROOT, 'tmp', 'echotype-note-host');

const args = process.argv.slice(2);
const onlyIndex = args.indexOf('--only');
const only = onlyIndex >= 0 ? args[onlyIndex + 1] : null;

/** Same threshold as the specified rule: a mid-line first fragment at >= 90% of the next fragment stays. */
const SIMILAR_WIDTH_RATIO = 0.9;
const POPOVER_TOP_OFFSET = 4 + 1; // NOTE_POPOVER_PAD_Y_PX + NOTE_POPOVER_BORDER_PX (LN-001)

function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERT: ${msg}`);
}

function b64url(obj) {
  return Buffer.from(JSON.stringify(obj)).toString('base64url');
}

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

const HEARCOPY = `HearCopy is an Android app written in Kotlin, with Jetpack Compose for the screens. It records the sound other apps are playing, using Android's built-in API, and uses OpenAI's API for transcription. The user's own API key is encrypted on the phone with the Android Keystore. There's no server and no account.


A background service runs the capture session. When you tap the floating button, it starts keeping the audio, and when you tap again, it sends that clip to OpenAI's API.
The screens and the floating button only show the app's state and send commands to the service.
All of that state lives in one place, so everything on screen always shows the same status.
In short, the service does the work, the state holds the truth, and the screens just show it.


This app only works on Android: after some research, I found iPhone doesn't give apps a simple way to record what other apps are playing. So I went straight to native Kotlin, because almost everything here is Android platform work, like recording other apps' sound, a button floating over other apps, and a background service. And there's no server, because I built it mainly for my own use， and it's only released as an APK on GitHub: users bring their own key, so no server of mine holds anyone's key or audio, and it costs me nothing to run.


Right now it's mainly for my own use, so I'd keep it. If it gets real users, I'd add a small server to hold the OpenAI key and handle billing, because getting your own key is a real hurdle for normal users. For security, the key would live only on that server, never in the app.`;

const LONG_NOTE =
  '一个后台服务负责整个录音会话：点一下悬浮按钮开始保留声音，再点一下就把这段发给 OpenAI。界面和悬浮按钮自己不干活，只显示 App 的状态、给服务发指令。所有状态放在一个地方，只有一个函数能改它，所以按钮和主界面显示的永远一致。简单说：服务干活，状态记录事实，界面只负责显示。';
const IPHONE_NOTE = 'iPhone 没有简单的办法让 App 录其他 App 正在播放的声音';
const LIKE_NOTE = '比如录其他 App 的声音、浮在其他 App 上的按钮、后台服务';

function span(content, startText, endText) {
  const startIndex = content.indexOf(startText);
  assert(startIndex >= 0, `fixture start not found: ${startText}`);
  const endAt = content.indexOf(endText, startIndex);
  assert(endAt >= 0, `fixture end not found: ${endText}`);
  return { startIndex, endIndex: endAt + endText.length - 1 };
}

function annotation(content, id, startText, endText, noteText) {
  const { startIndex, endIndex } = span(content, startText, endText);
  return {
    id,
    startIndex,
    endIndex,
    noteText,
    anchoredText: content.slice(startIndex, endIndex + 1),
  };
}

const hearCopyAnnotations = [
  annotation(HEARCOPY, 'long', 'A background service runs the capture session.', 'the screens just show it.', LONG_NOTE),
  annotation(HEARCOPY, 'iphone', "I found iPhone doesn't give apps", 'what other apps are playing', IPHONE_NOTE),
  annotation(HEARCOPY, 'like', "like recording other apps' sound", 'and a background service.', LIKE_NOTE),
];

const VERSE = `The woods are lovely, dark and deep,
But I have promises to keep, and miles to go before I sleep,
And miles to go before I sleep.`;
const verseAnnotations = [
  annotation(
    VERSE,
    'verse',
    'The woods are lovely, dark and deep,',
    'and miles to go before I sleep,',
    'verse-note',
  ),
];

const BLANK = `Before the annotated passage there is some ordinary text ending with tail word

A following paragraph begins after the blank line and continues across the full width of the text column so that its first line is long enough to hold a note.
The paragraph keeps going on another line with more words for the annotation.`;
const blankAnnotations = [
  annotation(BLANK, 'blank', 'word', 'for the annotation.', 'blank-line-note'),
];

const SHORT_NEXT = `Some text leads into the annotated ending here
A short line
This third line is a complete long line that fills the available width of the column and gives the annotation much more room than the short line above it.`;
const shortNextAnnotations = [
  annotation(SHORT_NEXT, 'short-next', 'here', 'above it.', 'short-next-note'),
];

const stats = {
  totalDurationSec: 0,
  totalCompletedPasses: 0,
  sessionCount: 0,
  lastPracticedAt: null,
  avgWpm: null,
  avgAccuracy: null,
};

function makeCourse(content, annotations, title = 'HearCopy技术栈和architecture') {
  return {
    id: courseId,
    title,
    content,
    mode: 'ARTICLE',
    categoryId: null,
    categoryName: null,
    description: '',
    annotations,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    stats,
    lastPracticeHere: false,
  };
}

async function createPage(browser, { viewport, course }) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  const state = { course, externalRequests: [], requests: [] };

  await page.addInitScript((session) => {
    localStorage.setItem('echotype.auth.session', JSON.stringify(session));
  }, makeTestSession());

  page.on('dialog', async (dialog) => {
    await dialog.accept();
  });

  const json = (route, status, body) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

  await context.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== WEB_ORIGIN && url.protocol !== 'data:' && url.protocol !== 'blob:') {
      state.externalRequests.push(`${req.method()} ${req.url()}`);
      return route.abort('blockedbyclient');
    }
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const p = url.pathname;
    state.requests.push({ method: req.method(), path: p });

    if (req.method() === 'GET' && p === `/api/courses/${courseId}`) return json(route, 200, state.course);
    if (req.method() === 'GET' && p === '/api/courses') return json(route, 200, [state.course]);
    if (req.method() === 'GET' && p === '/api/categories') return json(route, 200, []);
    if (req.method() === 'GET' && p === '/api/courses/title-available') return json(route, 200, { available: true });
    if (req.method() === 'GET' && p === '/api/account') {
      return json(route, 200, {
        id: 'probe-user',
        email: 'probe@example.com',
        name: 'Probe',
        needsNicknameSetup: false,
        onboardingSeededAt: '2026-01-01T00:00:00.000Z',
      });
    }
    if (req.method() === 'POST' && p === '/api/sessions') {
      const body = req.postDataJSON() ?? {};
      return json(route, 201, {
        session: { id: 'session-probe', courseId, ...body },
        courseStats: stats,
      });
    }
    return json(route, 200, {});
  });

  return { context, page, state };
}

function assertNoExternal(state, name) {
  assert(state.externalRequests.length === 0, `${name}: external requests: ${state.externalRequests.join(', ')}`);
}

async function openTyping(page) {
  await page.goto(`${WEB}/courses/${courseId}/type`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="typing-input"]');
  await page.waitForSelector('[data-testid="annotated-mirror"] [data-idx]', { state: 'attached' });
  await page.evaluate(() => document.fonts?.ready);
  await page.waitForTimeout(250);
}

/**
 * Read rendered note positions and independently compute the expected host
 * from mirror character positions. Runs inside the page.
 */
async function inspect(page, annotations, scopeSelector = '[data-testid="annotated-text"]') {
  return page.evaluate(
    ({ annotations, scopeSelector, ratio }) => {
      const roots = [...document.querySelectorAll(scopeSelector)].filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && el.querySelector('[data-testid="annotated-mirror"]');
      });
      if (roots.length !== 1) {
        return { error: `expected one visible annotated-text in ${scopeSelector}, found ${roots.length}` };
      }
      const root = roots[0];
      const mirror = root.querySelector('[data-testid="annotated-mirror"]');
      const visible = root.querySelector('[data-testid="annotated-visible"]');
      const els = [...mirror.querySelectorAll('[data-idx]')];
      const origin = mirror.getBoundingClientRect().left;

      const lines = [];
      if (els.length > 0) {
        let start = 0;
        let top = els[0].offsetTop;
        for (let i = 1; i < els.length; i++) {
          if (els[i].offsetTop !== top) {
            lines.push([start, i - 1]);
            start = i;
            top = els[i].offsetTop;
          }
        }
        lines.push([start, els.length - 1]);
      }

      const rows = [...visible.children];
      const edgeLeft = els.map((el) => el.getBoundingClientRect().left - origin);
      const edgeRight = els.map((el) => el.getBoundingClientRect().right - origin);

      const results = annotations.map((a) => {
        const frags = [];
        lines.forEach(([ls, le], li) => {
          if (a.endIndex < ls || a.startIndex > le) return;
          const cs = Math.max(a.startIndex, ls);
          const ce = Math.min(a.endIndex, le);
          frags.push({
            lineIdx: li,
            startsAtLineStart: cs === ls,
            left: edgeLeft[cs] - edgeLeft[ls],
            width: edgeRight[ce] - edgeLeft[cs],
            text: els.slice(cs, ce + 1).map((el) => el.textContent).join(''),
          });
        });

        const first = frags[0];
        let next;
        for (let i = 1; i < frags.length; i++) {
          if (frags[i].width === 0) continue;
          next = frags[i];
          break;
        }
        let expected = first;
        let rule = '1';
        if (first && next) {
          if (first.startsAtLineStart) {
            expected = first;
            rule = '2';
          } else if (first.width >= ratio * next.width) {
            expected = first;
            rule = '3';
          } else {
            expected = next;
            rule = '4';
          }
        }

        const rendered = [];
        rows.forEach((row, li) => {
          for (const el of row.querySelectorAll('[title]')) {
            if (el.getAttribute('title') !== a.noteText) continue;
            const style = getComputedStyle(el);
            rendered.push({
              lineIdx: li,
              left: parseFloat(style.left),
              width: parseFloat(style.width),
            });
          }
        });

        const firstLine = first ? first.lineIdx : -1;
        return {
          id: a.id,
          noteText: a.noteText,
          fragmentCount: frags.length,
          fragments: frags.map((f) => ({
            lineIdx: f.lineIdx,
            relative: f.lineIdx - firstLine + 1,
            startsAtLineStart: f.startsAtLineStart,
            width: +f.width.toFixed(2),
            left: +f.left.toFixed(2),
            text: f.text,
          })),
          expectedLineIdx: expected ? expected.lineIdx : null,
          expectedRelative: expected ? expected.lineIdx - firstLine + 1 : null,
          expectedLeft: expected ? expected.left : null,
          expectedWidth: expected ? expected.width : null,
          rule,
          rendered: rendered.map((r) => ({
            ...r,
            relative: r.lineIdx - firstLine + 1,
          })),
        };
      });

      const newlineWidths = els
        .map((el, i) => ({ el, i }))
        .filter(({ el }) => el.textContent === '\n')
        .map(({ el, i }) => {
          const line = lines.findIndex(([s, e]) => i >= s && i <= e);
          const [ls, le] = lines[line] ?? [i, i];
          return {
            index: i,
            width: el.getBoundingClientRect().width,
            lineIdx: line,
            blankLine: ls === i && le === i,
          };
        });

      return {
        mirrorWidth: mirror.getBoundingClientRect().width,
        rowCount: rows.length,
        lineCount: lines.length,
        results,
        newlineWidths,
      };
    },
    { annotations, scopeSelector, ratio: SIMILAR_WIDTH_RATIO },
  );
}

function checkAgainstIndependent(info, label, { checkPosition = true } = {}) {
  assert(!info.error, `${label}: ${info.error}`);
  assert(info.rowCount === info.lineCount, `${label}: visible rows ${info.rowCount} != mirror lines ${info.lineCount}`);
  for (const r of info.results) {
    assert(
      r.rendered.length === 1,
      `${label}: note ${r.id} should appear exactly once, found ${r.rendered.length} at ${JSON.stringify(r.rendered)}`,
    );
    const actual = r.rendered[0];
    assert(
      actual.lineIdx === r.expectedLineIdx,
      `${label}: note ${r.id} is on visual line ${actual.lineIdx} (fragment ${actual.relative}), independent expectation is visual line ${r.expectedLineIdx} (fragment ${r.expectedRelative}, rule ${r.rule}); fragments=${JSON.stringify(r.fragments)}`,
    );
    if (checkPosition && r.fragmentCount > 0) {
      assert(
        Math.abs(actual.left - r.expectedLeft) <= 1,
        `${label}: note ${r.id} left ${actual.left} != fragment left ${r.expectedLeft}`,
      );
    }
  }
}

function describe(info) {
  return info.results
    .map((r) => `${r.id}: rendered fragment ${r.rendered.map((x) => x.relative).join('/') || 'none'}, expected fragment ${r.expectedRelative} (rule ${r.rule}), fragments ${r.fragmentCount}`)
    .join('; ');
}

async function screenshot(page, name) {
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  const file = path.join(SHOT_DIR, name);
  await page.screenshot({ path: file, fullPage: true });
  return file;
}

async function n1(browser) {
  const course = makeCourse(HEARCOPY, hearCopyAnnotations);
  const { context, page, state } = await createPage(browser, {
    viewport: { width: 1100, height: 1400 },
    course,
  });
  try {
    await openTyping(page);
    const info = await inspect(page, hearCopyAnnotations);
    assert(Math.abs(info.mirrorWidth - 832) < 0.5, `N1: text column width ${info.mirrorWidth}, expected 832`);
    checkAgainstIndependent(info, 'N1');
    const byId = Object.fromEntries(info.results.map((r) => [r.id, r]));
    assert(byId.long.rendered[0].relative === 1, `N1: long paragraph note on fragment ${byId.long.rendered[0].relative}, expected 1`);
    assert(byId.iphone.rendered[0].relative === 2, `N1: I found iPhone note on fragment ${byId.iphone.rendered[0].relative}, expected 2`);
    assert(byId.like.rendered[0].relative === 2, `N1: like recording note on fragment ${byId.like.rendered[0].relative}, expected 2`);
    assert(byId.iphone.fragmentCount > 1 && byId.like.fragmentCount > 1, 'N1: the two shorter annotations span more than one line');
    const file = await screenshot(page, 'n1-typing.png');
    assertNoExternal(state, 'N1');
    console.log(`N1 PASS column=${info.mirrorWidth}px; ${describe(info)}; screenshot=${file}`);
  } finally {
    await context.close();
  }
}

async function n2(browser) {
  const course = makeCourse(HEARCOPY, hearCopyAnnotations);
  const widths = [800, 640, 480];
  const summaries = [];
  for (const width of widths) {
    const { context, page, state } = await createPage(browser, {
      viewport: { width, height: 1600 },
      course,
    });
    try {
      await openTyping(page);
      const info = await inspect(page, hearCopyAnnotations);
      checkAgainstIndependent(info, `N2 viewport ${width}`);
      for (const r of info.results) {
        assert(r.fragmentCount > 1, `N2 viewport ${width}: ${r.id} should span multiple lines`);
      }
      assertNoExternal(state, `N2 viewport ${width}`);
      summaries.push(`${width}px column=${info.mirrorWidth.toFixed(0)} [${describe(info)}]`);
    } finally {
      await context.close();
    }
  }
  console.log(`N2 PASS ${summaries.join(' | ')}`);
}

async function placementSnapshot(page) {
  const info = await inspect(page, hearCopyAnnotations);
  return {
    info,
    key: JSON.stringify(
      info.results.map((r) => ({
        id: r.id,
        count: r.rendered.length,
        lines: r.rendered.map((x) => [x.lineIdx, x.relative, +x.left.toFixed(2)]),
      })),
    ),
  };
}

async function waitForColumnChange(page, previousWidth) {
  await page.waitForFunction(
    (prev) => {
      const mirror = document.querySelector('[data-testid="annotated-mirror"]');
      return mirror && Math.abs(mirror.getBoundingClientRect().width - prev) > 1;
    },
    previousWidth,
    { timeout: 5000 },
  );
  // ResizeObserver measurement is debounced by 100ms.
  await page.waitForTimeout(400);
}

async function n3(browser) {
  const course = makeCourse(HEARCOPY, hearCopyAnnotations);
  const { context, page, state } = await createPage(browser, {
    viewport: { width: 1100, height: 1400 },
    course,
  });
  try {
    await openTyping(page);
    const initial = await placementSnapshot(page);
    checkAgainstIndependent(initial.info, 'N3 initial');

    await page.setViewportSize({ width: 640, height: 1400 });
    await waitForColumnChange(page, initial.info.mirrorWidth);
    const narrow = await placementSnapshot(page);
    checkAgainstIndependent(narrow.info, 'N3 narrow');
    assert(narrow.info.mirrorWidth < initial.info.mirrorWidth, 'N3: column became narrower');

    await page.setViewportSize({ width: 1100, height: 1400 });
    await waitForColumnChange(page, narrow.info.mirrorWidth);
    const restored = await placementSnapshot(page);
    checkAgainstIndependent(restored.info, 'N3 restored');
    assert(
      restored.key === initial.key,
      `N3: placement after restoring width differs from initial\ninitial=${initial.key}\nrestored=${restored.key}`,
    );
    assertNoExternal(state, 'N3');
    console.log(
      `N3 PASS initial [${describe(initial.info)}]; narrow column=${narrow.info.mirrorWidth.toFixed(0)} [${describe(narrow.info)}]; restored matches initial`,
    );
  } finally {
    await context.close();
  }
}

async function goToEditorStep(page, step) {
  await page.getByTestId('edit-course-button').click();
  await page.getByRole('heading', { name: /Edit course - Step 1 \/ 4/ }).waitFor();
  // Courses that already have annotations skip Step 2: Step 1 -> Step 3 -> Step 4.
  const path = step === 3 ? [3] : [3, 4];
  for (const nextStep of path) {
    await page.getByRole('button', { name: 'Next', exact: true }).click();
    await page.getByRole('heading', { name: new RegExp(`Edit course - Step ${nextStep} / 4`) }).waitFor();
  }
  await page.waitForSelector(
    step === 3
      ? '[data-testid="annotation-editor"] [data-testid="annotated-mirror"] [data-idx]'
      : '[data-testid="step4-review"] [data-testid="annotated-mirror"] [data-idx]',
    { state: 'attached' },
  );
  await page.evaluate(() => document.fonts?.ready);
  await page.waitForTimeout(300);
}

async function editorScenario(browser, id, step, scope, shotPrefix) {
  const course = makeCourse(HEARCOPY, hearCopyAnnotations);
  const shots = [];
  const summaries = [];
  for (const width of [900, 1400]) {
    const { context, page, state } = await createPage(browser, {
      viewport: { width, height: 1400 },
      course,
    });
    try {
      await openTyping(page);
      await goToEditorStep(page, step);
      const info = await inspect(page, hearCopyAnnotations, scope);
      const label = `${id} viewport ${width}`;
      checkAgainstIndependent(info, label);
      const long = info.results.find((r) => r.id === 'long');
      assert(long.fragmentCount > 1, `${label}: long paragraph spans multiple lines`);
      assert(long.rendered[0].relative === 1, `${label}: long paragraph note on fragment ${long.rendered[0].relative}, expected 1`);
      shots.push(await screenshot(page, `${shotPrefix}-${width}.png`));
      assertNoExternal(state, label);
      summaries.push(`${width}px column=${info.mirrorWidth.toFixed(0)} [${describe(info)}]`);
    } finally {
      await context.close();
    }
  }
  console.log(`${id} PASS ${summaries.join(' | ')}; screenshots=${shots.join(', ')}`);
}

const n4 = (browser) =>
  editorScenario(browser, 'N4', 3, '[data-testid="annotation-editor"] [data-testid="annotated-text"]', 'n4-editor-selection');

const n5 = (browser) =>
  editorScenario(browser, 'N5', 4, '[data-testid="step4-review"] [data-testid="annotated-text"]', 'n5-editor-preview');

async function singleTypingScenario(browser, id, content, annotations, check) {
  const course = makeCourse(content, annotations, `${id} course`);
  const { context, page, state } = await createPage(browser, {
    viewport: { width: 1100, height: 1200 },
    course,
  });
  try {
    await openTyping(page);
    const info = await inspect(page, annotations);
    checkAgainstIndependent(info, id);
    const extra = check ? check(info) : '';
    assertNoExternal(state, id);
    console.log(`${id} PASS column=${info.mirrorWidth.toFixed(0)}; ${describe(info)}${extra ? `; ${extra}` : ''}`);
    return info;
  } finally {
    await context.close();
  }
}

const n6 = (browser) =>
  singleTypingScenario(browser, 'N6', VERSE, verseAnnotations, (info) => {
    const r = info.results[0];
    assert(r.fragmentCount >= 2, `N6: verse annotation spans ${r.fragmentCount} line(s)`);
    assert(r.fragments[0].startsAtLineStart, 'N6: first verse line starts at the line start');
    assert(r.fragments[0].width !== r.fragments[1].width, 'N6: the two verse lines differ in width');
    assert(r.rendered[0].relative === 1, `N6: note on fragment ${r.rendered[0].relative}, expected 1`);
  });

const n7 = (browser) =>
  singleTypingScenario(browser, 'N7', BLANK, blankAnnotations, (info) => {
    const r = info.results[0];
    assert(!r.fragments[0].startsAtLineStart, 'N7: annotation starts mid-line at the end of a line');
    const blank = r.fragments.find((f) => f.text === '\n');
    assert(blank, `N7: annotation crosses a blank line; fragments=${JSON.stringify(r.fragments)}`);
    assert(blank.width === 0, `N7: blank-line fragment width ${blank.width}, expected 0`);
    const blankNewlines = info.newlineWidths.filter((n) => n.blankLine);
    assert(blankNewlines.length > 0, 'N7: mirror contains a blank-line newline');
    for (const n of blankNewlines) {
      assert(n.width === 0, `N7: blank-line newline at index ${n.index} has width ${n.width}, expected 0`);
    }
    assert(
      r.rendered[0].relative === blank.relative + 1,
      `N7: note on fragment ${r.rendered[0].relative}, expected the fragment after the blank line (${blank.relative + 1})`,
    );
    return `blank-line newline widths=${blankNewlines.map((n) => n.width).join(',')}`;
  });

const n8 = (browser) =>
  singleTypingScenario(browser, 'N8', SHORT_NEXT, shortNextAnnotations, (info) => {
    const r = info.results[0];
    assert(!r.fragments[0].startsAtLineStart, 'N8: annotation starts mid-line');
    assert(r.fragmentCount >= 3, `N8: expected at least 3 fragments, got ${r.fragmentCount}`);
    assert(r.fragments[1].width > r.fragments[0].width, 'N8: second fragment is wider than the tail fragment');
    assert(r.fragments[2].width > r.fragments[1].width, 'N8: third fragment is a longer line than the second');
    assert(r.rendered[0].relative === 2, `N8: note on fragment ${r.rendered[0].relative}, expected 2`);
  });

async function n9(browser) {
  const course = makeCourse(HEARCOPY, hearCopyAnnotations);
  const { context, page, state } = await createPage(browser, {
    viewport: { width: 1100, height: 1400 },
    course,
  });
  try {
    await openTyping(page);
    const note = page.locator(`[data-testid="annotated-visible"] [title="${LONG_NOTE}"]`);
    assert((await note.count()) === 1, 'N9: long paragraph note is present once');
    await note.click();
    const popover = page.getByTestId('note-popover');
    await popover.waitFor({ state: 'visible' });
    await page.waitForFunction(() => {
      const el = document.querySelector('[data-testid="note-popover"]');
      return el && getComputedStyle(el).visibility === 'visible';
    });

    const geometry = await page.evaluate((noteText) => {
      const noteEl = [...document.querySelectorAll('[data-testid="annotated-visible"] [title]')].find(
        (el) => el.getAttribute('title') === noteText,
      );
      const slot = noteEl.closest('[data-note-slot]');
      const row = slot.parentElement;
      const body = slot.nextElementSibling;
      const previousRow = row.previousElementSibling;
      const previousBody = previousRow ? previousRow.lastElementChild : null;
      const pop = document.querySelector('[data-testid="note-popover"]');
      const pr = pop.getBoundingClientRect();
      return {
        text: pop.textContent,
        popTop: pr.top,
        popBottom: pr.bottom,
        slotTop: slot.getBoundingClientRect().top,
        bodyTop: body.getBoundingClientRect().top,
        previousBodyBottom: previousBody ? previousBody.getBoundingClientRect().bottom : null,
      };
    }, LONG_NOTE);

    assert(geometry.text === LONG_NOTE, 'N9: popover shows the long paragraph note');
    const expectedTop = geometry.slotTop - POPOVER_TOP_OFFSET;
    assert(
      Math.abs(geometry.popTop - expectedTop) <= 1,
      `N9: popover top ${geometry.popTop.toFixed(2)} != slotTop - 5 = ${expectedTop.toFixed(2)}`,
    );
    assert(
      geometry.popBottom <= geometry.bodyTop + 0.5,
      `N9: popover bottom ${geometry.popBottom.toFixed(2)} covers body text starting at ${geometry.bodyTop.toFixed(2)}`,
    );
    if (geometry.previousBodyBottom !== null) {
      assert(
        geometry.popTop >= geometry.previousBodyBottom - 0.5,
        `N9: popover top ${geometry.popTop.toFixed(2)} overlaps previous body line ending at ${geometry.previousBodyBottom.toFixed(2)}`,
      );
    }
    assertNoExternal(state, 'N9');
    console.log(
      `N9 PASS popover top=${geometry.popTop.toFixed(2)}, slotTop-5=${expectedTop.toFixed(2)}, bottom=${geometry.popBottom.toFixed(2)}, body top=${geometry.bodyTop.toFixed(2)}`,
    );
  } finally {
    await context.close();
  }
}

async function n10(browser) {
  const course = makeCourse(HEARCOPY, hearCopyAnnotations);
  const { context, page, state } = await createPage(browser, {
    viewport: { width: 1100, height: 1400 },
    course,
  });
  try {
    await openTyping(page);
    const before = await placementSnapshot(page);
    checkAgainstIndependent(before.info, 'N10 before typing');
    const beforeWidths = JSON.stringify(before.info.results.map((r) => r.rendered.map((x) => +x.width.toFixed(2))));

    const input = page.locator('[data-testid="typing-input"]');
    await input.focus();
    await input.pressSequentially(HEARCOPY.slice(0, 12));
    await page.waitForTimeout(300);
    assert((await input.inputValue()) === HEARCOPY.slice(0, 12), 'N10: typed characters were entered');

    const after = await placementSnapshot(page);
    checkAgainstIndependent(after.info, 'N10 after typing');
    const afterWidths = JSON.stringify(after.info.results.map((r) => r.rendered.map((x) => +x.width.toFixed(2))));
    assert(after.key === before.key, `N10: note lines or left positions changed\nbefore=${before.key}\nafter=${after.key}`);
    assert(afterWidths === beforeWidths, `N10: note widths changed\nbefore=${beforeWidths}\nafter=${afterWidths}`);
    assertNoExternal(state, 'N10');
    console.log(`N10 PASS notes unchanged after typing ${JSON.stringify(HEARCOPY.slice(0, 12))}; ${describe(after.info)}`);
  } finally {
    await context.close();
  }
}

const scenarios = {
  N1: n1,
  N2: n2,
  N3: n3,
  N4: n4,
  N5: n5,
  N6: n6,
  N7: n7,
  N8: n8,
  N9: n9,
  N10: n10,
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
    console.error(`==== note-host probe FAIL (${failures.length}/${names.length}) ====`);
    for (const f of failures) console.error(`- ${f}`);
    process.exitCode = 1;
    return;
  }
  console.log(`==== note-host probe PASS (${names.join(', ')}) ====`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

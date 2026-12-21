# echoType — Stats Metrics Reference

> Static definitions and formulas for statistical fields only.  
> UX flows, persistence policy, phases, and tags → `docs/STATE.md` / `docs/DECISIONS.md`.  
> Primitives: ADR-0006 (charCount), ADR-0007 (newline sync), ADR-0020 (forgiving mode), ADR-0045 (Any-key mode), ADR-0046 (retained-text accuracy, paste excluded from WPM, overflow clamp). Code: `apps/web/src/lib/typingAlign.ts`.

## 1. Primitives

### 1.1 Alignment

Typing stats use **aligned** comparison between user input (`typed`) and course `content` (`target`):

- `syncTypedToTarget(typed, target)` — maps keystrokes to target indices; auto-skips target `\n` when the user did not type Enter (ADR-0007).
- `gradeAligned(typed, target, mode)` — returns `{ errors, graded }` for the retained text under the same skip rules (ADR-0046). `graded` is the number of positions that count toward accuracy.
- `countAlignedErrors(typed, target)` — character mismatches under the same skip rules; returns `gradeAligned(typed, target, mode).errors`.
- `clampTyped(value, target)` — longest prefix of `value` that does not run past the end of `target`, using the same newline auto-skip as ADR-0007. Input past the end of the passage is dropped (ADR-0046).
- `alignedProgress(typed, target)` — `targetCursor / target.length` where `targetCursor` comes from sync; `0` if `target.length === 0`.

`AlignMode` is `'strict'` (default), `'forgiving'` (typing-page toggle, ADR-0020), or `'anyKey'` (typing-page toggle, ADR-0045). Sync and progress use the **same** walk in all three modes; only error counting and passage coloring differ.

### 1.5 Forgiving mode

Optional client toggle on the typing page (`echotype-forgiving-mode` in `localStorage`; default off). Not stored on `TypingSession` rows.

**Unchanged vs strict:** `syncTypedToTarget`, `alignedProgress`, `isPassComplete`, `charCount`, `wpm`, `durationSec`, and `loopCount`.

**Accuracy denominator (ADR-0046):** the number of graded positions from `gradeAligned`, not `typed.length` or `charCount`. In forgiving mode, occupied target positions whose target character is whitespace or punctuation are not graded, except when the user typed Enter on a non-newline target. Occupied target positions that are neither whitespace nor punctuation, including symbols such as `$`, `+`, `=`, and emoji, are graded with the existing `forgivingCharsMatch` rule.

**Grading (`countAlignedErrors`, `buildTargetStatuses`):**

| Target character | Forgiving rule |
|------------------|----------------|
| Ignorable — whitespace (`\p{Z}`, including space/tab/newline) or punctuation (`\p{P}`) | Any keystroke at that index is correct (not an error). User still advances through each index (no auto-skip of ignorable slots). |
| Core — letter (`\p{L}`) or number (`\p{N}`) | Must match. Latin script pairs are case-insensitive (`en` locale lower); other scripts exact. |
| Newline auto-skip | Same as strict (ADR-0007): target `\n` skipped when user did not type Enter. |

**Graded positions (`gradeAligned`, forgiving):**

| Case | Graded | Wrong |
|------|--------|-------|
| Occupied target position that is not whitespace or punctuation, including letters, numbers, symbols, and emoji | yes | `!forgivingCharsMatch` |
| Enter typed on a non-newline target | yes, regardless of target type | yes |
| Enter typed on a newline target | no | — |
| Occupied target position that is whitespace or punctuation, other than the Enter case above | no | — |
| Target newline skipped because the user did not type Enter | no | — |
| Input past the end of the target, at the function level | yes and wrong, unless the typed character is whitespace or punctuation | same |

**Live vs persist:** §2.1 and §2 formulas apply; plug in `countAlignedErrors(..., mode)` for `errors` / `errorCount`. Each completed pass adds aligned errors using the mode active at that pass’s completion; trailing partial buffer at Save uses the mode active at persist time. Toggling mid-session re-grades the entire current `typed` buffer under the new mode (reactive `alignMode`).

Code: `apps/web/src/lib/typingAlign.ts`, `apps/web/src/lib/typingSurface.ts`, `TypingPage.tsx`.

### 1.6 Any-key mode

Optional client toggle on the typing page, placed after Forgiving mode (ADR-0045). Any-key is not persisted as a preference; the page loads at most in forgiving mode. Stored on each saved `TypingSession` as `usedAnyKey` (§2).

The Forgiving and Any-key switches are derived from one `AlignMode` value: Forgiving is checked when `alignMode !== 'strict'`; Any-key is checked when `alignMode === 'anyKey'`.

| Current | Action | Result |
|---------|--------|--------|
| strict | Forgiving on | forgiving |
| forgiving | Forgiving off | strict |
| anyKey | Forgiving off | strict |
| strict / forgiving | Any-key on | anyKey |
| anyKey | Any-key off | forgiving |

**Unchanged vs strict:** `syncTypedToTarget`, `alignedProgress`, `isPassComplete`, `clampTyped`, newline auto-skip (ADR-0007), auto-loop, `charCount`, `wpm`, `durationSec`, and `loopCount`.

**Grading (`countAlignedErrors`, `buildTargetStatuses`):**

| Case | Any-key result |
|------|----------------|
| Errors | `countAlignedErrors` is always `0`. Live accuracy is always 100%. |
| Consumed target index where target is `\n` and the typed character is Enter | `correct-newline` |
| Any other consumed target index, including Enter on a non-newline target | `correct` |
| Target `\n` skipped because the user did not type Enter | `skipped-newline` |
| Next position to type | `cursor` |
| Remaining positions | `untyped` |

No consumed position is `wrong` or `wrong-enter`. The passage shows the target text; the textarea continues to show the characters the user typed.

**Session boundary:** A transition into or out of `anyKey`, from either switch, is an Any-key boundary. For a signed-in user with an unsaved segment (`startedAt !== null`), the boundary first saves that segment using the mode before the switch, then resets the in-memory segment and applies the new mode. If the save fails, the mode and unsaved progress stay unchanged. With no unsaved segment, or for a guest, the mode changes without saving or resetting; guest progress is kept. `strict` ↔ `forgiving` is not a boundary and keeps the live re-grade from §1.5.

While an IME composition is active, a Forgiving or Any-key toggle is ignored. While any session save is in flight, including manual Save, the typing textarea is read-only. During that save, the Forgiving and Any-key switches are disabled through the `busy` state of `TypingModeSwitch`, which blocks clicks without the faded disabled appearance. When the timer-end dialog is open, those switches use the normal `disabled` state and fade, as Immersive mode does.

Code: `apps/web/src/lib/typingAlign.ts`, `apps/web/src/pages/TypingPage.tsx`, `apps/api/src/sessionStats.ts`.

### 1.7 Paste

Pasting into the typing input is allowed (ADR-0046). Pasted characters are excluded only from `charCount`, the numerator of WPM. Completed passes and accuracy include pasted content and are calculated as usual.

**Paste commit:** a commit is a paste when the native `input` event's `inputType` starts with `insertFromPaste`, or equals `insertFromDrop`. `handleChange` reads `inputType` and passes `commitDraft(raw, isPaste)`. An IME composition commit is never a paste.

| Data | Rule |
|------|------|
| `charCount` (WPM numerator) | A paste commit does not increase `charCount`, regardless of how much text was pasted. Hand-typed characters in the same pass still count. |
| `loopCount` | A completed pass counts as usual, including a pass that contains pasted text. |
| `errorCount` and accuracy | A completed pass that contains pasted text is graded as usual. Unfinished input at save is graded as usual. |
| Active time (`activeMs`) | Unchanged. A paste still counts as activity. |
| `pasteRanges` | Recorded only for paste commits. |

**Effect on course averages:** Course `avgWpm` and `avgAccuracy` weight each session by `charCount` (§3), and paste commits add nothing to `charCount`. A session that contains only pasted text therefore has weight 0 and does not change either course average. In a session that mixes pasted and hand-typed input, pasted content is graded and can change that session's accuracy; the session then enters the course average weighted by its hand-typed `charCount`. Deleting pasted text before the pass completes or before saving removes it from grading (retained-text accuracy).

**`pasteMetaRef`:** supplies positions for `pasteRanges` only. It does not decide whether a commit is a paste. Every `commitDraft` clears it, including early-return branches. `beginFreshSession()` clears it as well. A non-paste commit clears any leftover `pasteMetaRef` and records no range.

**`pasteRanges`:**
- When `pasteMetaRef` has a value, the existing position logic records the range.
- When it has no value, compare the previous `typed` with the clamped `normalized` value: `start` is the length of the common prefix; the common suffix length is the number of equal characters counted from the end, limited to `min(typed.length, normalized.length) - start`; `length = normalized.length - start - common suffix length`. Record the range only when `length > 0`.

**Paste while input is not accepted:** `handlePaste` calls `preventDefault()` when a session save is pending (`submitMutation.isPending`), when the timer-end dialog is open, or while an Any-key boundary save is pending.

**Drag and drop:** text dropped into the typing textarea is blocked by `onDrop={(e) => e.preventDefault()}`.

### 1.2 Completed pass (loop)

A **completed pass** is when `isPassComplete(typed, target)` is true:

- `target.length > 0`
- `syncTypedToTarget(typed, target).complete`

Accuracy does not affect completion. Partial input is never a completed pass.

On each completed pass (auto-loop):

1. `loopCount` increases by 1.
2. That pass’s aligned error count adds to the running session `errorCount` (ADR-0006).
3. `typed` resets for the next pass.

API/DB field name: `loopCount`. UI label: **loops**.

### 1.3 Active time

`activeMs` — milliseconds counted toward session duration on the typing page. Increments in fixed ticks only while the user is **active** (no keystroke/paste for ≥ 5s stops the clock).  
`durationSec = max(0, round(activeMs / 1000))`.

### 1.4 Manual pause

**Pause** (typing page control) is a stronger freeze than idle (§1.3):

- While paused, `activeMs` does **not** increment (even if the user would otherwise be “active”).
- While paused, the session timer **countdown** (wall clock) does **not** decrement; on resume, countdown continues from the displayed remaining time (re-anchor).
- **Resume** on keystroke or paste (IME: resume on `keydown`, before `compositionstart`).
- Persisted `durationSec` includes only non-paused active time; formulas in §2 are unchanged.

Flow details: ADR-0014 §11.

## 2. `TypingSession` row (per persisted session)

One DB row per persisted session. Field definitions at persist time:

| Field | Type | Definition |
|-------|------|------------|
| `startedAt` | datetime | Timestamp of the first keystroke in this session record. |
| `endedAt` | datetime | Timestamp when the session record is persisted. |
| `durationSec` | int | §1.3 from `startedAt`…`endedAt` activity window. |
| `charCount` | int | Monotonic count of hand-typed characters **added** to the aligned buffer; backspace does not decrease (ADR-0006). Paste commits do not increase it (ADR-0046, §1.7). It remains the WPM numerator. |
| `errorCount` | int | Sum of `gradeAligned(...).errors` at each completed pass in this record, plus aligned errors in any trailing partial buffer at persist time. Passes that contain pasted text are included. |
| `accuracy` | float [0,1] | Correctness of the retained text (ADR-0046): `1 - errorCount / graded` if `graded > 0`, else `1`. `graded` is the sum of `gradeAligned(...).graded` over completed passes plus the trailing partial buffer at persist time. |
| `wpm` | float | `charCount / 5 / (durationSec / 60)` if `durationSec > 0`, else `0`. Standard WPM: 5 characters per word. |
| `loopCount` | int | Completed passes (§1.2) in this session record. |
| `pasteRanges` | json | `{ start, length }[]` — paste spans in the aligned buffer for this record. |
| `usedAnyKey` | boolean | `true` when the session was saved in Any-key mode (§1.6); default `false`. Such a session stores its `wpm`, `accuracy`, and `errorCount` as usual, but is excluded from course average WPM and average accuracy (§3). |

### 2.1 Live vs persisted (same formulas)

While typing, the stats bar uses the **same formulas** on the current in-memory counters:

| Live label | Formula | Notes |
|------------|---------|-------|
| time | §1.3 | |
| wpm | §2 `wpm` | Uses session `charCount` and current `durationSec`. |
| accuracy | Any-key: `1`. Otherwise `1 - errors / graded` if `graded > 0`; `null` when `graded === 0`, displayed as `—`. | **Current pass only**; resets each auto-loop. `errors` and `graded` come from `gradeAligned(typed, target, alignMode)` (ADR-0046). Pasted content does not change this display rule. Persisted `accuracy` (§2) uses the session totals and stores `1` when its `graded` is 0. |
| progress | `alignedProgress(typed, target)` | In-progress attempt only; not a stored field. |
| errors | `countAlignedErrors(typed, target)` | Current pass only. Uses forgiving rules when forgiving mode is on (§1.5). Always `0` in Any-key mode (§1.6). |
| loops | `loopCount` | Completed passes only; not `loopCount + 1`. |

Persist snapshots §2 fields into `TypingSession`.

### 2.2 Timed countdown and unsaved segments

A **timed block** (session timer countdown) is a **wall-clock UX constraint** only. It does
not create a separate DB aggregate, rollup row, or “whole block” stats object. Formulas in
§1–§2 are unchanged.

**Segment** — in-memory typing counters (`startedAt`, `activeMs`, `charCount`, `loopCount`,
etc.) since the last successful Save, or since the first keystroke of the current segment if
the user has not saved yet in this visit.

| Action | Effect on persistence |
|--------|------------------------|
| **Save session** (any time, including mid-countdown) | Inserts one `TypingSession` row for the **current segment** only; increments course cumulative (§3); then **resets** in-memory counters. Countdown **continues**. |
| **Time’s up → Save session** | Same as above for the **current unsaved segment** only — i.e. typing since the **last** Save session click (or since segment start if no mid-save). |
| **Time’s up → Don’t save** | Discards the **current unsaved segment** only; nothing new is inserted. Earlier segments saved mid-countdown remain in the DB. |

Rules:

1. **No double-counting** — keystrokes and loops in a segment already persisted via an earlier
   Save are not included in a later Save payload.
2. **No block-level summary** — the app does not sum or display “total achievement for this
   timed block” on the client; each Save is one row; `sessionCount` increments per Save (S1).
3. **Modal scope** — timer-end **Save** / **Don’t save** decide only the **last unsaved
   segment** (from last Save — or from first keystroke of that segment — until the modal
   opens). They do not affect segments already saved mid-countdown.
4. **Save disabled at timer end** when there is no unsaved segment (`startedAt` is null after
   a mid-countdown Save with no further typing).

Countdown duration (wall clock) and persisted `durationSec` (§1.3 active time) are independent.

UX copy: timer-end modal explains unsaved-segment scope (§2.2). Flow details: ADR-0014 §10.

## 3. Course cumulative (on `Course`)

Materialized on the `courses` table. Updated atomically (increment) when a new `TypingSession` row is inserted. Exposed as `CourseDTO.stats` (`CourseStatsDTO`).

| Field (API / `CourseStatsDTO`) | DB column | Definition |
|-------------------------------|-----------|------------|
| `totalDurationSec` | `totalDurationSec` | `sum(durationSec)` |
| `totalCompletedPasses` | `totalCompletedPasses` | `sum(loopCount)` |
| `sessionCount` | `sessionCount` | `count(*)` of session rows |
| `lastPracticedAt` | `lastPracticedAt` | `max(endedAt)`; `null` if no sessions |
| `avgWpm` | *(derived)* | `totalWpmCharSum / (totalCharCount - unscoredCharCount)` if `totalCharCount - unscoredCharCount > 0`, else `null` |
| `avgAccuracy` | *(derived)* | `totalAccCharSum / (totalCharCount - unscoredCharCount)` if `totalCharCount - unscoredCharCount > 0`, else `null`. This is the `charCount`-weighted mean of session accuracy. Sessions saved before the ADR-0046 frontend deployment use `1 - errorCount / charCount`; sessions saved after it use retained-text accuracy. Both accumulate in the same course totals, and historical rows are not recomputed. |

**Internal storage only** (not in `CourseStatsDTO`; incremented per saved session):

| Column | Increment per session |
|--------|-------------------------|
| `totalCharCount` | `+ charCount` (all sessions, including Any-key) |
| `totalWpmCharSum` | `+ wpm × charCount` if `usedAnyKey` is `false`; unchanged if `true` |
| `totalAccCharSum` | `+ accuracy × charCount` if `usedAnyKey` is `false`; unchanged if `true` |
| `unscoredCharCount` | `+ charCount` if `usedAnyKey` is `true`; unchanged if `false`. Invariant: equals `sum(session.charCount where usedAnyKey)` for the course. |

Any-key sessions still increment `totalDurationSec`, `totalCompletedPasses`, `sessionCount`, and `totalCharCount`, and update `lastPracticedAt`.

`Course.updatedAt` is **last course edit** (content/title/annotations), not `lastPracticedAt`.

Default when no sessions: `totalDurationSec = 0`, `totalCompletedPasses = 0`, `sessionCount = 0`, `lastPracticedAt = null`, averages `null`.

**Read-time tag (not stored):** `CourseDTO.lastPracticeHere` — `true` when this course is the mode-wide winner: max `lastPracticedAt` (tie-break smallest `courseId`). At most one per mode per user.

Code: `packages/shared/src/courseStats.ts`, `apps/api/src/courseStats.ts`, `apps/api/src/modeLastPractice.ts`.

## 4. Collection rollup (on `Category`)

**Static (not from typing):** `createdAt`, `updatedAt` (collection metadata edits only), `courseCount`.

**Rollup from member courses** (recomputed on each `GET/POST/PUT /categories` from member course cumulative columns):

| Concept (STATS) | `CategoryDTO.rollup` field | Definition |
|-----------------|----------------------------|------------|
| `rollupDurationSec` | `totalDurationSec` | `sum(member.totalDurationSec)` |
| `rollupCompletedPasses` | `totalCompletedPasses` | `sum(member.totalCompletedPasses)` |
| `rollupLastPracticedAt` | `lastPracticedAt` | `max(member.lastPracticedAt)` over members; `null` if all null |

Empty collection: `rollup` is `{ totalDurationSec: 0, totalCompletedPasses: 0, lastPracticedAt: null }`.

**Read-time tag (not stored):** `CategoryDTO.lastPracticeHere` — `true` when the mode-wide last-practiced course’s `categoryId` equals this collection’s `id`.

Code: `packages/shared/src/categoryRollup.ts`, `apps/api/src/routes/categories.ts`.

## 5. List sort keys (stats-based)

| Sort key | Orders by | Tie-break |
|----------|-----------|-----------|
| `loopCount_desc` | `totalCompletedPasses` descending | `title` ascending (courses); `name` ascending (collections) |
| `totalDuration_desc` | `totalDurationSec` descending | same |
| `lastPracticed_desc` | `lastPracticedAt` descending, nulls last | same |

**Implementation:** `GET /courses` uses materialized columns + DB `orderBy`. `GET /categories`
stats sorts order by member rollup (`categoryRollupFromMembers`) **in memory** after fetch
(Prisma cannot aggregate orderBy on relation sum/max for Category).

Non-stats sorts (`createdAt_*`, `updatedAt_desc`, `title_asc`) use `Course` / `Category`
metadata only — see ADR-0012. Sort preference: localStorage keys `echotype.courseListSort.list.v1`
(mode list) and `echotype.courseListSort.detail.v1` (collection detail), per SHORT/ARTICLE.

## 6. Card face display (explicit stats line)

Used on course cards and collection list cards. Code: `packages/shared/src/practiceDisplay.ts`.

| Helper | Output |
|--------|--------|
| `formatCardDuration(sec)` | `0m` if &lt; 1 min; else `Nm`, `Nh`, or `Nh Mm` (floor minutes within hour) |
| `formatLoopCount(n)` | `N loop` / `N loops` |
| `formatCardStatsLine(duration, passes)` | `{duration} · {loops}` e.g. `2h 15m · 12 loops` |

Collection list card appends rollup to course count: `{courseCount} courses · {stats line}`.

## 7. Calculation edge cases

| Condition | Effect |
|-----------|--------|
| `target.length === 0` | No completed passes; `progress = 0`. |
| `charCount === 0` at persist | `wpm = 0`. `accuracy` is `1` when `graded === 0`, otherwise `1 - errorCount / graded`. A session that contains only pasted text can have `charCount === 0` and still be graded. |
| `graded === 0` at persist | Session `accuracy = 1`. |
| Live accuracy with `graded === 0` | Displays `—` in strict and forgiving mode. Any-key displays 100%. |
| Input past the end of the passage | `clampTyped` drops the overflow before it enters the aligned buffer (ADR-0046). |
| Paste commit (§1.7) | Does not increase `charCount`. The pass still counts toward `loopCount` and accuracy. |
| Text dropped into the typing input | Blocked; the input is unchanged. |
| `durationSec === 0` at persist | `wpm = 0`. |
| Multiple session rows per course | Cumulative sums/counts include all rows. |
| Course deleted | Session rows removed (cascade); cumulative destroyed with course. |
| Forgiving mode on (§1.5) | `countAlignedErrors` / live errors use forgiving rules; accuracy uses graded positions, excluding ignorable target positions as described in §1.5. `charCount`, `wpm`, `sync`, and `progress` formulas unchanged. |
| Any-key session saved (§1.6) | Row stores `usedAnyKey = true` and its own `wpm` / `accuracy`. Course time, loops, session count, and `totalCharCount` include it; `unscoredCharCount` increases by its `charCount`; course average WPM and accuracy exclude it. |
| `totalCharCount - unscoredCharCount === 0` | `avgWpm` and `avgAccuracy` are `null`, including when every saved session is Any-key. |

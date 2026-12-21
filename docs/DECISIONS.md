# echoType — Decision Log (ADR)

> Major technical/engineering decisions. Each entry is immutable: never edit or
> delete its reasoning. To overturn a decision, write a NEW entry and only flip
> the old entry's Status line to "Superseded by ADR-xx".
> The top "Plain summary" line is for the project owner to verify — it must be
> understandable without deep technical knowledge.
> Append new entries at the end; numbering increments. Always record the date
> and a commit/PR anchor.
> **Accepted date** = the calendar day the implementing commit lands on `main`
> (same day as the Commit/PR anchor), not the design-discussion day.
>
> Status values: Accepted | Superseded by ADR-xx (date) | Deprecated (no
> replacement) | Reverted-in-code (implementation rolled back; see note)
>
> Revert reconciliation: if a code revert crosses the implementation point of an
> Accepted ADR, do NOT silently leave the log stale. Either (a) write a new ADR
> explaining the rollback, or (b) flip the old entry's Status to
> "Reverted-in-code (date, reason)" and add a one-line note. The original
> reasoning stays untouched.

---

## ADR Template
- Status: Accepted (YYYY-MM-DD)  <!-- date = merge to main, matches anchor commit -->
- Commit/PR anchor: <sha or #PR>
- Plain summary (owner reads this): <one plain-language sentence>
- Context / what problem forced this:
- Decision (what was chosen):
- Rejected alternatives (why not B):
- Consequences (cost / constraints / limits on future work):
- Supersedes / superseded-by: none

---

## ADR-0001 — Anchor snapshot derived server-side; client never sends it
- Status: Accepted (2026-06-03)
- Commit/PR anchor: 021c62d
- Plain summary: The client only sends "from char N to char M + the note text";
  the server slices the original text itself, so the stored snapshot can't be
  forged.
- Context: Each note stores a snapshot of the text it was anchored to, used for
  later drift comparison. Trusting a client-uploaded snapshot would let it be
  tampered with.
- Decision: Client PUT excludes anchoredText; server deriveAnchoredText writes it.
- Rejected alternatives: Client uploads anchoredText directly — forgeable.
- Consequences: One extra server slice; security for negligible cost. All future
  edit flows must keep this; do not bypass.
- Supersedes / superseded-by: none

---

## ADR-0002 — Horizontal annotation positioning via per-glyph pixel measurement (charEdges)
- Status: Accepted (2026-06-09, Phase 4.2)
- Commit/PR anchor: 8204b7c
- Plain summary: When full-width and half-width punctuation are mixed, computing
  position as "Nth char x fixed char width" drifts cumulatively, so we measure
  each glyph's actual pixel edges instead.
- Context: Mixed full-width vs half-width punctuation made the highlight band
  drift out of alignment with the text.
- Decision: Measure per-glyph getBoundingClientRect on the mirror to get charEdges.
- Rejected alternatives: index x single charWidth — drifts under mixed widths.
- Consequences: More accurate; re-measured only on layout change
  (content/width/font), never per keystroke, to preserve typing performance.
- Supersedes / superseded-by: none

---

## ADR-0003 — Single CloudFront distribution serves SPA + /api (same-origin HTTPS)
- Status: Accepted (2026-06-11)
- Commit/PR anchor: cc9c378
- Plain summary: The public site is one HTTPS address on CloudFront — pages come
  from a private S3 bucket, API calls under /api go to EC2; the browser never
  talks to plain HTTP or a second domain, so no mixed-content or CORS headaches.
- Context: New AWS accounts cannot create CloudFront until Support verifies the
  account. Browsers block HTTPS pages calling HTTP APIs (mixed content). Hosting
  the SPA on CloudFront while the API stayed on EC2:80 would fail without
  end-to-end HTTPS or same-origin routing.
- Decision: One CloudFront distribution, two origins — default `/*` → S3 (OAC,
  private bucket); ordered `/api/*` → EC2 EIP over HTTP (server-to-server).
  Backend routes live under `/api` prefix; `WEB_ORIGIN` = CloudFront URL in SSM.
  EC2 port 80 locked to CloudFront origin-facing prefix list only.
- Rejected alternatives: SPA on CloudFront + API on `http://EIP` — mixed content;
  separate API subdomain without custom domain/ACM — extra cost/complexity for MVP.
- Consequences: Custom domain later needs ACM + DNS on this distribution. First
  deploy order: terraform apply → backend workflow → frontend workflow. Destroy
  rebuild gets a new CF domain — update SSM `WEB_ORIGIN` via apply, no hardcoded
  URLs in repo.
- Supersedes / superseded-by: none

---

## ADR-0004 — Course content: line-ending normalization + control-character filter
- Status: Accepted (2026-06-19)
- Commit/PR anchor: c29f9fc
- Plain summary (owner reads this): When users paste from Word or Windows, line
  breaks are automatically turned into normal `\n`; besides that, only regular
  visible characters are allowed — tabs and other invisible control characters
  are blocked, but Chinese, emoji, and punctuation are fine.
- Context: Step 1 never filtered illegal characters; pasted `\r\n` text could
  shift annotation indices relative to what users see, and control characters
  (tab, NUL, etc.) are data-hygiene problems, not user expression.
- Decision:
  1. **Line-ending normalization** before all validation and DB writes:
     `\r\n` → `\n`, lone `\r` → `\n` (same approach as Git `core.autocrlf`,
     Node `fs`, and most HTTP frameworks — absorb OS differences, do not punish
     the user).
  2. **Control-character filter** on normalized content: reject Unicode `\p{Cc}`
     except `\n`; do not restrict Chinese, emoji, or punctuation.
  3. **Shared validation** in `packages/shared`: `normalizeLineEndings`,
     `validateContentCharacters`, `prepareCourseContent`; client Step 1 and
     server API both use it; stored content is always LF-only.
  4. **Edit-load remap**: when opening a course whose DB content still contains
     legacy CRLF, remap annotation indices once on editor init (client only).
- Rejected alternatives:
  - Reject `\r` outright — punishes high-frequency Word/Windows paste.
  - Client-only validation — API bypassable.
  - Server-side annotation index remap on API payloads — hides malformed clients;
    422 after normalize is enough.
- Consequences:
  - New saves are LF-only; `\t` and other control chars blocked with plain-language errors.
  - Legacy courses with CRLF get silent index remap on first edit open (console log for debug).
  - Direct API callers must send indices relative to normalized content or get 422 bounds errors.
- Amendment (2026-07-22, `bfc9d98`): The edit-load remap console.log is DEV-gated
  (`import.meta.env.DEV`); production stays silent. Remap behavior is unchanged.
- Supersedes / superseded-by: none

---

## ADR-0005 — Annotation anchors: grapheme-boundary expansion + ill-formed range guard
- Status: Accepted (2026-06-19)
- Commit/PR anchor: 903dc90
- Plain summary (owner reads this): When you anchor a note on an emoji, the editor
  now selects the whole emoji automatically; if a range still cuts through the
  middle of a multi-unit character, save is blocked with a clear message instead
  of a server crash.
- Context: Annotation indices follow JavaScript UTF-16 code units (same as
  `content.length`). Emoji such as 🇯🇵 occupy multiple units; clicking only part
  of an emoji produced an ill-formed `anchoredText` string. PostgreSQL rejected
  it and the API returned 500 during course save.
- Decision:
  1. **On pick** (editor `tryRange`): expand the inclusive range to grapheme-cluster
     boundaries via `Intl.Segmenter` (`expandRangeToGraphemeBoundaries` in shared).
  2. **On save** (shared `validateAnnotations`): reject ranges whose slice is not
     well-formed UTF-16 (`ill_formed_range` → 422), as defense in depth.
  3. **Keep UTF-16 indices** — do not switch to grapheme-only indexing (would
     ripple through measurement, review, and stored DB rows; see ADR-0002).
- Rejected alternatives:
  - Grapheme-only index system — large cross-cutting refactor; deferred.
  - Server-only 422 without pick-time expansion — users would hit errors often when
    clicking emoji; expansion fixes the common case silently.
  - Catch Prisma error and return 500 message — masks root cause; validation belongs
    in shared rules with other annotation checks.
- Consequences:
  - Requires `Intl.Segmenter` (modern browsers; Node 20+ on API — already our floor).
  - Picking inside an emoji may slightly widen the highlighted anchor (intended).
  - Direct API clients sending split-surrogate ranges get 422, not 500.
- Supersedes / superseded-by: none

---

## ADR-0006 — Session charCount is monotonic keystroke count (backspace does not reduce)
- Status: Accepted (2026-06-19); partially superseded by ADR-0046 (2026-12-21)
- Commit/PR anchor: d51f4cc
- Plain summary (owner reads this): When you save a typing session, charCount
  counts every key you pressed that added a character — even if you backspaced
  later — so WPM reflects typing activity, not final draft length.
- Context: Auto-loop repeats the same passage; live UI resets errors each loop
  (quiet repetition) while the saved session needs cumulative stats for future
  course analytics. charCount feeds session WPM and accuracy denominator.
- Decision:
  1. **sessionCharCount** increments only when `typed` grows (delta > 0 after
     cap to target.length); backspace never decrements it.
  2. **Live UI** errors/accuracy derive from current `typed` only (reset each loop).
  3. **Saved session** `errorCount` / `accuracy` use cumulative session counters;
     `loopCount` increments on each length-complete pass.
- Rejected alternatives:
  - charCount tracks current `typed.length` (decreases on backspace) — understates
    typing activity and WPM in an echo/repetition product.
  - Live errors accumulate across loops — conflicts with quiet repetition UX.
- Consequences:
  - Typo + backspace + correct finish: final loop shows 0 live errors but charCount
    includes correction keystrokes; saved accuracy may look high — intentional
    (accuracy = correctness of final positions per loop at completion; charCount =
    activity volume).
  - Extreme backspace spam inflates charCount; acceptable for echo use case.
- Supersedes / superseded-by: none

---

## ADR-0007 — Newline skip sync: typed holds real keystrokes; target `\n` auto-skipped (direction R)
- Status: Accepted (2026-06-22)
- Commit/PR anchor: bceab65
- Plain summary (owner reads this): When the passage has line breaks, you can keep
  typing without pressing Enter — skipped breaks stay invisible; if you do press
  Enter on a break you get a green ↵, and a wrong Enter elsewhere shows red ↵.
- Context: Phase 1 aligned `typed[i]` to `target[i]` index-for-index. Courses with
  `\n` (paragraphs, speeches) broke: single-line `<input>` could not insert `\n`,
  and typing past a break without Enter caused red diff cascades and no auto-loop.
  Echo repetition should not force users to hunt line breaks; stats must still
  reflect real keystrokes (ADR-0006).
- Decision:
  1. **`typed` buffer** stores only user keystrokes (paste included); never
     auto-insert `\n` for skipped target newlines.
  2. **Sync alignment** (`syncTypedToTarget` in `typingAlign.ts`): dual-pointer
     walk; when `target[t] === '\n'` and `typed[u] !== '\n'`, skip `t` without
     consuming `u`. **Pass complete** when both pointers exhaust (`isPassComplete`).
  3. **Visual (direction R)**: skipped `\n` → no marker (passage natural wrap only);
     user Enter on target `\n` → emerald **↵**; Enter on non-`\n` → red **↵**.
     AnnotatedText typing page uses per-target `typingStatuses[]`; editor path
     unchanged.
  4. **Paste**: clipboard `\n` enters `typed` as-is; sync aligns (no strip in paste
     handler); `pasteRanges` length counts pasted chars including `\n`.
  5. **charCount / errors**: monotonic charCount (ADR-0006) counts real keys only —
     skipped `\n` does not add virtual keystrokes; aligned errors from sync path.
- Rejected alternatives:
  - Strict index match (Phase 1) — unusable on multiline courses without Enter.
  - Auto-insert `\n` into `typed` on skip — falsifies buffer and copy/paste UX.
  - Gray ↵ on every skipped break — noisy on long multiline passages; quiet echo UX.
  - `typed.length === target.length` as loop gate — wrong when `\n` skipped
    (`typed.length < target.length` at completion).
- Consequences:
  - `progress` and cursor use sync `targetCursor`, not `typed.length`.
  - No-`\n` courses degenerate to index-aligned behavior (Phase 1 regression guard).
  - Phase 3 IME must gate loop/stats on `compositionend`; sync logic reused as-is.
  - Implementation: `apps/web/src/lib/typingAlign.ts`, `TypingPage.tsx`,
    `AnnotatedText.tsx` (`typingStatuses` prop only — no charEdges change; ADR-0002).
- Supersedes / superseded-by: none

---

## ADR-0008 — IME composition: dual buffer (draft / typed) + controlled-value invariant
- Status: Accepted (2026-06-22)
- Commit/PR anchor: 3a67a2f
- Plain summary (owner reads this): When you type with an input method (e.g.
  Chinese pinyin), the box shows your in-progress composition without disturbing
  the diff, error count, or auto-loop; only the confirmed text counts. Two pieces
  of state (`draft`, `typed`) are intentional, not redundant.
- Context: Phase 2 made typing a controlled `<textarea value={typed}>` plus an
  idle timer that re-renders every 100ms. During IME composition the browser
  writes preedit into the textarea and fires `input` events. If the change handler
  ran the diff/stats each time, preedit would pollute the passage diff, pinyin
  keys would inflate charCount, and a pass could complete mid-composition. More
  subtly, the idle timer's periodic re-render resets the controlled `value` back
  to stale `typed`, wiping the preedit and breaking the IME (classic controlled-
  input + IME bug, amplified by the Phase 2 timer).
- Decision:
  1. **Dual buffer**: `draft` mirrors the live textarea value (incl. preedit) and
     is bound as `value={draft}`; `typed` is the committed, sync-aligned buffer
     feeding diff/stats/loop (ADR-0007 logic reused unchanged).
  2. **Invariant**: `draft` always equals the textarea's current value, so any
     re-render writing `value={draft}` is a no-op (React skips DOM write when
     `node.value === nextValue`) → preedit is never clobbered.
  3. **Gating**: `onChange` always `setDraft`; while
     `nativeEvent.isComposing || composingRef.current` it does NOT touch
     `typed`/stats/loop. `compositionend` commits once; idempotent with any
     trailing `input(isComposing=false)` (delta 0 on re-commit).
  4. **charCount**: counts committed output characters (你好 = 2), not pinyin
     keystrokes — consistent with ADR-0006 "characters added".
  5. Typing engine is mode-agnostic (SHORT == ARTICLE); IME path identical.
- Rejected alternatives:
  - Single buffer, only skip setState while composing — broken by the idle-timer
    re-render that resets `value` and wipes preedit.
  - Lock/flag to pause rendering — more fragile and easier to miss a path than an
    invariant guarded by React's own value comparison.
  - Switch textarea to uncontrolled during composition — React forbids
    controlled↔uncontrolled swaps, and caret/selection handoff is error-prone.
- Consequences:
  - English / no-IME steady state has `draft === typed`; behavior == Phase 2 (zero
    regression).
  - **The invariant depends on React's controlled-input value comparison.** Any
    refactor of the textarea rendering that breaks "draft == DOM value" will make
    IME break again — this is the invariant to guard (core reason for this ADR).
  - Immersive mode (hidden textarea) may render the IME candidate window off-
    screen; surfaced via a constant helper line near the toggle (no extra logic).
  - Real IME is OS-level; automation can only synthesize composition events as a
    smoke probe — primary acceptance is manual QA with a real input method.
  - Implementation: `apps/web/src/pages/TypingPage.tsx` only (no charEdges change;
    ADR-0002). Sample course `Deer Enclosure 鹿柴` (Samples category) added to
    `apps/api/prisma/seed.ts` for IME + newline-skip manual QA.
- Supersedes / superseded-by: none

---

## ADR-0009 — Course mode locked by list route; editor Step 1 read-only
- Status: Accepted (2026-06-22); partially superseded by ADR-0047 (2026-12-21)
- Commit/PR anchor: da5d54d
- Plain summary (owner reads this): Short vs Article is chosen on the mode list
  page (or Home), not inside the course editor. Once you open New/Edit, mode is
  fixed and shown read-only — you cannot switch a course between modes in the modal.
- Context: Walking skeleton used one `/courses` page mixing SHORT and ARTICLE,
  with a temporary mode radio in editor Step 1 (Phase 3.0 stopgap). Kickoff user
  flow requires separate short/article mode screens, create with preset mode, and
  read-only mode on edit (a course's mode is a product classification, not a
  mid-edit toggle). Overlap range (200–500 chars) means the same text could
  validate under either mode; the user's route choice must lock validation rules.
- Decision:
  1. **Routes**: `/courses/short` and `/courses/article` share `CourseListPage`
     with `courseMode` prop; `GET /courses?mode=` filters server-side.
  2. **Home**: two mode entry cards; legacy `/courses` redirects to `/` (mode
     picker), not silently to Short.
  3. **Create**: `presetCourseMode` from the active list route; `useCourseEditor`
     receives `lockedCourseMode` with no UI to change it.
  4. **Edit**: mode = `course.mode`, read-only in Step 1; PUT still sends the
     same mode (no cross-mode migration).
  5. **Nav**: Short | Article links bypass `/courses`.
- Rejected alternatives:
  - Mode radio in editor Step 1 (Phase 3.0) — hides the mode decision until late;
    allows creating an Article-length course while thinking "short list".
  - Single mixed list with per-card mode badge — contradicts kickoff separate mode
    screens; redundant pills on a already mode-scoped page.
  - `/courses` → `/courses/short` default — silently picks Short; rejected for
    kickoff alignment; `/courses` → `/` instead.
  - Allow mode change on edit — would require re-validating content length against
    a new range and blur user mental model ("this course is a short piece").
- Consequences:
  - Editor `setCourseMode` removed from public hook surface; mode length errors
    always refer to the locked mode.
  - Typing page Back links to `/courses/short` or `/courses/article` by
    `course.mode`.
  - Phase 2+ course management builds on mode-scoped lists (search/sort per route;
    categories scoped by mode in schema).
- Supersedes / superseded-by: none

---

## ADR-0010 — Course DELETE: physical row removal, 204, no undo
- Status: Accepted (2026-06-22)
- Commit/PR anchor: 816ff3f (Phase 2); f43eda0 (CloudFront GET not-found fix)
- Plain summary (owner reads this): Deleting a course removes it from the database
  for good (annotations and typing sessions cascade). The list uses a browser
  confirm dialog; success returns HTTP 204. Sample/seed courses are deletable like
  any course — restore only via re-seed or deploy, not in-app undo. Visiting a
  deleted course's typing URL shows a friendly not-found panel and auto-redirects
  home after 5 seconds. On production, missing courses use **410 Gone** on
  `GET /courses/:id` so CloudFront does not rewrite the API error into SPA HTML.
- Context: Course management Phase 2 needed delete on mode-scoped list cards.
  Kickoff implies hard removal, not a recycle bin. Typing sessions and annotations
  are owned by the course; orphan rows would complicate stats and editor state.
  Users may bookmark `/courses/:id/type` or keep a tab open after delete.
  **Post-deploy (prod only):** CloudFront `custom_error_response` maps origin
  **404 → 200 + `/index.html`** for the whole distribution (`infra/cloudfront.tf`),
  including `/api/*`. A deleted course's `GET /api/courses/:id` therefore arrived at
  the browser as HTML, not JSON `{ error: 'not_found' }`, breaking the typing
  not-found panel (local dev via Vite proxy was unaffected).
- Decision:
  1. **Semantics**: `prisma.course.delete` — physical delete; `Annotation` and
     `TypingSession` removed via schema `onDelete: Cascade` (no soft-delete column).
  2. **API**: `DELETE /courses/:id` — owner check (`userId`), **204 No Content**
     on success; **404** when missing or not owned (unchanged).
  3. **UI confirm**: `window.confirm` (same pattern as typing "Start over"); no
     custom modal in Phase 2.
  4. **Seed / samples**: seed courses are normal rows for `demo-user`; deletable.
     Recovery is operational (re-run seed / deploy upsert), not user-facing undo.
  5. **Typing not-found**: `getCourse` failure → friendly panel + 5s countdown →
     `/` (Home mode picker), with immediate "Go now" link; no retry on not-found.
  6. **Client HTTP**: bodyless DELETE must not send `Content-Type: application/json`
     (Fastify 5 rejects empty JSON body → 500).
  7. **CloudFront / GET missing course** (`f43eda0`):
     - `GET /courses/:id` when missing → **410 Gone** + `{ error: 'not_found' }`
       (410 is not rewritten by the SPA 404→index.html rule; 404 was).
     - Client `isCourseNotFoundError` treats **404 or 410**; `request()` also maps
       a **200 HTML** success body (legacy/cached path) to not-found.
     - PUT/DELETE missing course stay **404** (no typing-page dependency; list UI
       already handles 404 on delete).
- Rejected alternatives:
  - Soft delete / recycle bin — deferred; adds list filters, restore UX, and
    typing-session ambiguity for "deleted but restorable" courses.
  - DELETE 200 with body — REST convention prefers 204 for success without entity.
  - 404 redirect to `/courses/short` — Home (`/`) is the canonical mode entry.
  - Custom confirm modal — unnecessary for Phase 2; matches existing Start over.
  - Terraform: separate CloudFront error responses per behavior — not done in MVP;
    410 + client HTML guard is sufficient without infra churn.
  - Rely on GET 404 only — broken on CloudFront production until infra changes.
- Consequences:
  - No undo API or "recently deleted" list until a future phase explicitly adds one.
  - List invalidate `['courses', mode]` + `removeQueries(['course', id])` on success.
  - Production delete + typing not-found fix require **both** API and web deploy.
  - Phase 3 search/sort operates on surviving courses only (no tombstones).
  - Any future API route that must surface real 404 JSON through CloudFront should
    avoid 404 or add a client guard — same SPA rewrite applies to all origins.
- Supersedes / superseded-by: none

---

## ADR-0011 — Optional course description (plain text, typing + card display)
- Status: Accepted (2026-06-23)
- Commit/PR anchor: 29216d9
- Plain summary (owner reads this): Each course may have an optional background
  description (up to 1000 characters). It is edited in Step 1 of the course editor,
  shown on the typing page (with URL linkify), and summarized on list cards in a
  fixed four-row layout. Storage is plain text only—no markdown renderer in Phase 3.
  Phase 5 album/category descriptions reuse the same max length and input component.
- Context: English-native audience needs context beyond the title (e.g. cultural
  background for Deer Enclosure). Search (Phase 4) will include description in OR
  filters; the field must exist first. Product copy and seed content stay in English.
- Decision:
  1. **Schema**: `Course.description String? @db.VarChar(1000)`; shared constant
     `DESCRIPTION_MAX = 1000` in `@echotype/shared` for future `Category.description`.
  2. **API**: optional on create/update; empty string → `null`; included in
     `CourseDTO`; not a sort key (Phase 4 search only).
  3. **Editor**: `OptionalDescriptionField` on Step 1 (optional textarea); not
     required for step1 validation.
  4. **Typing page**: show when non-empty; default **one line** (`line-clamp-1`);
     Show more/less only when `scrollHeight` overflows (not always-on); **URL
     linkify only** (`https?://…` → clickable `<a>`).
  5. **List card**: fixed four rows — title `line-clamp-1`, description
     `line-clamp-1` (placeholder `—` when empty), **blank spacer row**, `Content:`
     + content `line-clamp-1` (`toCardPreviewLine` collapses newlines); pinned
     action row (`mt-auto`); **plain text on card** (no linkify).
  6. **Seed**: Deer Enclosure sample gets an English description tying echo/repetition
     to EchoType; other seeds remain `null`.
- Rejected alternatives:
  - Full markdown rendering — deferred to Known debt; XSS/syntax scope too large
    for Phase 3.
  - Linkify on list cards — truncated URLs and distraction; typing page only.
  - Omit description row when empty — breaks equal card heights (chosen: A1 `—`).
  - Chinese product copy in description UI/seed — primary audience is English-native.
- Consequences:
  - Phase 4 search adds `description` to server OR filter alongside title/content/
    noteText.
  - `OptionalDescriptionField` is the reuse point for Phase 5 album description.
  - Deploy requires API migration + web; re-seed updates Deer Enclosure description.
- Supersedes / superseded-by: none

---

## ADR-0012 — Course list search + sort (server `q`/`sort`, IME-aware debounce)
- Status: Accepted (2026-06-23); stats sorts + sort preference (2026-06-25, `691e0a1`)
- Commit/PR anchor: eaced3e; `691e0a1` (Phase 5 stats sorts + localStorage preference)
- Plain summary (owner reads this): Mode-scoped course lists support server-side
  search and sort. Search matches title, content, description, or any annotation
  noteText (case-insensitive substring, including Chinese). Sort offers **seven**
  modes (newest/oldest/updated/title A–Z + most loops / most practice time /
  recently practiced). The list toolbar uses debounced search with IME composition
  gating; **`q` stays in component memory** (no URL); **last chosen `sort` persists
  in localStorage per mode**, with **separate keys for mode list vs collection
  detail**.
- Context: Kickoff mode screen requires search + sort on course cards (ADR-0009
  mode-scoped routes). Phase 3 added `description`, which must be searchable
  (ADR-0011). Chinese-speaking users may search with pinyin IME — intermediate
  composition must not hit the API. Stats-based sorts shipped in Course stats
  Phase 5 (`691e0a1`).
- Decision:
  1. **API**: extend `GET /courses` with `q` (optional, trim, max 200) and `sort`
     (`CourseListSort` enum); default `createdAt_desc` when `sort` omitted.
  2. **Search**: Prisma `OR` — `title`, `content`, `description`, and
     `annotations.some.noteText`, all `contains` + `mode: 'insensitive'`; empty `q`
     = no text filter; **description is not a sort key**.
  3. **Sort (seven)**: metadata — `createdAt_desc` | `createdAt_asc` |
     `updatedAt_desc` | `title_asc` (PostgreSQL default byte order for title);
     stats — `loopCount_desc` | `totalDuration_desc` | `lastPracticed_desc`
     (see STATS.md §5; courses DB orderBy; categories rollup sort in memory).
     Tie-break on equal stats: **`title` / `name` A–Z**.
  4. **UI**: toolbar on `CourseListPage` and `CollectionDetailPage` — search input +
     sort `<select>`; English labels; **no URL query persistence** for `q` or `sort`;
     Short/Article routes keep independent sort memory.
  5. **Sort preference (localStorage)**: keys `echotype.courseListSort.list.v1` (mode
     list: collections + uncategorized) and `echotype.courseListSort.detail.v1`
     (collection detail courses only); JSON map `{ SHORT, ARTICLE } → sort`; invalid
     value → `createdAt_desc`; search `q` **not** persisted.
  6. **Debounce + IME**: `useImeAwareDebouncedSearch` (300ms); while composing, do
     not commit `q` to React Query; flush on `compositionend`.
  7. **Clear**: custom × clears draft + query; input `type="text"` + `role="searchbox"`
     (not `type="search"`) to avoid duplicate native clear control.
  8. **Empty states**: no courses vs `No courses match your search.` when `q` set.
- Rejected alternatives:
  - Client-side filter/sort only — duplicates server `mode=` pattern; poor fit once
    description search is server-side.
  - URL `?q=&sort=` — deferred; MVP keeps list state in component memory.
  - `title_asc` case-insensitive — extra SQL/`LOWER()`; PostgreSQL default chosen.
  - `type="search"` input — browser native clear duplicates custom ×.
  - Sort modes 4/5/7 — initially deferred to Course stats; **shipped** Phase 5
    (`691e0a1`).
  - Shared list/detail sort preference — rejected; separate localStorage keys (B).
  - CJK tokenization / full-text index — unnecessary; `contains` suffices for MVP.
- Consequences:
  - React Query key: `['courses', mode, q, sort]`; invalidate by `['courses', mode]`
    prefix on create/edit/delete.
  - Deploy requires **both** API and web.
  - Phase 5 categories build on the same list shell; category filter is a future
    `GET /courses` query extension, not Phase 4.
- Supersedes / superseded-by: none

---

## ADR-0013 — Collections (user-facing), assignment, bulk actions, title uniqueness
- Status: Accepted (2026-06-24)
- Commit/PR anchor: f26a6ed
- Plain summary (owner reads this): Mode-scoped **collections** group courses. Users
  create/edit collections (optional description reuses Phase 3 patterns), assign
  courses via overflow menus and bulk actions, and delete collections (cascade-deletes
  contained courses). Removing a course from a collection returns it to the main
  list; deleting a course is always permanent. Collection and course **names/titles**
  are unique per user+mode (case-sensitive); duplicates return **409** with explicit
  copy. Mode list search with `q` finds collections and **all** matching courses
  (including inside collections); without `q`, only uncategorized courses appear.
- Context: ADR-0009 scoped lists by mode; ADR-0011 reserved description field/component
  for collections; ADR-0012 added list search/sort. Product requires folder-like
  collections (not iPhone-album semantics): delete collection deletes courses;
  remove-from-collection on detail is unlink, batch delete is real delete. English UI
  label **Collection**; code/schema `Category`.
- Decision:
  1. **Schema**: `Category.description` VARCHAR(1000); `Course.categoryId` FK
     `onDelete: Cascade`; `@@unique([userId, mode, name])` on categories;
     `@@unique([userId, mode, title])` on courses.
  2. **API**: `GET/POST/PUT/DELETE /categories`; `GET /courses?categoryId=null|<id>`
     (omit = all); `PATCH /courses/category` batch assign/move/remove;
     `GET /courses/title-available` for editor Step 1; `CourseDTO.categoryName` for
     search hits; duplicate name/title → **409** (`duplicate_collection_name` /
     `duplicate_course_title`).
  3. **Main list UI**: full-width collection bars (scroll when **>3** visible);
     course cards below; **Bulk actions** + **Cancel** toggles checkboxes; collection
     bars not bulk-selectable.
  4. **Search**: empty `q` → collections + **uncategorized** courses only; with `q`
     → global course OR search + collection name/description; in-collection hits
     show `Inside collection: {name}` badge.
  5. **Collection detail**: `/courses/{short|article}/collections/:id`; description
     via `CourseDescriptionPanel` + `Description: ` prefix; sort only (no in-page
     search — Known debt); Edit/Delete collection in title row.
  6. **Assignment UX**: `⋯` menus — Delete (always real delete); Move/Add/Remove with
     confirms on remove; batch Move/Remove/Delete on detail and mode list.
  7. **Editor**: `OptionalDescriptionField` parameterized; course title duplicate
     checked on **Step 1 Next** (skip when edit title unchanged); Save still guards
     409 for races.
  8. **Delete semantics**: delete collection → cascade courses; remove from collection
     → `categoryId: null`; delete course → `DELETE /courses/:id` everywhere.
- Rejected alternatives:
  - iPhone-album unlink-on-delete — product chose folder-like cascade delete.
  - Album UI label — **Collection** avoids Photos muscle memory.
  - Main-list-only search (ADR-0012 draft) — superseded by global `q` search (5B).
  - Checkboxes always visible — bulk mode gated behind Bulk actions button.
  - Client-only duplicate detection — server 409 + Step 1 `title-available` API.
  - Case-insensitive unique names — PostgreSQL default case-sensitive (3A).
- Consequences:
  - Deploy requires API migrations + web together.
  - Phase 4 list `categoryId` filter extends ADR-0012 list contract.
  - Course stats capability closed ADR-0012 sort debt in Phase 5 (`691e0a1`).
- Supersedes / superseded-by: refines ADR-0012 consequence on category filter (implemented in Phase 5, not deferred)

---

## ADR-0014 — Course stats: persistence policy, phases, list UI, timer, pause
- Status: Accepted (2026-06-24); paused-countdown behavior when a new segment starts revised by ADR-0051; T3-A (strip hidden for the rest of the visit) superseded by ADR-0052
- Commit/PR anchor: c9421bd (Phase 2 persistence); 2b0e443 (Phase 3 collection rollup); fd15f5d (Phase 1 STATS + loops display); d58ed9b (Phase 4 card stats UI + tags); `691e0a1` (Phase 5 stats sorts + leave-dialog fix); `0aa8ebb` (Phase 6 session timer strip + countdown-end modal); `17a450f` (Phase 7 pause/resume)
- Plain summary (owner reads this): Course and collection **statistics** are driven by
  explicit **Save session** (`POST /sessions`); formulas live in `docs/STATS.md`.
  Cumulative course fields update in the same transaction as each saved session.
  Course cards show explicit duration + loops and a hover/pinned stats popover (ⓘ).
  **Last practiced here** tags the mode-wide most recently practiced course (per
  SHORT/ARTICLE) and the collection that contains it. Optional session **timer** strip
  (10min–2h wall-clock countdown) shipped Phase 6; **pause/resume** shipped Phase 7.
- Context: ADR-0006/0007 define per-session counters; ADR-0012 deferred sort modes
  4/5/7 and card stats; ADR-0013 added collections needing rollup metrics. Kickoff
  requires cumulative stats on cards and practice-based sorts. Product sign-off
  (2026-06) split **metrics reference** (`STATS.md`) from **product rules** (this
  ADR + STATE Phase Roadmap).
- Decision:
  1. **Metrics doc**: `docs/STATS.md` — static field definitions and formulas only;
     no UX phases or persistence policy.
  2. **Persistence (MVP)**: only **Save session** writes `TypingSession` and updates
     course cumulative columns; UI copy states stats count only after Save.
  3. **Leave guard**: in-app navigation away from typing with unsaved progress →
     three-choice confirm: **Stay** / **Leave without saving** / **Save and leave**.
     Dialog portaled to `document.body` at `z-[100]` (above annotation note popovers)
     so action buttons remain clickable.
  4. **Browser close / crash / external kill**: no `beforeunload`; lost unsaved
     stats are intentional Known debt (user responsibility).
  5. **Course cumulative**: materialized on `Course` (`totalDurationSec`,
     `totalCompletedPasses`, `sessionCount`, `lastPracticedAt`, plus internal
     `totalCharCount` / `totalWpmCharSum` / `totalAccCharSum` for weighted
     averages); `POST /sessions` increments in one transaction; see STATS.md §3.
     **Phase 2 shipped** (`c9421bd`): `CourseDTO.stats`, leave guard via
     `createBrowserRouter` + `useBlocker`, Save helper copy.
  6. **Collection rollup**: sum duration/passes, max `lastPracticedAt` from members;
     collection-owned `createdAt`/`updatedAt`/`courseCount` unchanged (ADR-0013).
     **Phase 3 shipped** (`2b0e443`): `CategoryDTO.rollup` on `GET/POST/PUT /categories`;
     read-time aggregate via `categoryRollupFromMembers` (no Category table columns).
     Local smoke: `apps/api/scripts/phase3-rollup-probe.mjs`.
  7. **Course card UI**: explicit `formatCardDuration · N loops` on its own row;
     full stats + annotation count in ⓘ popover (desktop: hover preview without ✕;
     click pins with ✕ + click-outside dismiss; touch: click-only pinned). ⓘ on
     the same row as **Type this** / **Edit**. **Last practiced here** on the
     course title when this course is the mode-wide `lastPracticedAt` winner
     (tie-break smallest `courseId`). No **Recent** tag (removed — multiple
     courses would qualify; redundant with last-practice tag).
     **Phase 4 shipped** (`d58ed9b`): `CourseDTO.lastPracticeHere`,
     `packages/shared/practiceDisplay.ts`, `CardPracticeStats.tsx`; probes
     `phase4-display-probe.mjs`, `phase4-last-practice-tag-probe.mjs`.
  8. **Collection card UI**: list card shows `{courseCount} courses · duration · loops`
     on one line (no ⓘ, no extra row). **Last practiced here** on collection title
     when mode-wide winner’s `categoryId` equals this collection. Collection
     detail header: explicit rollup line + ⓘ popover (same hover/pinned rules as
     course card). **Phase 4 shipped** (`d58ed9b`): `CategoryDTO.lastPracticeHere`
     via `modeLastPractice.ts`.
  9. **Sort modes 4/5/7**: `loopCount_desc`, `totalDuration_desc`,
     `lastPracticed_desc` on `GET /courses` and `GET /categories` (rollup in memory
     for collections); UI labels Most loops / Most practice time / Recently practiced;
     sort preference localStorage per ADR-0012.
     **Phase 5 shipped** (`691e0a1`); probe `apps/api/scripts/phase5-sort-probe.mjs`.
  10. **Session timer**: default untimed practice; optional **Set session timer** strip
      above passage (presets 10min–2h + custom 10–120, Confirm locks duration, first
      keystroke after Confirm starts wall-clock countdown). At 0 → lock input → modal
      **Save session** / **Don't save** for **unsaved segment only** (STATS.md §2.2;
      one `TypingSession` row per Save, S1); modal portaled `z-[100]`; `timerEndOpen`
      blocks leave dialog and Back. After dismiss: stay on typing page, `beginFreshSession()`,
      strip hidden for visit (**T3-A**); **Start over** clears timer and restores strip.
      Mid-timer Save posts segment, resets counters, countdown continues. Hide/show strip
      via localStorage `echotype-session-timer-hidden`. Leave/timer modal mutual exclusion.
      **Phase 6 shipped** (`0aa8ebb`); probes `apps/web/scripts/phase6-timer-probe.mjs`,
      `phase6-session-timer-unit.mjs`.
  11. **Pause**: **Pause** control on Save row; while paused, `activeMs` and wall-clock
      countdown freeze; **Save session** allowed mid-pause. Resume on keystroke or paste
      (IME: `keydown` before `compositionstart`). Running timer strip shows `· Paused`;
      hint copy under Save row. **Phase 7 shipped** (`17a450f`); probe
      `apps/web/scripts/phase7-pause-probe.mjs`. Metrics: STATS.md §1.4.
  12. **Loops display**: stats bar shows completed `loopCount` only, not
      `loopCount + 1` (Phase 1 shipped).
- Rejected alternatives:
  - Auto-save on timer end or page leave — MVP keeps manual Save (sign-off S1).
  - `Practiced today` (24h) tag — rejected.
  - **Recent** (7d rolling) tag — initially retained, then removed in Phase 4
    (too many simultaneous tags; **Last practiced here** on course + collection
    is the sole practice tag).
  - Navigate to mode list after timer-end modal — stay on course typing page (T2).
  - Re-arm countdown after timer block (T3-B) — untimed continuation for rest of visit.
  - Collection tag when any member practiced recently (S6 B) — mode-wide winner only.
  - STATS.md as combined product + metrics doc — split per doc layering.
- Consequences:
  - Course stats capability complete (Phases 1–7); Phase 7 anchor `17a450f`.
  - ADR-0012 sort debt closed in Phase 5.
  - Timer/pause behavior does not change metric formulas in STATS.md; timed-block
    segment rules in STATS.md §2.2; pause timing in STATS.md §1.4.
- Supersedes / superseded-by: none (extends ADR-0012 deferred sorts; extends ADR-0013 with rollup UI)

---

## ADR-0015 — Auth: Cognito email/password, sub-as-PK, six phases
- Status: Accepted (2026-06-30)
- Commit/PR anchor: b2a226a (Phase 1 pool + SSM); `0018106` (EC2 AMI lifecycle ignore — ops, not auth); `43ae465` (Phase 2 user model + seed split); `962d2a4` (Phase 3 API JWT); `272f222` (Phase 5.3 delete account); `354c1b7` (Phase 6 onboarding seed)
- Plain summary (owner reads this): EchoType replaces the demo-user shim with **AWS Cognito**
  email+password auth. `users.id` stores Cognito **sub** (UUID). Register collects email,
  password, and **nickname in one form**; email must be verified before login. Access token
  1h / refresh 30d (MAU billing only — token lifetimes have no extra Cognito metered fee).
  All URLs (callbacks, logout, Phase 5 email links) derive from `WEB_ORIGIN`/env/SSM — never
  hardcode `*.cloudfront.net`. Google sign-in waits for Custom domain capability.
- Context: Walking-skeleton API pins every request to `DEMO_USER_ID`. Auth is required
  before external sharing. Future Google login needs account linking; Custom domain will
  change the public hostname — infra and callbacks must be config-driven from day one.
- Decision:
  1. **Six phases** (STATE Phase Roadmap): (1) Cognito pool + SSM; (2) User model + seed
     split; (3) API JWT; (4) Web auth core; (5) Account management; (6) Onboarding seed hook.
  2. **Sign-in scope (MVP)**: email + password only; no custom username login; no Google IdP
     until Custom domain capability (Known debt).
  3. **User identity**: Postgres `User.id` = Cognito `sub`; `email` unique, not primary key.
  4. **Nickname**: required on the **registration form** (no post-login “fill nickname” modal).
  5. **Email verification**: required before login; `CONFIRM_WITH_CODE`; pool
     `auto_verified_attributes = [email]`.
  6. **Tokens**: access 1 hour, refresh 30 days on the SPA app client.
  7. **URL config**: `WEB_ORIGIN` SSM (`/${project}/WEB_ORIGIN`) is the single public-origin
     source; Cognito `callback_urls` / `logout_urls` derived from it plus `dev_web_origin`
     (`http://localhost:5173`). Phase 5 forgot-password / email-change links must use the
     same env-derived URLs (Custom domain = update SSM + re-apply, no app hardcoding).
  8. **Callback path placeholder**: `/auth/callback` until Auth Phase 4; change Terraform
     + re-apply if routes differ (low cost).
  9. **Email sending**: `COGNITO_DEFAULT` for MVP. AWS caps at ~50 emails/day on the default
     account — sufficient at current volume; hitting the cap is the trigger to evaluate SES
     (may affect Phase 5 email-change cost gate).
  10. **Account management (Phase 5)**: forgot password, change password, delete account
      (email immediately re-registerable, no cooldown). Email change only if zero new
      cloud cost beyond existing Cognito verify path; else Known debt.
  11. **Seed (Phases 2 + 6)**: remove monolithic `prisma/seed.ts` demo content; prod deploy
      skips seed; local dev seed separate; onboarding hook on `courseCount === 0` with owner-
      supplied course/collection content before Phase 6 ships.
  12. **Phase 1 shipped** (`b2a226a`): `infra/cognito.tf` User Pool + public SPA client;
      SSM `/echotype/COGNITO_USER_POOL_ID`, `COGNITO_CLIENT_ID`, `COGNITO_REGION`; app
      code still uses demo-user shim until Phase 3.
  13. **Phase 2 shipped** (`43ae465`): `User.id` no default (Cognito `sub`); `email`/`name`
      NOT NULL; migration deletes `demo-user` + cascade. `prisma/fixtures/courseCatalog.ts`
      (`ONBOARDING_COURSES`: Deer Enclosure → Samples; Stray Birds - 49 and What I Have
      Lived For standalone) + `materializeCoursesForUser` for Phase 6 reuse; `DEV_QA_COURSES`
      in `devQaCourses.ts`; `SEED_ENV=dev` local seed only; prod compose skips seed.
      Local dev user `00000000-0000-4000-8000-000000000001`. **First prod deploy** waits
      until Auth Phase 4 (bundle Phases 2–4 migration + JWT + Web login).
  14. **Phase 3 shipped** (`962d2a4`, Accepted 2026-07-01): `aws-jwt-verify` access-token
      middleware on all `/api/*` except `GET /api/health` and `OPTIONS`; demo-user shim
      removed. `ensureUser` upserts by `sub`; `403 profile_incomplete` on first create when
      email+name cannot be resolved; Cognito `GetUser(AccessToken)` enriches profile when the
      access token omits `name`. `deploy/remote-deploy.sh` injects Cognito SSM into API env.
      Probe `apps/api/scripts/auth-phase3-jwt-probe.mjs` (Part A 401 matrix + optional Part B
      with `TEST_ACCESS_TOKEN` or `PROBE_COGNITO_AUTH=1`).
  15. **Phase 4 shipped** (`7786f03`, Accepted 2026-07-01): Web Cognito SRP
      (`amazon-cognito-identity-js`); `AuthProvider` + `localStorage` session; register
      (email + password + nickname), verify-email gate, login/logout; Bearer on API
      calls with 401 refresh retry. **Guest browse** replaces pre-Phase-4 full-site
      `RequireAuth` (see §16). Routes under `AppLayout` are public. Account-only
      **collection** and **session** writes: guest UI hidden (`!isGuest`),
      `useRequireAuthAction` on explicit CTAs (e.g. New collection), Save disabled
      on typing. Header **Log in** is sign-in entry only (not a write guard). Deploy:
      `VITE_COGNITO_*` from SSM in `deploy-web.yml`; `vite.config.ts` `global:
      globalThis` for cognito SDK. Probe `apps/web/scripts/auth-phase4-probe.mjs`
      (Part C unit tests + Part A guest browse + optional Part B Cognito login).
      Catalog hooks defer until `auth status !== 'loading'`; API `401` hard-redirect
      to `/login` only when a stored session existed (fixes guest reload kick).
  16. **Guest browse semantics** (kickoff authentication §1; ADR-0015 §15):
      - **Storage**: `echotype-guest-courses` in `localStorage`; seeds onboarding from
        `packages/shared/onboardingCatalog.ts` (stable IDs namespace `8001`);
        **logout does not clear** guest store; clear site data resets it.
      - **Guest may**: browse onboarding Samples + standalone samples; create/edit/delete
        **temporary** courses (`source: 'guest'`, `categoryId: null` only); type with
        live stats.
      - **Guest may not**: save typing sessions; collection writes; edit/delete
        onboarding read-only courses/collections. Save UI is disabled
        **Saving requires sign-in** (main button + timer-end dialog); login entry is
        header **Log in** only.
      - **Leave UX**: guest typing has **no** leave confirmation on ← Back; authed
        users keep `useBlocker` leave dialog.
      - **Post-login `next`**: if `next` is `/courses/:id/type` and `id` is a guest
        **temp** course (`source === 'guest'` in guest store), redirect to
        `/courses/short` (+ optional flash toast) — temp IDs do not exist in API.
      - **Facade**: `useCourseCatalog` switches guest store vs API; pages stay unaware.
      - **Not in scope (permanent)**: restore guest in-progress typing after login.
  17. **Phase 5.1 shipped** (`cea3a62`, Accepted 2026-07-02): Forgot-password and
      login now surface explicit "account does not exist" UX. Cognito app-client
      `prevent_user_existence_errors` is set to **LEGACY** (Terraform-supported mode;
      equivalent to disabling existence masking, while `DISABLED` is not a valid enum)
      so `UserNotFoundException` is returned. Web behavior:
      - Forgot-password with unknown email: stay on page, show
        `No account found for this email.` (do not route to reset page).
      - Login with unknown email: show
        `No account found for this email. Sign up instead?` plus register link.
      - Product trade-off accepted: UX clarity over anti-enumeration hardening under
        EchoType's current threat model.
  18. **Phase 5.2 shipped** (`80ddb79`, Accepted 2026-07-02): `/account` page
      (`RequireAuth`) for signed-in users. Header display name links to `/account`.
      - **Nickname**: Cognito `updateAttributes({ name })` then best-effort session
        refresh, then `PUT /api/account` (`NICKNAME_MAX` 64 in shared). If refresh
        fails, still PUT and set header `displayName` from API response (Cognito+DB
        consistency over fresh JWT). Account page mount also syncs display name from
        `GET /api/account`.
      - **Change password**: Cognito `changePassword` (client-side); on success
        **logout** and redirect to `/login?reset=1` (sign in with new password).
      - **Delete account**: danger-zone UI placeholder only (disabled); Phase 5.3
        ships `DELETE /api/account` + Cognito `deleteUser` with password + type
        `DELETE` confirm.
      - Probe `auth-phase5-probe.mjs` Part A guest `/account` guard; Part D optional
        nickname save when `PROBE_COGNITO_AUTH=1`.
  19. **Phase 5.3 shipped** (`272f222`, Accepted 2026-07-02): Account deletion on
      `/account` danger zone (replaces §18 placeholder).
      - **Confirm UX**: current password + type `DELETE` (`DELETE_CONFIRMATION_TEXT` in
        shared); submit disabled until both valid.
      - **Order**: `signIn(email, password)` primarily to verify password; side effect
        refreshes Cognito session for `deleteUser`. Then `DELETE /api/account`
        (`deleteMany` by `req.userId`, **204 idempotent** if row already gone). Then
        Cognito `deleteUser` via access token. Then `logout()`.
      - **Success**: redirect `/` with flash
        `Account deleted. Browse or sign up anytime.`; HomePage shows flash + register
        link. Email immediately re-registerable (no cooldown).
      - **Cognito fail after DB delete**: `logout()` + `AccountDeleteCognitoError`;
        account page shows retry message; user may sign in and run delete again (API
        `deleteMany` still 204). Probe Part F simulates via
        `window.__echotypeSimulateCognitoDeleteFailOnce` (local smoke only).
      - Probe `auth-phase5-probe.mjs`: Part D delete UI guards; Part E full delete;
        Part F Cognito-fail retry (destructive; dedicated test user).
  20. **Phase 6 shipped** (`354c1b7`, Accepted 2026-07-05): Onboarding seed hook for
      new authed users with zero courses.
      - **Catalog**: `OnboardingCatalog` in `packages/shared/src/onboardingCatalog.ts`
        (versioned; collections with optional `description` + standalone courses;
        stable IDs namespace `8001`; `validateOnboardingCatalog` at import). Guest store
        reconciles against current catalog on load (`mergeOnboarding`).
      - **Schema**: `User.onboardingSeededAt DateTime?` — means the seed **hook resolved**
        (materialized OR waived), not strictly "rows were inserted". Comment on field +
        `decideOnboardingSeed` document the four-step order.
      - **POST `/api/onboarding/seed`** (JWT required): (1) `onboardingSeededAt !== null`
        → 204; (2) catalog empty → 204 no write; (3) `courseCount > 0` → set
        `onboardingSeededAt` (waive) → 204; (4) `courseCount === 0` + non-empty catalog
        → `materializeOnboardingForUser` + set `onboardingSeededAt` → 204. Transaction
        re-checks under lock for idempotency.
      - **Web**: `useOnboardingSeed` in `AppLayout` after `auth status === 'authenticated'`;
        calls `api.seedOnboarding()` once per session when hook not yet resolved.
        `GET /api/account` returns `onboardingSeededAt`.
      - **Owner content (6.2)**: Beyond English → Deer Enclosure; Great Speeches →
        Gettysburg Address; standalone Stray Birds 49, Sonnet 18, Russell, Gibran On Love.
      - Probe `auth-phase6-probe.mjs` (guest catalog reconcile + optional Cognito seed).
      - **Auth capability complete**; Custom domain capability next (STATE).
- Rejected alternatives:
  - email as `users` PK — blocks future Google account linking.
  - Post-login nickname modal — extra “verified but incomplete profile” state complicates
    onboarding trigger and list UX.
  - Cognito Hosted UI as primary UX — SPA owns forms; pool client still env-configured.
  - Pinning or auto-replacing EC2 on every AL2023 AMI publish — accidental instance
    replacement during Phase 1 apply; addressed by `lifecycle { ignore_changes = [ami] }`
    (`0018106`); OS updates are deliberate maintainer actions.
- Consequences:
  - Auth capability active; Phase 5 next (account management). Web: open browse under
    AppLayout; account collection/session writes gated (!isGuest UI,
    useRequireAuthAction, disabled Save) — not full-site `RequireAuth`.
  - Phase 6 blocked on owner onboarding seed content (STATE reminder); catalog data in
    `prisma/fixtures/courseCatalog.ts`.
  - Do not deploy Phases 2–3 to prod without Phase 4 Web auth (401 wall for browser).
  - Unrelated `terraform apply` should use `-target` for Cognito-only changes until AMI
    lock is on all environments, or rely on `0018106` lifecycle on `aws_instance.app`.
  - Phase 4 shipped (`7786f03`): browser can browse without login; Phases 2–4 bundle
    ready for prod when owner chooses (STATE recommends after Phase 5 for complete auth
    UX). Phase 5 next. Phase 6 still blocked on owner seed content.
- Supersedes / superseded-by: none

---

## ADR-0016 — Typing-page note bubble width extension (post-layout, pixel caps)
- Status: Accepted (2026-07-06)
- Commit/PR anchor: b2b6ea3
- Plain summary: On the typing page, annotation note bubbles may widen to the
  right into free line space so more note text fits within two lines; extension
  runs after charEdges layout, never moves bubble `left`, and stays gated off
  elsewhere (editor preview unchanged).
- Context: Note bubbles default to the annotated phrase width from ADR-0002
  charEdges. Long note text is truncated by the existing two-line line-clamp
  even when empty pixels remain to the right on the same visual line. Mixed
  English/CJK note text needs word-aware wrap simulation, not character-count
  heuristics, to decide how wide a bubble must be.
- Decision:
  1. **Post-layout pass** — After `buildLineData`, invoke `extendNoteWidths` once
     per visual line on the notes already placed on that line. Input positions
     come from charEdges; this pass only adjusts `width`, never `left` or line
     assignment (cross-line host selection stays in `buildLineData`).
  2. **Trigger** — Extend only when the note text does not already fit within
     `NOTE_MAX_LINES` (2) at the current phrase width **and** either (a) there is
     no next bubble on the line, or (b) the gap to the next bubble exceeds
     **24px** (`extendThresholdPx`, overridable via opts). Adjacent annotated
     phrases (gap ≈ 0) therefore stay at phrase width with no forced spacing.
  3. **hardCap (priority caps)** — Maximum extension is the lesser of:
     container content width minus bubble `left` (line right edge = container
     width, not last glyph edge), and — when a next bubble exists — next bubble
     `left` minus **4px** (`minGapPx`). Priority is enforced by this cap, not by
     a separate desired-width formula: stay inside the line > keep 4px before
     the next bubble > show as much text as possible.
  4. **Width search** — Binary search integer widths in `[currentWidth, hardCap]`
     for the smallest width where a greedy wrap simulation fits within
     `NOTE_MAX_LINES`. English breaks at spaces; CJK breaks per character.
     Canvas `measureText` (note font from container `getComputedStyle`) supplies
     pixel widths without DOM reflow. Add **2px** slack (`wrapSlackPx`) to the
     found width, capped at `hardCap`. If text still does not fit at `hardCap`,
     extend to `hardCap` and rely on the renderer's native line-clamp ellipsis.
  5. **Scope gate** — `AnnotatedText` exposes `extendNotes` (default `false`);
     only `TypingPage` passes `true`. `CourseEditorModal` preview and
     `AnnotatedTextEditor` are unchanged.
  6. **Tests** — Pure-function unit tests in `noteExtension.test.ts`; npm script
     `test:layout`.
- Rejected alternatives:
  - `fullTextPx / maxLines` as desired width — underestimates English because
    words cannot break mid-token; caused false truncation (e.g. Gibran On Love).
  - Extension inside charEdges / `useTextMeasurement` — would alter the ADR-0002
    measurement path re-measured on layout change.
  - Unconditional extension in `AnnotatedText` — would change editor preview
    without an explicit product decision.
- Consequences:
  - Typing-page overlays use more horizontal space; charEdges measurement and
    per-keystroke performance profile unchanged (extension runs in `lineData`
    memo, not in the measurement hook).
  - Thresholds and slack are opts on `extendNoteWidths` for tuning without
    algorithm changes.
  - Future editor parity requires an explicit opt-in (same prop or separate ADR).
- Supersedes / superseded-by: none

---

## ADR-0017 — Typing-page vertical layout: viewport-anchored passage max-height
- Status: Accepted (2026-07-06)
- Commit/PR anchor: 48bd5b3 (`7ad406c` introduced viewport-height shell; `48bd5b3` final auto-fit formula)
- Plain summary: The typing page sizes the passage scroll box from the viewport
  minus measured input and stats panels so short courses keep passage tight to the
  input while long courses scroll inside the box with stats/buttons visible on
  first paint—no sticky footer and no flex-grown empty gap between passage and input.
- Context: Long passages pushed the input and stats off-screen. An interim fix
  (`7ad406c`) locked the route to `h-dvh`, gave the passage container `flex-1`,
  and scrolled inside it—restoring input visibility for long text but leaving a
  large empty flex gap between a short passage and the input on tall displays.
  Guest browse and short poems made a sticky stats footer feel wrong; product
  accepted normal document flow for stats with first-screen visibility on long
  passages instead of a global “stats always pinned” rule.
- Decision:
  1. **Passage cap** — `usePassageMaxHeight` sets `max-height` on the passage
     scroll container (content-sized below the cap, `overflow-y-auto` at cap).
     Formula (viewport-anchored):
     `innerHeight − passageTop − inputPanelHeight − statsPanelHeight − 24px`
     where `24px` is inter-region spacing (`gap-2` + `gap-3`, rounded up)—not
     reserved Stats space; Stats height is measured separately.
  2. **ResizeObserver** — Observe `inputPanel`, `statsPanel`, and layout root;
     recompute on window resize and when description/timer/stats expand or
     collapse changes chrome height.
  3. **Stats placement** — Normal flow directly under the input workspace; not
     `position: sticky`. Short passages: stats follow input with only page
     `gap-3`; extra whitespace may sit below stats. Long passages: cap keeps
     stats/buttons in the viewport without page scroll on entry.
  4. **Route shell** — Typing route uses `min-h-dvh` and `main { overflow-y-auto }`
     instead of locking `html/body` overflow; page scroll remains available when
     content exceeds the viewport (e.g. `lastSaved` banner).
  5. **Passage cursor scroll** — Existing `scrollPassageToTypingCursor` unchanged;
     scrolls inside the capped passage box.
  6. **Info tooltips** — Shared `InfoTooltip` with `placement: 'top' | 'bottom'`;
     WPM help in the stats bar uses `top` (opens upward near viewport bottom);
     Immersive help keeps `bottom`.
- Rejected alternatives:
  - Passage `flex-1` fill — fixes long text but blows vertical gap on short text.
  - `flex-1` spacer between input and stats — pushes stats to viewport bottom on
    short courses; conflicts with “stats follow input”.
  - Sticky stats footer — rejected for guest/short-course UX.
  - `max-height` without stats reservation — long text hid stats below fold.
  - Portal/auto-flip tooltips for WPM — fixed `placement="top"` sufficient.
- Consequences:
  - Implementation: `apps/web/src/lib/usePassageMaxHeight.ts`, `TypingPage.tsx`,
    `AppLayout.tsx`, `InfoTooltip.tsx`.
  - `statsPanel` ref must wrap the full stats/buttons/`lastSaved` block so height
    changes trigger recalculation.
  - Very short viewports still clamp at `min 120px` passage height; edge layouts
    may need minor scroll.
- Supersedes / superseded-by: none (refines interim `7ad406c` layout approach in code only; no prior ADR flipped)

---

## ADR-0018 — Course editor: client-side .txt import with `{phrase}{annotation}` markers
- Status: Accepted (2026-07-06); partially superseded by ADR-0047 (2026-12-21)
- Commit/PR anchor: aa65d7d
- Plain summary: Users can load course text from a local .txt file in the editor;
  plain text fills the content field only, while an optional `{phrase}{annotation}`
  marker format can pre-fill annotations in one step — all parsing stays in the
  browser with no file upload.
- Context: Authors preparing longer passages with many annotations need a faster
  path than picking each span in Step 3. Uploading files to the server would add
  API surface, storage, and cost for a create-time convenience that only needs
  the parsed `content` + `AnnotationInput[]` the editor already sends on save.
- Decision:
  1. **Pure client import** — Step 1 "Import from .txt" uses a hidden file input
     and `FileReader`; no new API route or cloud storage.
  2. **Shared parser** — `parseAnnotatedTxt(raw, mode)` lives in
     `packages/shared/src/parseTxtImport.ts` as a pure function (guest + authed,
     unit-tested via `pnpm --filter @echotype/shared test`).
  3. **Marker syntax (v1)** — Adjacent `{phrase}{annotation}` pairs only; phrase
     text is written into `content` at scan position; the second brace pair is
     the annotation text. No escape syntax; `{` / `}` cannot appear in plain text
     (stray `}` is an error). Output indices are UTF-16 code units with inclusive
     `endIndex`, matching `CreateCourseInput` / `buildPayload()` — no schema or
     API change.
  4. **Parse-time prechecks** — Syntax errors and shared business rules
     (`NOTE_TEXT_MAX`, `MAX_ANNOTATIONS`, mode length, control characters,
     whitespace anchors) fail at import with line-numbered messages, reusing
     shared constants and validators — not deferred to Step 4 save.
  5. **Editor integration** — `importParsed` replaces content + staged annotations,
     advances `contentBaseline` (import must not trigger Phase 4 review), sets
     `needAnnotation` when markers produced annotations; Step 2 hides the
     Yes/No choice when annotations are already staged; overwrite confirm when
     existing content/annotations would be replaced.
- Rejected alternatives:
  - Server upload + parse endpoint — unnecessary cost and API surface for a
    create-time convenience.
  - Parser only in `apps/web` — duplicates contract risk; guest catalog editor
    needs the same path.
  - Defer business-rule checks to save — errors lose line-number mapping to the
    source `.txt`.
  - v1 escape syntax for literal `{` in plain text — deferred; unclosed `{`
    covers pasted mistakes.
- Consequences:
  - Implementation: `parseTxtImport.ts`, `useCourseEditor.importParsed`,
     `CourseEditorModal` Step 1 UI + `InfoTooltip` `align="end"` for right-edge
     tooltips.
  - Future v2 (escape, multi-line markers, other formats) must extend or
     supersede this ADR; do not silently change marker pairing rules.
  - Plain-text import still runs mode-length validation; authors cannot import
    text that violates the locked course mode without fixing the file or mode.
- Supersedes / superseded-by: none

---

## ADR-0019 — Typing page: client-side Export .txt backup (inverse of ADR-0018)
- Status: Accepted (2026-07-06); clarified by ADR-0035 (2026-07-21)
- Commit/PR anchor: a0cbf80
- Plain summary: On the typing page, users can download a local `.txt` backup of the
  current course; annotations appear as `{phrase}{annotation}` pairs in the file
  body, with title and description in a fixed two-line header — all in the
  browser, no upload.
- Context: Import (ADR-0018) lets authors load marked text into the editor; users
  also need the reverse path to back up courses they already saved. The typing
  page already holds `title`, `description`, `content`, and `annotations` from
  the existing course fetch — serializing locally avoids new API routes and AWS
  cost.
- Decision:
  1. **Pure client export** — Typing page "Export .txt" builds text in memory and
     triggers download via `Blob` + `URL.createObjectURL`; no server write.
  2. **Shared serializer** — `serializeAnnotatedTxt` in
     `packages/shared/src/serializeTxtExport.ts` is the inverse of
     `parseAnnotatedTxt`: sort annotations by `startIndex`, emit
     `{slice}{noteText}` for each range, then append trailing plain text.
     Round-trip property: body (after header) re-parses to identical
     `content` + `AnnotationInput[]` (unit-tested).
  3. **Fixed header (v1)** — Always exactly two lines plus a blank separator:
     `title: …`, `description: …` (empty value when none), then body. Newlines
     inside `description` collapse to spaces so the header stays two lines.
     Header is backup metadata only — the importer (ADR-0018) does not read it;
     re-import requires manually deleting the first two header lines (v1).
  4. **Filename** — `sanitizeTxtFilename(title)` → `{title}.txt`, replacing
     filesystem-illegal characters; fallback `course.txt` when title cleans empty.
  5. **UI** — Button on typing page header (opposite `← Back`), text-link style
     with underline; compact `InfoTooltip` (`size="sm"`) explains marker format
     and re-import steps.
- Rejected alternatives:
  - Server-side export endpoint or S3 — unnecessary for backup; same zero-cost
    rationale as ADR-0018 import.
  - Importer auto-strips `title:`/`description:` header — deferred; keeps import
    parser single-purpose and header format free to evolve.
  - Omit empty `description:` line — rejected; fixed two-line header is easier
    to scan and document.
- Consequences:
  - Implementation: `serializeTxtExport.ts`, `TypingPage` export handler,
     `InfoTooltip` `size` prop.
  - Courses whose plain `content` contains `{`/`}` export fine for backup but
    cannot round-trip through import (same v1 limit as ADR-0018).
  - Future header-aware import or escape syntax needs a new ADR; do not extend
    the serializer header format without one.
- Supersedes / superseded-by: none (complements ADR-0018; shared marker syntax)

---

## ADR-0020 — Typing page: forgiving mode (relaxed alignment grading)
- Status: Accepted (2026-07-06); partially superseded by ADR-0046 (2026-12-21)
- Commit/PR anchor: 53d31c3 (`3ad0bbf` tooltip copy)
- Plain summary: Optional typing-page toggle relaxes accuracy grading — spaces,
  punctuation, and Latin letter case do not count as errors — while sync,
  progress, and char-based metrics stay the same as strict mode; preference is
  client-only (localStorage), not stored per session row.
- Context: Learners wanted lower-pressure practice without changing how they
  move through the passage or how WPM/charCount are defined. Product rejected
  auto-skipping spaces/punctuation (cursor must still visit every target index)
  and rejected persisting a per-session mode flag in the DB for MVP.
- Decision:
  1. **`AlignMode`** — `'strict'` (default) vs `'forgiving'`. Shared helpers in
     `apps/web/src/lib/typingAlign.ts` take optional `mode`.
  2. **Same sync walk** — `syncTypedToTarget`, `alignedProgress`, and
     `isPassComplete` use the strict index walk in both modes (ADR-0007 newline
     skip unchanged). Forgiving does **not** auto-advance past ignorable target
     characters.
  3. **Grading rules (forgiving only)** — `countAlignedErrors` and
     `buildTargetStatuses`:
     - **Ignorable target** — Unicode whitespace (`\p{Z}`, incl. space/tab/CR/LF)
       or punctuation (`\p{P}`): any typed character at that aligned index is
       correct.
     - **Core target** — letter (`\p{L}`) or number (`\p{N}`): must match;
       Latin↔Latin compares case-insensitively (`toLocaleLowerCase('en')`);
       other scripts exact.
     - Typed `\n` when target is not `\n` still counts as an error (same as
       strict `wrong-enter` display path).
  4. **Stats contract** — Live and persisted accuracy/error formulas unchanged
     (STATS.md §1.5, §2): denominators remain `typed.length` / `charCount`;
     numerators use forgiving `countAlignedErrors` when the toggle is on.
     Completed-loop `sessionErrorCount` uses mode at pass completion; Save uses
     mode at persist for the trailing partial buffer.
  5. **Mid-session toggle** — `alignMode` is reactive React state; switching
     re-grades the full current `typed` buffer immediately (not forward-only).
  6. **Persistence of preference** — `FORGIVING_MODE_STORAGE_KEY`
     (`echotype-forgiving-mode`); no `alignMode` column on `TypingSession`.
  7. **UI** — `TypingModeSwitch` beside Immersive; user-facing InfoTooltip
     explains lower-pressure grading (ignores spaces, punctuation, English case).
- Rejected alternatives:
  - Auto-skip ignorable target indices — hides punctuation/spacing from practice;
    rejected after UX review (cursor must type through each index).
  - Per-keystroke mode snapshot — deferred; reactive full-buffer re-grade is
    simpler for MVP.
  - Store forgiving flag on `TypingSession` — unnecessary for MVP analytics.
  - Course-locale-specific case rules — Latin case fold only; CJK/exact elsewhere.
- Consequences:
  - Implementation: `typingAlign.ts`, `typingAlign.test.ts`, `typingSurface.ts`,
    `TypingPage.tsx`, `AnnotatedText.tsx` (`skipped-ignorable` style reserved).
  - Saved sessions saved under forgiving mode are not labeled forgiving in the DB;
    historical rows remain strict-graded.
  - Toggling before Save can change displayed live accuracy without new keystrokes.
- Supersedes / superseded-by: none (extends ADR-0006/0007 grading only; sync unchanged)

---

## ADR-0021 — Immersive mode: passage refocus and amber unfocused hint
- Status: Accepted (2026-07-07)
- Commit/PR anchor: 3d0f3e9
- Plain summary: When immersive mode hides the typing box, a light amber overlay
  on the passage shows that the hidden textarea lost focus; clicking the passage
  refocuses input. Passage drag-select/copy is intentionally disabled in
  immersive; viewing or copying typed input requires turning immersive off.
- Context: The hidden textarea (`opacity-0`, `pointer-events-none`) gives no
  visible caret. Clicks on stats, timer, or mode switches blur the textarea and
  keystrokes no longer register, with no recovery affordance besides disabling
  immersive. ADR-0008 already notes IME candidates may render off-screen.
- Decision:
  1. **Focus tracking** — Textarea `onFocus` / `onBlur` drive UI state; initial
     `typingInputFocused = true` to avoid a first-paint hint flash.
  2. **Unfocused hint** — When immersive and textarea is not focused, render a
     `pointer-events-none` overlay on the passage (`bg-amber-50/70`, `inset-0`,
     `rounded-md`). Amber matches annotation palette; avoids error-red typing
     colors and hard-to-see gray rings (outer rings clip under passage
     `overflow-y-auto`).
  3. **Refocus** — Passage `mousedown` (immersive only): skip targets inside
     `[role="button"]` (annotation notes); `preventDefault()` then
     `textarea.focus({ preventScroll: true })`.
  4. **Helper copy** — "click the passage to type"; do not promise "start typing"
     when unfocused (keys do not reach the textarea without focus).
  5. **Passage selection** — `preventDefault` on mousedown blocks drag-select and
     copy of passage text in immersive; product accepts this tradeoff.
  6. **Immersive off** — No overlay, no passage handler, helper hidden; unchanged
     from pre-ADR behavior.
  7. **Deferred** — Global keydown refocus without clicking the passage.
- Rejected alternatives:
  - Gray `ring` on passage border — too faint on white; outward ring clipped by
    scroll container overflow.
  - Red ring — conflates with wrong-character color; feels punitive for a
    low-pressure mode.
  - Remove `preventDefault` to restore passage drag-select — rejected after
    acceptance; refocus reliability and immersive-as-typing-only scope.
  - Global keydown refocus — first keystroke often lost on focus swap; deferred.
- Consequences:
  - Implementation: `TypingPage.tsx` only; overlay uses
    `data-testid="immersive-passage-unfocused"` when visible.
  - Users who need passage copy or visible typed draft must turn immersive off
    (helper states the latter).
- Supersedes / superseded-by: none (refines immersive UX noted in ADR-0008; no ADR flip)

---

## ADR-0022 — Custom domain: echotype.ink via ACM (us-east-1) and CloudFront alias
- Status: Accepted (2026-07-08)
- Commit/PR anchor: 8cca01c
- Plain summary (owner reads this): Production is served at **https://echotype.ink**.
  An ACM certificate in us-east-1 covers the apex and wildcard; Porkbun hosts DNS
  (validation CNAME + apex ALIAS to CloudFront). Terraform sets CloudFront alternate
  domain name, SSM `WEB_ORIGIN`, and Cognito callback/logout URLs from `custom_domain`.
- Context: Auth (ADR-0015) required config-driven public URLs; Google sign-in was
  blocked until a stable hostname. Cloud deploy (ADR-0003) used `*.cloudfront.net`.
  Owner purchased **echotype.ink** at Porkbun (Cloudflare-powered DNS, no nameserver
  migration).
- Decision:
  1. **Canonical hostname** — apex `https://echotype.ink` only; no `www` CloudFront
     alias in Phase 1.
  2. **ACM** — `aws_acm_certificate` in **us-east-1** (CloudFront requirement);
     `echotype.ink` + `*.echotype.ink`; DNS validation CNAME added manually in
     Porkbun (not Route53).
  3. **Terraform apply order** — two-step: (a) `terraform apply
     -target=aws_acm_certificate.web`, add validation CNAME, wait until `ISSUED`;
     (b) full apply for `aws_acm_certificate_validation`, CloudFront alias + ACM
     viewer certificate, SSM `WEB_ORIGIN`, Cognito app-client URLs.
  4. **Traffic DNS** — edit existing Porkbun apex **ALIAS** (parking
     `pixie.porkbun.com` → `d3a9mgremswg7d.cloudfront.net`); add traffic DNS only
     after CloudFront status `Deployed`. Run `deploy.yml` after DNS cutover (health
     check uses SSM `WEB_ORIGIN`).
  5. **Config** — `variable custom_domain` (default `echotype.ink`);
     `local.web_origin = "https://${var.custom_domain}"` feeds SSM and Cognito;
     `dev_web_origin` (`http://localhost:5173`) unchanged.
  6. **Phase 1 shipped** (`8cca01c`): prod verified — site load, `/api/health`,
     login, logout on https://echotype.ink.
- Rejected alternatives:
  - `www` as canonical with apex redirect — deferred; apex only for MVP.
  - ACM in ap-southeast-2 — invalid for CloudFront custom certificates.
  - Route53 hosted zone — unnecessary while DNS stays at Porkbun.
  - Single terraform apply before cert validation completes — two-step apply reduces
    plan risk and matches manual Porkbun CNAME workflow.
  - Keeping `*.cloudfront.net` in Cognito callbacks after cutover — removed; old
     CloudFront URL may still serve the app but is not an authorized callback URL.
- Consequences:
  - Custom domain capability Phase 1 complete; Google sign-in unblocked for Auth
    follow-up (STATE Known debt).
  - Porkbun `*.echotype.ink` CNAME may still point to parking; only apex is in prod.
  - Outputs: `site_url` (canonical), `cloudfront_url` (default domain, debug/transition).
  - Infra: `infra/acm.tf`, provider alias `aws.us_east_1` in `infra/versions.tf`.
- Supersedes / superseded-by: none (extends ADR-0003 hostname; fulfills ADR-0015 §7
  prod URL path)

---

## ADR-0023 — Ops Phase 1: Sentry error reporting (web + API)
- Status: Accepted (2026-07-09)
- Commit/PR anchor: f2fb0d5
- Plain summary: Production errors from the React SPA and Fastify API are reported to
  Sentry (`echotype-web` + `echotype-api`). DSNs live in SSM; CI uploads web source maps
  via GitHub Secret `SENTRY_AUTH_TOKEN`. CloudWatch and API rate limiting stay deferred.
- Context: Ops & safety capability (STATE); custom domain at https://echotype.ink
  (ADR-0022). Owner needed client/server visibility before external sharing and
  disclaimer work (Phase 2).
- Decision:
  1. **Projects** — two Sentry projects: `echotype-web`, `echotype-api` (org `echotype`).
  2. **SDKs** — `@sentry/react` (Vite build + router error boundary) and `@sentry/node`
     (Fastify `setErrorHandler`; Zod validation 400 not reported).
  3. **Secrets** — `SENTRY_DSN_WEB` (SSM String, CI → `VITE_SENTRY_DSN`);
     `SENTRY_DSN_API` (SSM SecureString, EC2 `deploy/.env` → `SENTRY_DSN`);
     `SENTRY_AUTH_TOKEN` (GitHub Secret only, source-map upload).
  4. **Releases** — `SENTRY_RELEASE` = deploy git sha (`github.sha` web;
     `git rev-parse HEAD` on EC2 for API).
  5. **Sampling** — `tracesSampleRate: 0` (errors only in Phase 1).
  6. **Web source maps** — `@sentry/vite-plugin` when `SENTRY_AUTH_TOKEN` set;
     `filesToDeleteAfterUpload` + `s3 sync --exclude "*.map"`; no maps published.
  7. **API runtime** — keep `tsx src/server.ts` in cloud compose; no API source-map
     upload in Phase 1.
  8. **Acceptance probes** — web: `?sentry_test=1` (prod + DSN); API:
     `GET /api/debug/sentry` only when `SENTRY_DEBUG=1` on the instance (removed after
     probe); `ops-sentry-probe.mjs` scripts for local/CI smoke.
  9. **Scrubbing** — `beforeSend` strips `Authorization` / `Cookie` headers.
  10. **Deferred** — CloudWatch structured logging/alarms and API rate limiting
      (STATE Phase 2 note; revisit when user volume warrants).
- Rejected alternatives:
  - Single combined Sentry project — split for alert/release clarity.
  - Browser tracing in Phase 1 — errors-only MVP.
  - API `node dist/` + source maps in Phase 1 — scope; tsx stacks sufficient.
  - Permanent public debug route — env-gated only.
- Consequences:
  - Terraform: `infra/ssm.tf` DSN parameters; `github_deploy` IAM reads
    `SENTRY_DSN_WEB`.
  - Prod verified: web and API probe issues in Sentry; web release artifacts include
    source files.
- Supersedes / superseded-by: none

---

## ADR-0024 — Ops Phase 2: Privacy policy, footer, and page-status polish
- Status: Accepted (2026-07-09)
- Commit/PR anchor: fec3519
- Plain summary: Public `/privacy` policy, sticky `SiteFooter` on AppLayout and auth
  layouts (not Typing), register consent line, shared loading/empty/error components,
  and list/detail/account error polish. Google user-data disclosure deferred to Google
  sign-in capability. Ops & safety capability complete; CloudWatch and API rate limiting
  remain Known debt.
- Context: Ops & safety Phase 2 (STATE); Sentry Phase 1 shipped (ADR-0023). Custom domain
  at https://echotype.ink (ADR-0022). Privacy page is a prerequisite for future Google
  OAuth brand verification; Google-specific policy copy ships with Google sign-in.
- Decision:
  1. **Legal routes** — `/privacy` only (no `/terms`); structured copy in
     `apps/web/src/content/legal/privacy.ts`; contact `dennygan.nz@gmail.com`.
  2. **Register consent** — static agree line + link to `/privacy`; no checkbox.
  3. **Footer** — `SiteFooter` on AppLayout and `AuthLayout`; **no footer on Typing**
     (`/courses/:id/type`); sticky bottom via flex layout + `mt-auto`.
  4. **Page status** — shared `PageLoading`, `PageEmpty`, `PageError`, `NotFoundPage`;
     `describeQueryError` in `lib/apiErrors.ts`; global `*` → `NotFoundPage`.
  5. **Polish scope** — `CourseListPage` (isError before isEmpty), `CollectionDetailPage`
     (404 vs network error), `TypingPage`, `AccountPage`, `SentryRouteError`.
  6. **Probes** — `test:ops-phase2`, `ops-phase2-probe.mjs`; web-only deploy (`deploy-web`).
  7. **Deferred** — Google Sign-In user-data disclosure in privacy policy; CloudWatch
     and API rate limiting (Known debt; ADR-0023 §10).
  8. **Capability close** — Ops & safety marked complete after Phase 2 prod acceptance;
     active capability → Google sign-in.
- Rejected alternatives:
  - `/terms` route in Phase 2 — not required for MVP or Google basic-scope verification.
  - Register checkbox — static line sufficient for email/password signup.
  - Footer on Typing page — immersive UX; `/privacy` reachable via direct URL or other routes.
  - Placeholder privacy copy — full policy in repo from day one.
- Consequences:
  - Prod verified: https://echotype.ink/privacy (`deploy-web` after `fec3519`).
  - Google sign-in capability unblocked for IdP work; privacy Google-data section added
    when that capability ships.
- Supersedes / superseded-by: none

---

## ADR-0025 — Google sign-in Phase 1: GCP OAuth + Cognito Google IdP (infra only)
- Status: Accepted (2026-07-10)
- Commit/PR anchor: 4ac791d
- Plain summary: Google federated sign-in is wired at the identity layer — GCP OAuth Web
  client, Cognito Hosted UI domain `echotype-ink`, Google IdP on the existing user pool,
  and SPA OAuth settings for authorization-code flow. No web login button or `/auth/callback`
  handler yet; manual Hosted UI acceptance lands on SPA 404 with `?code=...` until Phase 2.
- Context: Google sign-in capability Phase 1 (STATE); custom domain at https://echotype.ink
  (ADR-0022); privacy footer shipped (ADR-0024). Owner approved infra-first: secret stays
  in Terraform only; shared URL builders + probes before web UX.
- Decision:
  1. **Cognito domain** — prefix `echotype-ink` →
     `https://echotype-ink.auth.ap-southeast-2.amazoncognito.com`.
  2. **Google secret placement** — `google_oauth_client_id` + `google_oauth_client_secret`
     in `infra/terraform.tfvars` only; wired into Cognito Google IdP. **Not** SSM, EC2,
     or API env (documented in `deploy/README.md`).
  3. **IdP attribute mapping** — `email` and `name` only. Do **not** map `username` to
     `email` when the pool uses `username_attributes = ["email"]` (AWS rejects; fixed in
     `4ac791d`).
  4. **SPA client OAuth** — callback `https://echotype.ink/auth/callback` (+ dev origin);
     `supported_identity_providers` includes Google when tfvars set; authorization code
     flow with `openid email profile`.
  5. **GCP redirect URI** — register `terraform output -raw google_oauth_redirect_uri`
     (`…/oauth2/idpresponse` on the Cognito domain).
  6. **Shared contracts** — `packages/shared/src/cognitoOAuth.ts` (Hosted UI base URL,
     Google IdP redirect URI, authorize URL builder) + unit tests.
  7. **Acceptance** — `auth-google-phase1-probe.mjs` Part A (unit tests), Part B
     (`PROBE_AWS=1` read-only Cognito), Part C (`PROBE_MANUAL=1` browser Hosted UI →
     `/auth/callback?code=...` 404 OK). Email/password regression: manual prod login or
     `auth-phase4-probe` Part B.
  8. **Out of scope (Phase 2+)** — web Google button, `/auth/callback` token exchange,
     account linking, `privacy.ts` Google disclosure, Google brand verification.
- Rejected alternatives:
  - Store Google client secret in SSM/EC2 — unnecessary exposure; Cognito holds federation secret.
  - Map `username = "email"` on Google IdP — invalid for email-as-username pools.
  - Ship web callback in Phase 1 — infra acceptance first; keeps deploy surface small.
  - Custom Cognito domain on `echotype.ink` — Hosted UI prefix sufficient for MVP.
- Consequences:
  - Terraform outputs: `cognito_domain_prefix`, `cognito_hosted_ui_base_url`,
    `google_oauth_redirect_uri`.
  - Prod verified: Google sign-in via Hosted UI; callback 404 until Phase 2.
  - Active phase → Google sign-in Phase 2 (web + linking).
- Supersedes / superseded-by: IdP `name` mapping later removed in ADR-0026 (G4A).

## ADR-0026 — Google sign-in Phase 2: web OAuth, email linking, nickname, G1–G5
- Status: Accepted (2026-07-10)
- Commit/PR anchor: 32c8107
- Plain summary: Google sign-in is live in the SPA — Hosted UI button, `/auth/callback`
  code exchange, email-first forced linking (AdminLink then delete orphan `Google_*`),
  preserve native nickname / sync `email_verified`, and blocking NicknameSetupModal for
  pure-Google users with empty name. Follow-up fixes (self-link, OAuth errors, register
  email guard) sit under ADR-0027 / later shas on the same capability.
- Context: Phase 1 (ADR-0025) left Hosted UI landing on SPA 404. Cognito creates a
  separate federated user (`Google_<sub>`) on first Google entry; email/password natives
  use email-as-username. Same email can exist as two Cognito users until app linking runs.
  Owner accepted G1A–G5A product fixes during Phase 2 acceptance.
- Decision:
  1. **Web OAuth** — Login/Register Google button → Cognito Hosted UI
     (`identity_provider=Google`, `prompt: login select_account`, `max_age: 0`);
     `/auth/callback` exchanges code and continues session. Google button does **not**
     autofill from the login Email field (hintEmail removed after autofill broke signup).
  2. **Email-first linking (Way X)** — After federated tokens: look up Postgres
     `users.email`. If a row exists and `users.id !==` current Cognito `sub`, and a
     native Cognito user exists for that id: **AdminLinkProviderForUser first**, then
     **delete** the orphan `Google_*` user (`linkThenDeleteOrphan`). Never delete-then-link.
     Repeat Google-only sign-in (`users.id === claims.sub`) → `already_linked` (no self-link).
  3. **G1A nickname** — After link / federated sync, preserve Postgres nickname; do not
     let Google `name` overwrite L2. Nickname writes go through API
     `AdminUpdateUserAttributes` (SPA `updateAttributes` lacks
     `aws.cognito.signin.user.admin` after OAuth).
  4. **G2A email_verified** — After link / `already_linked`, sync Cognito
     `email_verified=true` for the destination user.
  5. **G3A pure Google nickname** — New Google-only users get empty `name` and a blocking
     `NicknameSetupModal` (not redirect to `/account?setup=nickname`).
  6. **G4A IdP mapping** — Remove Google IdP `name` mapping in Terraform (email only).
     Updates ADR-0025 decision 3. Ignore Cognito `username=sub` plan drift (known harmless).
  7. **G5A link order + isGoogleLinked** — Link before orphan delete; fix linked-session
     detection; IAM includes `AdminUpdateUserAttributes`.
  8. **Post-login default** — When no `next`, land on `/` (not `/courses/short`).
  9. **Out of scope** — Privacy Google disclosure + brand verification (Phase 3);
     sticky Google account picker is UX friction only (select_account already set; no fix).
- Rejected alternatives:
  - Delete orphan before AdminLink — loses DestinationUser if link fails; code uses
    link-then-delete.
  - Client-side Cognito `updateAttributes` for nickname after Google OAuth — fails without
    admin scope; use API Admin path.
  - Prefill Google authorize with login-form email — caused Hosted UI / signup autofill bugs.
- Consequences:
  - Existing email/password users keep one EchoType account when they later use Google.
  - Pure Google users get a Cognito `Google_*` username until/unless linked; Postgres
    `users.id` remains Cognito `sub`.
  - Follow-ups on same capability: `4c51639` (self-link), `ff2b004` (no hintEmail),
    `5ee7d54` / `99dcd68` (register email guard + copy) — identity SSoT in ADR-0027.
- Amendment (2026-07-17, `c49b890`): Decision 2's absolute "Never delete-then-link" is
  **partially superseded** for the Hosted UI path where a confirmed native Cognito user
  exists but Postgres has not materialized yet. Cognito creates the orphan `Google_*`
  user before the API sees tokens, so the first `AdminLinkProviderForUser` always fails
  with `InvalidParameterException` ("Merging is not currently supported…"). Recovery is
  still link-first: catch that specific message → delete orphan → retry link once. Other
  paths keep link-then-delete; the product did **not** switch to global delete-first.
- Amendment (2026-07-17, `b268219`): Decision 1's `prompt: login select_account` +
  `max_age: 0` still applies to **user-initiated** Continue with Google. Automatic legs
  (post-link reauth and stale-session retry) pass `{ autoReuse: true }` and omit
  `prompt`/`max_age` so EchoType does not force a second picker. Google may still show
  its own chooser (see ADR-0027 addendum). Decision 9's "sticky picker / no fix" refers
  to the user-initiated path only.
- Supersedes / superseded-by: Partially updates ADR-0025 IdP attribute mapping (`name` removed).
  Decision 2 partially superseded by amendment above (`c49b890`).

## ADR-0027 — Account identity: Postgres email as the single source of truth across all sign-in paths
- Status: Accepted (2026-07-11)
- Commit/PR anchor: 5ee7d54
- Plain summary: Account ownership is decided by Postgres `users.email` (globally unique),
  not by Cognito. Any sign-in path that creates or links an account must look up that email
  first. Register duplicate prevention is app precheck plus PreSignUp Lambda. Future IdPs
  must follow the same rule and enumerate Cognito coexistence shapes before shipping.
- Context: Cognito allows the same email on multiple users (federated `Google_<sub>` and
  native email-as-username are independent). Cognito does not reject SignUp solely because
  another user already has that email attribute. Relying on `UsernameExistsException` or
  `AdminGetUser` alone cannot answer “does EchoType already own this email?”
- Decision:
  1. **`users.email` is authoritative** for account uniqueness; **`users.id` = Cognito `sub`**.
  2. **Any login path** creates or links only after Postgres email lookup:
     - Row exists → attach to existing `users.id` (Google Way X: AdminLink then delete orphan;
       see ADR-0026).
     - No row → new user.
  3. **Register must block same-email duplicates**: application precheck
     (`POST /api/auth/email-status` via Cognito `ListUsers`) for UX + **PreSignUp Lambda**
     (`PreSignUp_SignUp` and `PreSignUp_AdminCreateUser`) as hard stop. Copy:
     `An account with this email already exists.`
  4. **`PreSignUp_ExternalProvider` is allowed** even when email already exists so first-time
     Google entry can create the federated Cognito user; app-side linking (ADR-0026) then
     reconciles to Postgres.
  5. **New identity providers** must obey this constraint and **pre-enumerate** all Cognito
     coexistence shapes with existing native/federated accounts before implementation.
- Rejected alternatives:
  - Treat Cognito as source of truth for email uniqueness — false for federated + native.
  - PreSignUp-only without app precheck — poor UX (opaque Cognito errors).
  - App precheck only — race / direct SignUp bypass without Lambda.
- Consequences:
  - Apple/GitHub (or other) linking can reuse the same email-first gate.
  - Cognito may show `username=sub` Terraform drift (known harmless; ignore or `-target`).
  - Orphan federated cleanup after failed/partial flows remains semi-manual today; automate
    if public self-serve volume warrants it.
- Known fragility:
  - PreSignUp does **not** run for paths that never hit the PreSignUp trigger (e.g. some
    console/Admin mutations, `AdminLinkProviderForUser`). Current product has no public
    AdminCreateUser signup surface; residual risk accepted.
  - PreSignUp **does** reject `PreSignUp_AdminCreateUser` when email already exists (same
    ListUsers check as SignUp) — do not document the opposite.
  - ExternalProvider intentionally not rejected on email clash (required for Google L2).
  - Orphan `Google_*` cleanup is semi-automatic (link-then-delete on success paths only).
- Enumerated Cognito coexistence shapes (Google; maintenance follow-ups 2026-07-17):
  1. **Confirmed native Cognito user, no Postgres row yet** (registered + confirmed, never
     first logged in) — Postgres email miss is not `new_user`. Discover via Cognito
     `ListUsers` by email, AdminLink to native username, then materialize Postgres from
     `AdminGetUser` nickname (`43a0035`, `4bf4d51`). Onboarding still via existing
     `/api/onboarding/seed`.
  2. **Orphan exists + native unmaterialized** — Hosted UI creates `Google_*` first; first
     AdminLink hits "Merging is not currently supported"; delete orphan then retry link
     (`c49b890`; see ADR-0026 amendment).
  3. **Stale Hosted UI session after orphan delete** — Cognito managed-login cookie may
     still name the deleted orphan. Reauth authorize can mint a code that token-exchanges
     as `invalid_grant`. Web reacts once: save retry marker → Cognito `/logout` (clears
     Cognito session + `REAUTH_COUNT`) → HomePage auto-restarts Google OAuth with
     `autoReuse` (no forced `prompt`/`max_age`). Cognito logout does **not** clear Google
     IdP cookies; multi-account browsers may still show Google's chooser (platform
     best-effort; `a2ad035`, `b268219`).
  4. **Google-only account without password** — intentional Known debt: no
     AdminSetUserPassword path yet (STATE).
- Amendment (2026-07-17, `43a0035`): Decision 2's "No row → new user" is refined. After a
  Postgres email miss, look up Cognito for a **CONFIRMED** native user with that email
  (`ListUsers`). If found → AdminLink to that native username (not `new_user`). Only when
  no confirmed native exists → `new_user`. Materialize Postgres after link via
  `AdminGetUser` nickname (`4bf4d51`); onboarding remains `/api/onboarding/seed`.
- Addendum — Cognito Hosted UI architectural constraint (2026-07-17):
  Cognito Hosted UI cannot forward `login_hint` to Google IdP (AWS documented limitation).
  During L2 linking with stale-session recovery, automatic legs (reauth and HomePage
  retry) may still reach Google's account chooser on multi-account browsers.
  Workaround: `{ autoReuse: true }` omits EchoType-side `prompt=select_account` /
  `max_age` on those automatic legs; Google may still show a chooser at its discretion.
  Complete fix: redesign Google→Cognito initiation to bypass Hosted UI so a `login_hint`
  can reach Google (User Pool federation today still depends on Cognito
  authorize/`idpresponse`; this is an OAuth-initiation rewrite, not a one-line URL change).
  Deferred. Single-account users are typically unaffected by the second chooser.
- Supersedes / superseded-by: none (complements ADR-0026 / ADR-0015)

## ADR-0028 — Google sign-in Phase 3: privacy Google disclosure; brand verification deferred
- Status: Accepted (2026-07-13)
- Commit/PR anchor: 34e82b9
- Plain summary: Privacy policy discloses Google sign-in data use (email + display name via
  OAuth; create/link account; no Google password). Google brand verification is **not**
  submitted. Capability Google sign-in is complete.
- Context: ADR-0024 deferred Google user-data copy to this capability. Phase 3 STATE line
  originally bundled “verification submission”; owner accepted privacy-only after confirming
  Cognito/SPA scopes are only `openid email profile` (non-sensitive Sign-In). Official Google
  OAuth app-state rules: with basic identity scopes only, Testing apps need not use the test
  user allowlist, are not under the sensitive-scope 100-user cap, and are exempt from the
  7-day Testing refresh-token penalty; a Testing warning UI may still appear (not the
  unverified Danger UI). Brand verification would only improve consent branding (app name),
  already tracked as Known debt.
- Decision:
  1. **Privacy** — Add labeled block `Google sign-in:` under “What we collect” (after Account
     data) in `apps/web/src/content/legal/privacy.ts`. Keep `lastUpdated: July 2026`. Extend
     `privacy.test.ts` and `ops-phase2-probe.mjs` contract checks. Homepage unchanged (footer
     Privacy link only).
  2. **Brand verification** — Do **not** submit GCP OAuth brand verification or require
     Publishing=Production for Phase 3 acceptance. Residual consent branding (Cognito domain
     vs “EchoType”) remains Known debt.
  3. **Capability close** — Mark Google sign-in complete after prod privacy acceptance
     (`deploy-web`); no next capability queued in STATE until the owner picks one.
- Rejected alternatives:
  - Bundle brand verification / Production publish into Phase 3 — no product gain for basic
    scopes; polish only.
  - Add in-page Privacy link on HomePage — footer sufficient for this phase.
- Consequences:
  - Prod: https://echotype.ink/privacy shows Google disclosure.
  - Active capability queue empty until next owner choice.
- Supersedes / superseded-by: Completes the Google disclosure deferred in ADR-0024.

## ADR-0029 — Google-only user password setup via identity reconstruction
- Status: Accepted (2026-07-19)
- Commit/PR anchor: 1fd2615
- Plain summary: A Google-only user (Cognito `EXTERNAL_PROVIDER`) who wants an email +
  password sign-in gets a rebuilt native Cognito user; you cannot just set a password on
  the federated profile.
- Context: In this `username_attributes = ["email"]` pool a federated user's username is
  `Google_<sub>`, not the email. `AdminSetUserPassword` on that profile does flip it to
  `CONFIRMED`, but email-based SRP sign-in still fails — the email entry point only resolves
  to native-origin users, so a federated-origin profile returns `UserNotFoundException` even
  when CONFIRMED with `email_verified = true` (validated against the live pool). Per AWS
  guidance the user must own a native profile.
- Decision: Create-first identity reconstruction in `apps/api/src/auth/googlePasswordSetup.ts`,
  ordered so every failure leaves the account usable (no rollback, retry-safe):
  1. Live eligibility re-check (`AdminGetUser`: `EXTERNAL_PROVIDER` + Google identity).
  2. Idempotent resume — `adminListUsersByEmail`; if a native twin already exists it is a
     leftover from an interrupted attempt (PreSignUp + L2 guarantee no other coexistence),
     so reuse it instead of creating a duplicate.
  3. `AdminCreateUser` native user (`email_verified = true`, nickname preserved, `SUPPRESS`).
  4. `AdminSetUserPassword(permanent)` → `CONFIRMED`.
  5. Postgres `users.id` migrate old federated sub → new native sub (**commit point**;
     the three `userId` FKs are `ON UPDATE CASCADE`, so courses/history follow). On failure:
     compensate by `AdminDeleteUser(native twin)` so email sign-in cannot race `ensureUser`
     into the unique-email conflict; the old federated account stays fully intact.
  6. Best-effort: delete the orphan `Google_*` user.
  7. Best-effort: `AdminLink` the Google identity to the native user.
  The new `users.id` is the native sub, so the ADR-0027 invariant (`users.id` = Cognito sub)
  holds. The caller's tokens belong to the deleted federated user, so the client logs out
  locally and routes to `/login?pwset=1`; change-password reuses the same re-auth path.
- Rejected alternatives:
  - `AdminSetUserPassword` directly on the federated user — password set succeeds but email
    sign-in returns `UserNotFoundException` (email entry point does not route to
    federated-origin usernames).
  - Move to Firebase/Auth0 — native password on a federated user is supported without a
    rebuild, but leaves the AWS stack.
- Consequences:
  - Steps 6–7 failing never fails the request: email + password already works, and the next
    Google sign-in self-heals through the standard L2 link flow (delete-then-link, consistent
    with the ADR-0026 exception).
  - PreSignUp Lambda relaxed for `PreSignUp_AdminCreateUser` only: allowed when every existing
    email holder is a `Google_*` federated profile (AdminCreateUser has no public entry point);
    public `PreSignUp_SignUp` guard unchanged.
  - IAM: EC2 role gains `cognito-idp:AdminCreateUser` (this change) and `AdminSetUserPassword`
    (prior commit).
- Known fragility: if the Step 5 compensation delete also fails, a passworded native twin and
  the old `Google_*` coexist while Postgres still points at the old sub; email sign-in hits the
  unique-email conflict. Needs manual cleanup of the native twin in the Cognito console. Sentry
  reports both the migration failure and the compensation failure ("manual cleanup required").
- Supersedes / superseded-by: Extends ADR-0027 (email-first account identity) and reuses the
  ADR-0026 delete-then-link linking primitive.

## ADR-0030 — Course whitespace: keep ≤2 blank lines; confirm-time normalize; blank rows visible
- Status: Accepted (2026-07-19)
- Commit/PR anchor: 22ff742
- Plain summary (owner reads this): Interior blank lines in a course stay (up to two);
  only longer runs get compressed. Whitespace is cleaned when content is confirmed, not
  on every keystroke. The typing page shows blank lines again; Enter on newlines stays
  optional (ADR-0007 unchanged).
- Context: Users who paste or edit multi-passage text with blank separators saw those
  blanks disappear on the typing page. Investigation showed the stored `content` kept
  `\n\n`; `AnnotatedText` rendered a blank visual line as an empty span, so the row
  height collapsed to 0 and margins collapsed — a display bug, not a storage bug. There
  was also no shared rule for how many blanks to keep, trailing junk, or spaces-only
  lines. Changing ADR-0007 so blank-line `\n` require Enter was considered and rejected
  for this fix: auto-skip remains the typist-friendly path.
- Decision:
  1. **`normalizeCourseWhitespace`** (shared `course.ts`): LF normalize → whitespace-only
     lines become empty → `/\n{4,}/g` → `\n\n\n` (keep at most two visual blank lines;
     three blanks / four `\n` start compression) → edge `trim()`.
  2. **When:** apply at content confirmation only — editor Step 1 Next, `.txt` import
     (before marker scan), and API `prepareCourseContent` (silent normalize; annotations
     validated against the normalized string). Never in per-keystroke `setContent`
     (`normalizeLineEndings` only there).
  3. **Display:** `AnnotatedText` / editor line rows use `minHeight: charHeight` so a
     blank line occupies one line of height.
  4. **Typing engine:** no change to ADR-0007. After a paragraph, the cursor may sit on
     the next non-newline character while blank rows remain visible above — intentional
     for typists; content authors may find it surprising (Known debt).
- Rejected alternatives:
  - Compress at `{3,}` `\n` — would eat a single blank line (`\n\n`).
  - Force Enter on blank-line `\n` — conflicts with optional-Enter UX already valued.
  - Normalize only on the client — API would accept divergent whitespace from raw callers.
- Consequences:
  - Length / mode checks use post-normalize content (Step 1 and server agree).
  - Edit of legacy courses with extra blanks may change content on Step 1 Next and open
    the existing annotation review path if anchors move relative to the new string.
  - No DB backfill; next edit/save normalizes.
- Supersedes / superseded-by: Complements ADR-0007 (does not change newline skip sync).

---

## ADR-0031 — Immersive caret follows passage cursor under pinch-zoom
- Status: Accepted (2026-07-20)
- Commit/PR anchor: 83d4cf1 (`be8bccb` input-panel `relative` containing block)
- Plain summary: In immersive mode the hidden 1px textarea is repositioned over the
  passage typing cursor each update so Mac pinch-zoom does not pan the visual
  viewport to the input panel. Passage auto-scroll runs only when the cursor leaves
  the visible area. Non-immersive mode may still pan to show the visible input —
  accepted as normal browser behavior.
- Context: With trackpad pinch-zoom, if the focused caret lies outside the visual
  viewport, the browser scrolls/pans to reveal it on each keystroke. Immersive’s
  absolute textarea previously sat at the input-panel origin (after `be8bccb` fixed
  document-top-left anchoring), so zoomed users staring at mid-passage text jumped
  toward the panel. Forcing passage `scrollTop` to the upper third every keystroke
  made long passages feel like a reset. A short-lived window/`visualViewport`
  restore lock was tried for non-immersive zoom and reverted: it failed to stop the
  pan reliably and risked fighting intentional user pans.
- Decision:
  1. **Immersive caret pin** — `positionImmersiveTextareaAtCursor` places the
     hidden textarea over `[data-typing-cursor]` (panel-relative `left`/`top`)
     after passage scroll updates (`typingScroll.ts` / `TypingPage` layout effect).
  2. **Passage follow** — `scrollPassageToTypingCursor` is only-if-needed (padding
     band); no per-keystroke force to a fixed anchor ratio.
  3. **Non-immersive zoom** — Visible textarea remains below the passage; browser
     caret scroll-into-view may bring the input to the bottom of the visual
     viewport. Product accepts this; use immersive when practicing zoomed on the
     passage.
  4. **No viewport lock** — Do not snapshot/restore `window`/`visualViewport` on
     every keystroke for this problem.
- Rejected alternatives:
  - Per-keystroke visualViewport restore lock — ineffective for non-immersive on
    Mac; side effects on pan/IME timing; reverted before ship of `83d4cf1` final
    shape.
  - Keep every-keystroke upper-third passage scroll — feels like position reset
    when a scrollbar is present.
- Consequences:
  - Immersive class omits fixed `left-0 top-0`; position is JS-driven. Clearing
    styles when immersive turns off is required.
  - Input panel must stay `position: relative` (containing block).
  - Passage border removal (`f3722da`, `framed={false}`) is unrelated visual polish
    and does not change this ADR.
- Supersedes / superseded-by: Extends immersive UX in ADR-0021 / ADR-0008; does not
  flip ADR-0021 refocus/amber decisions.

---

## ADR-0032 — Home practice summary: course aggregate + separate duration display
- Status: Accepted (2026-07-20)
- Commit/PR anchor: ffbc66f (API + first UI); copy/typography follow-up 477881d
- Plain summary (owner reads this): Signed-in users see a two-line practice summary
  on the home page. Totals come from summing each course’s existing cumulative
  columns (not a new user table, not a full session scan). Home duration wording
  uses ceil-to-minute (min 1 min) and must not reuse the course-card duration
  formatter.
- Context: Maintenance polish wanted cross-course “accumulation” on `/` without
  inventing new persisted metrics. Course rows already store `totalDurationSec`,
  `totalCompletedPasses`, and `lastPracticedAt` (STATS.md §3). Card UI already
  formats duration with floor and a compact `Nh Nm` / `0m` style
  (`formatCardDuration`). Home copy needed friendlier prose, a different rounding
  rule, and an explicit note that only saved sessions count.
- Decision:
  1. **`GET /api/stats/summary` (JWT)** — `Course.aggregate` for the current user:
     `sum(totalDurationSec)`, `sum(totalCompletedPasses)`,
     `max(lastPracticedAt)` → DTO `lastSavedAt` + `hasSessions`
     (`lastSavedAt !== null`). No `User` cumulative columns; no `TypingSession`
     full-table sum (list endpoint is capped at 50).
  2. **Display formatters** — `formatPracticeDuration` (ceil seconds→minutes,
     floor at “1 min”, `hr`/`min` words) and `formatPracticeSummaryLines`
     (`{ line1, line2 }`) live beside but separate from `formatCardDuration` /
     `formatCardStatsLine`. Do not merge the two duration styles.
  3. **Copy** — passes > 0: return/time(s)/duration line; passes = 0: “spent”
     duration only (omit “0 times”). Line 2: local `YYYY-MM-DD` “Last practiced”
     plus home-only InfoTooltip (saved sessions only).
  4. **Freshness** — query key `['stats','summary']`, `staleTime` 30s; invalidate
     on successful session save.
  5. **STATS.md** — unchanged; summary is a read rollup of §3 course fields plus
     presentation rules, not new metric definitions.
- Rejected alternatives:
  - Client sum of `GET /courses` — works but duplicates aggregate and depends on
    list payload shape; dedicated endpoint is the contract.
  - Reuse `formatCardDuration` on the home page — wrong rounding and wrong
    labels (`0m` / `2h 15m` vs `1 min` / `1 hr 30 min`).
  - Persist user-level totals on `User` — redundant with course columns; more
    write-path surface.
- Consequences:
  - Deleting a course removes its contribution (cascade already drops sessions
    and destroys that course’s cumulative).
  - Guest / empty states stay copy-only; guest never calls the endpoint.
- Supersedes / superseded-by: Builds on ADR-0014 course cumulative; does not
  change STATS.md §2/§3 formulas.

---

## ADR-0033 — Typing-session Night mode (Serika shell; browser color-scheme default)
- Status: Superseded in part by ADR-0036 (2026-07-22) — preference storage
  (localStorage permanent pin) and document `html.dark` scope (typing-only /
  no site-wide theme). Serika typing palette and Night switch UI still apply;
  see ADR-0036 for current document-dark + tab-memory override rules.
- Commit/PR anchor: 7a73d8e
- Plain summary (owner reads this): On the typing page only, users can turn on a
  soft dark “Night mode” (including the top bar). By default it follows the
  browser’s light/dark setting; flipping the switch remembers a personal choice
  until “Follow browser setting”. Colors borrow Monkeytype Serika Dark warm
  grays and annotation yellow; typing correct/wrong greens and reds stay as they
  were.
- Context: Long typing sessions need a less glaring surface at night. A full-site
  dark theme would touch every page and fight the product’s minimal light UI.
  Monkeytype Serika Dark’s brightness structure (warm deep gray, not pure black)
  fits EchoType better than inventing a new palette from scratch, without
  adopting Serika as a branded yellow “skin” for chrome.
- Decision:
  1. **Scope** — Typing session shell only (`/…/type`): `AppLayout` when
     `isTypingPage`, `SiteHeader`, passage/textarea, timer/stats/controls, leave
     and timer-end dialogs. `html.dark` is applied only while that route is
     active so portals inherit Night; leaving `/type` removes it. No site-wide
     theme. Nickname setup modal stays light in v1.
  2. **Preference** — `localStorage` key `echotype-night-mode`: absent → follow
     `prefers-color-scheme` (browser-reported; may differ from OS if the browser
     Appearance is not “System”); `'1'`/`'0'` force on/off; “Follow browser
     setting” clears the override. `matchMedia` updates immediately when there
     is no override. Switch UI sits with Immersive/Forgiving (Night + follow
     link on the right, A2 layout). Accept that following-browser-on cannot be
     one-click “pinned on” without toggling off then on.
  3. **Palette** — Tailwind `serika` tokens from Monkeytype `serika_dark`: page
     outside the box uses subAlt `#2c2e31`, passage/textarea surface uses bg
     `#323437` (swapped nesting vs Monkeytype’s default), untyped body/caret use
     sub `#646669`, annotation accent uses main `#e2b714`, chrome/borders use
     warm neutrals (`text` `#d1d0c5`, `border` `#45484a`, `raised`). Typing
     correct/wrong stay EchoType emerald/red. Light mode classes unchanged.
  4. **Engineering** — `darkMode: 'class'`; shared components (`AnnotatedText`,
     `SiteHeader`, tooltips) only add `dark:` variants so the course editor and
     non-typing routes stay light without a `.dark` ancestor. Unit tests for
     `resolveNightMode`; local Playwright probe `night-mode-probe.mjs` (not CI).
- Rejected alternatives:
  - Site-wide Dark Mode / CSS-variable redesign of every page — out of maintenance
    scope; high miss risk; conflicts with intentional light minimalism elsewhere.
  - Passage-only dark inset — “dark hole in a bright page” worse than all-light.
  - Default follow OS while labeling “system appearance” without noting the
    browser middle layer — inaccurate on Chrome when Appearance ≠ System.
  - Using Serika `text` `#d1d0c5` for untyped passage — reads as already typed;
    untyped uses `sub` instead.
- Consequences:
  - Future site-wide theme would need a separate ADR; do not widen `html.dark`
    beyond typing without one.
  - Auth pages sharing `SiteHeader` remain light unless a typing Night session
    left `html.dark` on (must keep teardown on route leave).
  - Nickname modal under Night stays a light island by design until a follow-up.
- Supersedes / superseded-by: Superseded in part by ADR-0036 (preference
  storage + document dark scope). Palette and Night switch chrome remain.

---

## ADR-0034 — Display brand casing: echoType
- Status: Accepted (2026-07-21)
- Commit/PR anchor: 983a035
- Plain summary (owner reads this): Display name is `echoType` (`echo` modifier, `Type` subject). Existing DB/onboarding description rows may keep the old spelling; no migration. Historical ADR body text keeps the old spelling; do not rewrite.
- Context: Product display name aligned with the GitHub repo `echoType` for recognition and to distinguish from similarly named sites.
- Decision:
  1. **Casing** — User-facing and current docs/rules product name is `echoType` (string only; no dual-style typography).
  2. **Seeds** — Onboarding catalog copy updated and guest `ONBOARDING_CATALOG` version bumped; already-materialized Postgres descriptions are left as-is.
  3. **History** — Do not rewrite prior ADR reasoning that says EchoType.
- Rejected alternatives:
  - Migrate existing course/collection descriptions in production — out of maintenance scope; accepted temporary mix.
  - Dual-weight `echo`/`Type` UI split — separate visual work, not this change.
- Consequences:
  - New guests and new onboarding seeds see `echoType`; older accounts may still show old casing in stored descriptions.
  - Sentry project slugs and technical identifiers (`echotype.ink`, `@echotype/*`, SSM) unchanged.
- Supersedes / superseded-by: none.

---

## ADR-0035 — Export .txt notes footer; clarify header vs importer
- Status: Accepted (2026-07-21)
- Commit/PR anchor: c47431b
- Plain summary (owner reads this): Downloaded course backups end with a fixed
  help footer (marker syntax + how to Import from .txt). The `title:` /
  `description:` header is not skipped by the importer — if left in, it becomes
  ordinary course text; users must delete header and footer before importing.
- Context: ADR-0019 said the importer "does not read" the export header, which
  was easy to misread as "ignored." The importer has no header awareness: leftover
  lines are parsed as plain content (and any `{phrase}{annotation}` inside a help
  block can become real annotations). Authors also need the format explained
  inside the file itself when the in-app tooltip is not available.
- Decision:
  1. **Header semantics (clarifies ADR-0019 §3)** — Fixed two-line `title:` /
     `description:` header remains. The importer does not treat those lines as
     metadata; if not deleted, they are ingested as ordinary content. Re-import
     guidance: delete them first.
  2. **Export-notes footer (always on)** — After the body, always append two blank
     lines plus a banner
     `=== echoType export notes (delete before Import from .txt) ===` and a short
     English notes block (syntax, example with real braces, New course → Import
     from .txt beside Text content). Present even when the course has no
     annotations.
  3. **Real braces in the footer by design** — The notes may contain literal
     `{phrase}{annotation}` examples. Forgetting to strip the footer can pollute
     content or create bogus annotations; loud delete instructions are the v1
     mitigation (same manual-strip philosophy as the header).
  4. **UI copy** — Typing-page Export tooltip matches the footer: user path is
     New course → Import from .txt, not internal "Step 1 / course editor" wording.
     Export ⓘ uses the default `InfoTooltip` size (same as mode-switch help).
- Rejected alternatives:
  - Footer without curly braces — safer if forgotten, weaker teaching; rejected
    for explanation clarity.
  - Importer auto-strips header/footer — deferred; keeps parseAnnotatedTxt
    single-purpose (same deferral as ADR-0019).
  - Footer only when annotations exist — rejected; backup format should always
    self-document.
- Consequences:
  - Implementation: `TXT_EXPORT_NOTES_*` in `serializeTxtExport.ts`; unit tests
    strip footer for round-trip; `TypingPage` tooltip updated.
  - Round-trip of body markers still holds after manually removing header +
    footer; full-file re-import without stripping is unsupported.
  - Future auto-strip or escape syntax needs a new ADR.
- Supersedes / superseded-by: clarifies ADR-0019 (header wording); does not
  replace ADR-0018/0019 marker syntax.

---

## ADR-0036 — Site-wide DocumentDark + tab-memory typing Night override
- Status: Accepted (2026-07-22)
- Commit/PR anchor: aba8558
- Plain summary (owner reads this): The whole app (including auth pages)
  follows the browser light/dark setting automatically — no site theme
  toggle. A single root writer sets `html.dark`. On the typing page only,
  Night mode can still be forced on/off for the current browser tab; that
  choice lives in memory (survives switching courses in the same tab, clears
  on refresh or closing the tab). Old permanent localStorage pins are deleted
  on load and not re-applied.
- Context: Non-typing pages stayed bright at night after ADR-0033 scoped
  `html.dark` to `/type`. Users also found a permanent Night override easy to
  forget once the rest of the site auto-followed the browser. We wanted
  GitHub-style system following without a multi-theme / CSS-variable redesign.
- Decision:
  1. **Document dark** — `RootLayout` + `DocumentDarkProvider` is the sole
     writer of `html.dark` (`darkMode: 'class'`). Off typing routes (and on
     typing with no override): `prefers-color-scheme`. Auth and App share the
     same root provider (no per-layout listeners).
  2. **effectiveDark** — If path is `/…/type` and in-memory preference is
     `'1'`/`'0'`, use that; otherwise follow the browser. Leaving typing does
     not clear the in-memory override; full reload / new tab does.
  3. **Typing Night UI** — Switch + “Follow browser setting” remain
     (ADR-0033 layout). Preference is module memory via `nightMode.ts`
     (subscribe for same-tab sync); no localStorage/sessionStorage writes.
     On boot, `removeItem('echotype-night-mode')` if present — do not load
     legacy values into memory.
  4. **Visual** — Non-typing dark shells use `dark:bg-serika-bg` (`#2c2e31`);
     chrome uses existing `serika-*` `dark:` utilities. Light classes
     (`bg-white`, `bg-slate-50`, …) unchanged. No CSS variable / semantic
     token layer (intentional; see Known debt).
  5. **Probes** — `night-mode-probe.mjs` (SPA keep / reload clear / legacy
     clear) and `site-dark-probe.mjs` (home + login); local only, not CI.
- Rejected alternatives:
  - Site-wide CSS-variable / semantic token theme system — higher cost than
    maintenance scope; portfolio product does not need a third theme yet.
  - Permanent localStorage Night pin (ADR-0033) — diverges from site auto
    dark and is easy to leave stuck; replaced by tab memory (C1-memory).
  - sessionStorage “refresh clears” — incorrect; sessionStorage survives
    refresh. True refresh-clear requires memory-only (or explicit wipe).
  - Dual writers (NightModeProvider + site listener both mutating `html`) —
    races on route leave; single writer only.
- Consequences:
  - Typing can still disagree with the system within one tab until reload or
    Follow browser setting (Known debt).
  - Components carry light + `dark:` hard-coded utilities (Known debt).
  - ADR-0033 Serika typing palette and switch UX remain; only preference
    persistence and document-dark scope change here.
- Supersedes / superseded-by: Supersedes ADR-0033 preference storage and
  typing-only `html.dark` / “no site-wide theme” scope. Does not replace
  Serika palette decisions in ADR-0033.

---

## ADR-0037 — PUT /courses/:id does not own collection membership
- Status: Accepted (2026-08-01); partially superseded by ADR-0048 (2026-12-21)
- Commit/PR anchor: f8b45da
- Plain summary (owner reads this): Editing and saving a course no longer
  removes it from its collection. Collection membership only changes when
  you explicitly move courses (or clear membership via that move API).
- Context: Course editor Save sends PUT without `categoryId`. The API treated
  a missing field as `null`, so every edit ejected the course into the mode
  list’s uncategorized courses. Guest local update had the same hard-clear.
- Decision:
  1. **PUT semantics** — Absent `categoryId` preserves the stored value;
     explicit `null` clears; a cuid sets membership. Same rule in
     `updateGuestCourse`.
  2. **Ownership** — Collection moves stay on `PATCH /courses/category`
     (and the matching guest move path). PUT is for course content fields.
- Rejected alternatives:
  - Frontend-only fix (edit payload always re-sends `course.categoryId`) —
    still leaves the API trap for any client that omits the field.
- Consequences:
  - Callers that relied on “omit = clear” on PUT must send explicit `null`.
  - Editor UI still does not expose collection changes; no web payload change
    required for this fix.
- Supersedes / superseded-by: none

---

## ADR-0038 — Note wrap slack raised for line-clamp dead zone (not wrap-model parity)
- Status: Accepted (2026-08-08); root cause partially superseded by ADR-0050
- Commit/PR anchor: c2bae94
- Plain summary (owner reads this): Typing-page note bubbles add a larger
  safety margin (6px) after the wrap simulator picks a width, because the
  simulator can be a few pixels tighter than the browser’s two-line clamp.
  We did not rewrite the simulator to match WebKit exactly.
- Context: ADR-0016 binary-searches note width with `wrappedLineCount`, then
  adds `wrapSlackPx`. Mixed IPA + CJK notes (e.g. `kənspaɪə/…`) showed a
  measured dead zone: sim accepted ~178px while Chromium `-webkit-line-clamp`
  still overflowed until ~181px (≥3px). Raising slack from 2→6 fixed the
  observed cases. Aligning sim break rules with WebKit (“option 3”) was
  deferred.
- Decision:
  1. **Default `NOTE_WRAP_SLACK_PX = 6`** — Covers the known ≥3px dead zone
     with headroom; still capped by hardCap (line edge / next note − 4px).
  2. **Keep pixel-gap / hardCap / 24px trigger / minGap unchanged** — Slack
     is independent of overlap protection (verified across slack 2/4/6).
  3. **Do not adopt per-note hidden-DOM `fits()`** — Would reintroduce
     linear DOM measurement cost rejected alongside ADR-0016 alternatives.
  4. **Known limitation** — Slack is a safety margin, not wrap-model parity.
     A worse dead zone (longer unbreakable mixed tokens, future engine
     differences) can still truncate under hardCap room. Fix path then is
     align `wrappedLineCount` with `-webkit-box` breaking, or revisit DOM
     validation with an explicit cost ADR — not blindly raising slack again
     without measurement.
- Rejected alternatives (this change):
  - Slack = 4 — only ~1px above the one measured sample; fragile.
  - Hidden DOM `fits()` in production — cost/ADR-0016 direction conflict.
  - Full sim↔WebKit parity in the same fix — larger scope; deferred.
- Consequences:
  - Bubbles may be a few pixels wider when binary search succeeds; hardCap
    still bounds them.
  - Unit tests lock slack=6 and a mixed IPA+CJK regression (sim ≤2 lines,
    ≤ hardCap); they cannot reproduce WebKit overflow in `node:test`.
  - Future similar truncations: re-measure minSimOk vs minDomOk before
    changing constants; prefer wrap-model work if dead zones grow.
- Supersedes / superseded-by: none (narrows ADR-0016 slack semantics;
  does not replace ADR-0016 extension rules)

---

## ADR-0039 — NotePopover prefer-up placement (vertical only)
- Status: Accepted (2026-08-08); superseded by ADR-0049 (2026-12-21)
- Commit/PR anchor: 63980ca
- Plain summary (owner reads this): Typing-page full-note popovers expand
  upward from the bubble bottom when space allows, so they do not cover the
  body line under the note slot; near the viewport top they flip downward.
- Context: Clicking a truncated NoteBox opens `NotePopover` (portal,
  `position: fixed`). The old placement set `top: rect.top` and grew
  downward. NoteBoxes already sit in the overlay slot above body text, so
  downward growth (plus popover padding/border) covered the tops of the
  anchored body line. NoteBox / `extendNoteWidths` (ADR-0016 / ADR-0038)
  stay untouched.
- Decision:
  1. **Prefer up, bottom-aligned to `anchor.bottom`** — CSS `bottom =
     viewportHeight - rect.bottom` so the popover replaces the hidden
     bubble in place and grows upward.
  2. **Flip down when upward top would be above an 8px viewport margin**
     (`NOTE_POPOVER_VIEWPORT_MARGIN_PX`) — covers first-line notes and
     immersive top; flip-down may re-cover body text (accepted fallback).
  3. **Measure while `visibility: hidden`, then show** — one
     `useLayoutEffect` applies width, measures height, commits final
     placement, then becomes visible to avoid a placement flash.
  4. **Pure `computeNotePopoverPlacement` + unit tests** — layout policy
     lives outside the React component.
  5. **Known limitation: no horizontal collision detection** — `left` /
     `maxWidth: max(anchor.width, 240)` follow the anchor only and may
     overflow the right edge on narrow viewports; deferred.
- Rejected alternatives (this change):
  - Always expand upward with top clamp only — first-line / immersive top
    still clips or looks cramped without a flip.
  - Float entirely above `rect.top` — breaks “in-place expand hidden
    bubble” continuity and leaves a gap.
  - 0px viewport margin — too flush against browser chrome.
  - Horizontal collision in the same change — out of scope.
- Consequences:
  - Mid-passage opens no longer cover the annotated body line when up
    fits; top-of-viewport opens keep prior downward behavior.
  - `shadow-md` may still visually kiss glyph tops across the ~2px slot
    gap without layout-box overlap.
  - Future horizontal overflow needs a separate placement pass / ADR.
- Supersedes / superseded-by: none

---

## ADR-0040 — CI runs typecheck + unit tests; deploys stay manual
- Status: Accepted (2026-10-15)
- Commit/PR anchor: 1900dc0 (CI workflow + root `pnpm test`); prerequisite
  37fd666 (shared DOM lib so typecheck passes)
- Plain summary (owner reads this): Every push and pull request runs the
  typecheck and all unit tests on GitHub Actions. Deploys are not
  automated: the API and the web app still deploy only when the owner runs
  `deploy.yml` / `deploy-web.yml` by hand.
- Context: `pnpm run typecheck` had been failing in `packages/shared` since
  `32c8107` (2026-07-10) without being noticed, because `deploy-web.yml`
  only typechecks `apps/web` and nothing ran the root command. Unit tests
  were spread across eight per-package scripts with no single entry point.
  Deploys run via `workflow_dispatch` (OIDC + SSM for the API; S3 sync +
  CloudFront invalidation for the web).
- Decision:
  1. **CI workflow** — `.github/workflows/ci.yml` on `push` and
     `pull_request`: frozen install → `prisma:generate` →
     `pnpm run typecheck` → `pnpm test`. `permissions: contents: read`; no
     AWS credentials; per-ref concurrency cancels superseded runs.
  2. **Root `pnpm test`** — chains the existing unit test scripts (shared;
     web typing/layout/auth/sentry/ops-phase2; api auth/sentry): 33 test
     files, 309 tests, no database or network.
  3. **Prisma generate is an explicit step** — no postinstall generates the
     client; without it the API typecheck fails on `@prisma/client`
     exports (verified in a clean worktree).
  4. **Playwright probes stay local** — they need a dev server and some
     need Cognito accounts.
  5. **Shared typecheck fix** — `packages/shared/tsconfig.json` adds the
     DOM lib. web (DOM lib) and api (Node types) still typecheck shared
     through the barrel export, so runtime-specific APIs leaking into
     shared stay caught by the consumer that cannot run them.
- Rejected alternatives:
  - Auto-deploy API and web on push to main — the owner pushes straight to
    main (docs-only pushes would deploy), the API image builds on the
    t4g.micro with no rollback, and it bypasses per-phase owner acceptance.
  - Auto-deploy web only (path-filtered, after CI) — API and web often have
    to ship together (ADR-0013: "Deploy requires API migrations + web
    together"); an automatic web deploy could serve a new frontend against
    the old API until the manual API deploy runs.
  - `"types": ["node"]` in shared instead of the DOM lib — needs a new
    `@types/node` devDependency and lockfile change for the same result.
  - Moving `cognitoOAuth.ts` into `apps/web` — larger change; shared and
    api test scripts and the Google Phase 1 probe reference its path.
- Consequences:
  - Typecheck or unit test regressions surface on the push that introduces
    them.
  - CI only runs tests that a chained script matches. Globs cover new files
    in `packages/shared/src/` (top level), `apps/web/src/auth/`,
    `apps/web/src/guest/`, and `apps/web/src/components/annotated-text/`;
    every other location (e.g. `apps/web/src/lib/`, all of `apps/api/src/`,
    a new workspace package) lists files by name and must be updated by hand.
  - Revisit auto-deploy once API images are built on the runner and pushed
    to a registry (deploy/README.md future upgrade) so rollback exists, or
    once a staging environment exists.
- Supersedes / superseded-by: none

---

## ADR-0041 — Link previews & mobile notice (capability); Phase 2 desktop-practice banner; Phase 3 share assets
- Status: Accepted (2026-10-22); Phase 3 Accepted (2026-10-31)
- Commit/PR anchor: b881ca1 (in-session dismiss only — accepted semantics); 7a4d32e (banner intro + strong slate styling); a6b1124 (Phase 3 share assets)
- Plain summary (owner reads this): On phone-like primary input, AppLayout shows a
  dismissible top banner: “Best on a computer with a keyboard.” Dismiss lasts only
  for the current AppLayout mount (refresh / new tab shows it again). Share-card
  assets shipped Phase 3: static OG PNG + favicon under `public/`; README hero PNG
  + annotation GIF under `docs/` (not deployed); `index.html` title/description/OG/
  Twitter tags with no `canonical` / `og:url` (SPA serves one HTML for every route).
- Context: The site was already linked from LinkedIn while Phase 1 real-device
  checks ran. Results (owner): normal and immersive typing worked on mobile
  Safari and in the LinkedIn in-app browser; no layout breakage. Android and
  iPad+keyboard were not tested. That ruled out copy that claimed typing was
  impossible on phones. Mobile visitors were already arriving, so the notice
  shipped before share assets (phase order swapped vs the original STATE draft).
- Decision:
  1. **Capability phases** — (1) real-device check; (2) mobile notice banner;
     (3) share assets (OG/meta/`<title>`/favicon/screenshot). Phase 2 before
     Phase 3 after Phase 1.
  2. **When to show** — `(hover: none) and (pointer: coarse)`; missing
     `matchMedia` → do not show (desktop-safe default).
  3. **Where** — `AppLayout` under `SiteHeader`, above `main` (product routes
     only; not login/OAuth under `RootLayout` alone).
  4. **Copy** — `Best on a computer with a keyboard.` (informational; does not
     claim mobile typing fails).
  5. **Visual** — Neutral slate / serika raised strip with monitor icon and
     semibold text — not amber (ReviewPanel amber means “needs review”).
  6. **Dismiss is in-session only** — component memory; no `localStorage` /
     `sessionStorage`. Full reload and new tabs re-evaluate. SPA navigations
     inside `AppLayout` keep dismiss so the banner does not reappear on every
     route change. Product reason: the reminder is important enough to show on
     each fresh visit; that outweighs mild repeat friction. This is not a
     remembered preference like course-list sort (`courseListSort.ts`).
  7. **Sync init** — `useState` initializer reads media synchronously to avoid
     a flash of missing banner then insert.
  8. **Tests** — pure helpers in `desktopNotice.ts` + unit tests wired into
     `test:typing` (ADR-0040: `lib/` paths are name-listed).
  9. **Phase 3 shipped** (`a6b1124`, Phase 3 Accepted 2026-10-31): Share
     assets — `public/og/echotype-og.png` (2400×1260 letterboxed title→input),
     `public/favicon.svg` + `favicon-32x32.png` (annotated-e day-mode colors),
     `docs/echotype-sonnet-18-readme.png` + `docs/echotype-annotations.gif`
     (README only; not in `public/`), `index.html` meta (absolute
     `https://echotype.ink/og/echotype-og.png`; width/height 2400/1260; no
     `canonical` / `og:url`). Local scripts `capture:share-{image,og,gif,favicon}`
     only; no `test:share` / CI visual gates.
- Rejected alternatives:
  - Permanent or profile `localStorage` dismiss — hides an important reminder
    after one close; wrong for this product.
  - Interstitial / full-screen gate — blocks browsing; Phase 1 showed mobile
    can type and browse.
  - Amber ReviewPanel palette — that banner means action-required yellow notes.
  - Handling bfcache restore on Back (`pageshow` + `persisted`) — rare;
    accepted that dismiss may stick until a full remount; no repo precedent.
  - `canonical` / static `og:url` in `index.html` — SPA returns the same HTML
    for every route; would mis-declare `/privacy` as the home share URL.
  - Separate ADR-0044 for Phase 3 share layout — follow-on to this capability
    ADR preferred while constraints stay in one place.
- Consequences:
  - Auth routes remount `AppLayout` on return → banner can show again (intended).
  - `(hover: none) and (pointer: coarse)` on iPad+keyboard remains unverified;
    dismiss-for-this-mount is the mitigation.
  - Differs from ADR-0036: that ADR rejected a *permanent* Night pin that
    diverged from system appearance; this notice is not a theme preference.
  - Deployed OG/favicon require `deploy-web`; LinkedIn Add-media UI may lag
    Post Inspector / other unfurls (cache / UI limitation, not missing assets).
- Supersedes / superseded-by: none

---

## ADR-0042 — RDS deletion protection + one-day backups; seven days after Paid upgrade
- Status: Accepted (2026-10-30)
- Commit/PR anchor: 44ce7e0 (retention 1 applied); 8ef90c1 (deletion
  protection + fixed backup window + README tear-down / pre-migration
  snapshot notes); 39624d3 (attempted retention 7 — never applied;
  superseded in repo by 8ef90c1); d89d75e (Paid upgrade: retention 7 +
  budget / tax notes — Decision §7)
- Plain summary (owner reads this): Production RDS has
  `deletion_protection = true` and `backup_retention_period = 7` (raised
  from 1 after the 2026-11-23 Paid upgrade; `d89d75e`). On this account
  the Free plan had rejected retention 7 and 3 and accepted 1 — recorded
  as this account's measured result, not a universal Free-plan maximum.
  Keep-latest manual snapshots remain the migration-deploy safety net
  (`deploy/README.md`). Cost Budget is USD 42/month including tax (Actual /
  Forecasted > 100% only); year-one billing stays On-Demand — no Reserved
  Instances or Savings Plans.
- Context: Live data needed accidental-delete protection and automated
  backups. First attempt (`39624d3`) set retention 7 + deletion protection;
  apply failed with `FreeTierRestrictionError` for 7, so neither change
  landed (ModifyDBInstance is all-or-nothing). Stage A (`8ef90c1`) applied
  retention 0 + `deletion_protection = true` + fixed
  `backup_window = "13:13-13:43"`. Retention 3 was then tried and also
  rejected; retention 1 applied successfully (`44ce7e0`, brief outage on
  0 → 1). Free plan ends 2026-11-29 (or earlier if credits run out); Cost
  Explorer (as of 2026-10-30) showed ~$34 gross / 30 days and ~$1.12/day
  credit burn from ~$29.75 remaining → credits projected ~2026-11-26.
  Upgrade target ~2026-11-20 for account continuity.
- Decision:
  1. **Current live config (shipped, applied)** —
     `backup_retention_period = 1`, `deletion_protection = true`,
     `backup_window = "13:13-13:43"`, `skip_final_snapshot = true`,
     `delete_automated_backups` left at provider default (true). RDS
     changes used targeted plans for `aws_db_instance.main`.
  2. **Measured Free-plan retention on this account** — rejected 7 and 3;
     accepted 1. Do not generalize that limit to all Free-plan accounts.
  3. **Migration-deploy recovery** — before each backend deploy that
     includes a new Prisma migration: create a manual snapshot, wait until
     `available`, keep only the latest after the deploy is accepted
     (`deploy/README.md`). Tear-down: clear deletion protection only after
     a keep-copy manual snapshot if a copy is needed.
  4. **After Paid upgrade** — set Budgets to $40/month (80% / 100% actual,
     100% forecast) and remove the zero-spend alert (console; not
     Terraform). Then set `backup_retention_period = 7` (nonzero → nonzero;
     no retention-change outage expected). Append a numbered follow-up under
     this ADR (ADR-0015 phased-section pattern) with the implementing
     commit sha — do not rewrite this decision's reasoning.
  5. **Year-one cost posture** — On-Demand only. Do not buy EC2/RDS Reserved
     Instances or Savings Plans while a one-year exit option is required;
     those commitments generally cannot be cancelled mid-term (limited SP
     return window / RI Marketplace constraints). No custom alert on Free
     Tier credit *balance*; rely on the upgrade calendar + Budgets after
     Paid.
  6. **Unrelated Terraform drift** — full plan still shows Cognito Google
     IdP normalization, GitHub OIDC thumbprint refresh, and cascading
     deploy-role assume-policy recompute. Tracked in STATE Known debt;
     assess before the next non-targeted apply. Separately,
     `terraform fmt -check` fails on four pre-existing files
     (`cognito.tf`, `cognito_presignup.tf`, `iam.tf`, `terraform.tfvars`).
  7. **Paid upgrade + retention 7 shipped** (`d89d75e`, Accepted
     2026-11-23) — Account upgraded to Paid on 2026-11-23 (console).
     Remaining Free-plan credits (~USD 2.54) stay accessible for offset
     ("Any remaining credit will remain accessible"). Budgets (console;
     not Terraform): monthly cost budget **USD 42** including tax; charge
     types exclude Credit and Refund, include Taxes; alerts Actual >
     100% and Forecasted > 100% only (template Actual > 85% removed);
     zero-spend alert removed. This supersedes Decision 4's planned
     USD 40 / 80%+100% actual scheme and the USD 50 figure once recorded
     in STATE (same ADR append — not a separate ADR). Seller of record:
     Amazon Web Services New Zealand Limited; NZ GST 15% expected going
     forward. Oct 2026 bill Grand total USD 0.00 (credits offset
     USD 35.07; Taxes by service 0); normal months expected
     ~USD 36–41 after tax (~USD 31–35 pre-tax). The USD 42 headroom is
     intentional (highest expected normal month ~USD 40.3 after tax);
     reassess whether to adjust after the first full paid invoice in
     early January 2027. Applied `backup_retention_period = 7` via
     targeted plan (`1 → 7` in-place, ~1m21s, no outage). Live verify:
     retention 7, status `available`, empty `PendingModifiedValues`; no
     RDS events in the surrounding hour. Nonzero→nonzero retention
     changes apply asynchronously as soon as possible per
     `ModifyDBInstance` docs (independent of `ApplyImmediately`).
     Follow-up: ~2026-12-01 Cost Explorer check that 7-day backups did
     not produce ChargedBackupUsage (`APS2-RDS:ChargedBackupUsage`).
  8. **ChargedBackupUsage follow-up checked** (reviewed 2026-12-21) —
     Cost Explorer for 2026-11-23 through 2026-12-20 shows
     `APS2-RDS:ChargedBackupUsage` totaling USD 0.06, appearing as
     USD 0.01 on a few separate days. This is negligible; keep
     `backup_retention_period = 7` unchanged. Closes the §7 follow-up.
     Same review also changed two console-only settings (not in
     Terraform): Cost Anomaly Detection subscription threshold lowered
     from USD 100 AND 40% to USD 5 AND 40% (daily spend ~USD 1.3, so
     USD 100 would never fire); and "IAM user and role access to Billing
     information" activated so `echotype-admin` can view billing without
     the root user.
- Rejected alternatives:
  - Keep retention 7 in Terraform while Free plan blocks apply — repo/live
    drift (`39624d3`); corrected by Stage A then retention 1.
  - Stay at retention 0 until Paid upgrade — forgoes the one-day restore
    window this account can already use; rejected after 1 succeeded.
  - Upgrade immediately only to unlock retention 7 — unnecessary while
    credits remain and a one-day window exists; upgrade timing is driven by
    account continuity.
  - Buy RI / Savings Plans for year-one discount — locks exit flexibility
    against low, uncertain traffic.
  - Rely on automated backups alone without deletion protection — destroy
    still removes automated backups with the instance under current
    `skip_final_snapshot` / default `delete_automated_backups`.
- Consequences:
  - Accidental `terraform destroy` fails on the DB until deletion protection
    is cleared deliberately.
  - One-day automated backup / restorable window is live; raising to 7 after
    Paid should not require another 0 → nonzero outage.
  - Gross monthly baseline ~$34 (2026-10-30 Cost Explorer, credits aside)
    informs the $40 budget after Paid.
  - After Decision §7: seven-day automated backup window is live; Cost
    Budget is USD 42 including tax; expected post-GST monthly spend
    ~USD 36–41; reassess budget after the first full paid invoice in
    early January 2027.
- Supersedes / superseded-by: none (Decision §7 appends Paid upgrade +
  retention 7 and replaces Decision 4's planned USD 40 / 80%+100%
  budget scheme inside this ADR; does not supersede any other ADR)

---

## ADR-0043 — CloudFront PriceClass_All for Australia / New Zealand edges
- Status: Accepted (2026-10-30)
- Commit/PR anchor: 094925a
- Plain summary (owner reads this): CloudFront uses `PriceClass_All` so
  Australia and New Zealand edge locations are allowed. Before the change,
  NZ traffic to `/api/health` was served from Los Angeles (`LAX54-P11`,
  ~0.6–0.9s). After apply and DNS convergence, the same path hit Auckland
  (`AKL53-P3`, ~0.18–0.24s). Request volume stays far below CloudFront's
  Always Free allowance, so no meaningful added cost is expected.
- Context: The distribution previously used `PriceClass_100` (United States,
  Canada, Europe, and Israel only). `/api/*` is uncached and proxies to EC2
  in `ap-southeast-2`, so a remote POP adds round-trip latency on every API
  call. Measured from the owner's NZ network before the change:
  `x-amz-cf-pop: LAX54-P11`. `PriceClass_200` still excludes Australia and
  New Zealand, so only `PriceClass_All` includes local edges.
- Decision:
  1. Set `price_class = "PriceClass_All"` on `aws_cloudfront_distribution.web`
     (`infra/cloudfront.tf`).
  2. Prefer NZ/AU latency over the theoretical savings of excluding expensive
     edges; current usage (~11k requests / ~0.033 GiB in Oct 2026) is well
     under Always Free (1 TB transfer + 10M requests/month for all customers,
     including Paid accounts).
  3. Acceptance requires both AWS config (`PriceClass_All`, `Deployed`) and
     live `x-amz-cf-pop` from NZ (post-apply may briefly remain on a distant
     POP until DNS/routing converges).
- Rejected alternatives:
  - Keep `PriceClass_100` — forbids AKL/SYD edges; forces NZ viewers onto
    distant POPs for uncached `/api/*`.
  - `PriceClass_200` — still excludes Australia and New Zealand.
  - Drop CloudFront for API — would reintroduce mixed-content / dual-origin
    problems already rejected in ADR-0003.
- Consequences:
  - Local NZ edges are eligible; observed post-change POP `AKL53-P3` with
    roughly 3–4× lower `/api/health` latency than LAX on the same machine.
  - Edge selection still depends on DNS resolvers and ISP routing; a brief
    post-deploy LAX window was observed before AKL.
  - Cost impact expected to remain ~$0 at current traffic under Always Free.
- Supersedes / superseded-by: none

---

## ADR-0044 — Minimal executable architecture guards
- Status: Accepted (2026-10-31)
- Commit/PR anchor: fa9a7cf
- Plain summary (owner reads this): Keep a small executable set of high-cost architecture boundaries in the normal full test suite so future maintenance tasks cannot silently cross them.
- Context: echoType's architecture boundaries previously lived across the local kickoff notes, agent rules, ADRs, and code comments. The repository could typecheck and run unit tests, but it did not execute checks for workspace dependency direction, server-only Prisma ownership, or the single `html.dark` writer. This is especially fragile when small maintenance tasks start in fresh AI-agent chats.
- Decision:
  1. Add a root Node `node:test` architecture suite (`.mjs`) with no new runtime or lint dependency.
  2. Enforce exactly three boundaries: shared does not depend on either app and web/API do not depend on each other; Prisma remains API-only (source imports and package manifests); `DocumentDarkProvider` remains the sole `html.dark` writer (`RootLayout` is mount-only).
  3. Discover architecture tests with a fail-loud runner that enumerates `test/architecture/*.test.mjs` and exits non-zero when none are found (Node 20 `--test` does not expand globs and exits 0 on missing paths).
  4. Run the guard as the first segment of the root `pnpm test` chain on every CI push and pull request; keep `pnpm test:architecture` for local iteration only.
  5. Keep one shared scanner helper. Do not duplicate helpers across test files. Scanner logic is exported as pure functions with string samples that prove both violation detection and non-false-positives (including multiline `import`/`export … from`).
  6. Agent gate for `apps/` or `packages/` changes: run the full `pnpm test` suite and show the diff only when green. A failing guard is an architecture signal; agents may not weaken assertions, narrow scanner scope, add exclusions, or edit allowlists/baselines to pass the current task.
- Rejected alternatives:
  - ESLint `no-restricted-imports`: no lint stack exists today; would not cover the DOM-writer rule without more custom tooling.
  - dependency-cruiser: stronger dependency graphs do not justify a new dependency/config layer for this small rule set.
  - Put the suite under `packages/shared/src` for free glob discovery: repo-wide architecture is not a shared-package responsibility.
  - Enforce all page/component writes through `useCourseCatalog`: false for the current design; that facade owns course CRUD only.
  - Add a hardcoded-color no-growth guard now: echoType has no semantic color layer yet, so there is no compliant path for ordinary UI work; upcoming night-mode palette tweaks would turn every intentional color change into a baseline-approval event; the correct sequence is introduce semantic tokens first, then add a color guard.
  - Rely on shell glob alone for `node --test *.test.mjs`: on Node 20, unexpanded globs and missing paths exit 0 with zero tests.
- Consequences:
  - The normal full test chain reports these three boundary violations on every push and pull request.
  - CI only reports a red check. As of 2026-10-31, main has a ruleset that blocks force pushes and deletion but no required status check, so a failing guard does not block pushes or merges to main; the agent gate (full `pnpm test` before diff) is the first line of defence.
  - Hardcoded UI colors remain unguarded for now because there is no semantic color layer; that debt stays documented in STATE/ADR-0036 and is not claimed as executable.
  - The typing hot-path rule (comparison stays in frontend state; no per-keystroke backend calls) remains documentation-only and is not claimed as an executable guard.
  - Scan roots are only `apps/web/src`, `apps/api/src`, `apps/api/prisma`, and `packages/shared/src`. `scripts/`, probe scripts, and config files are not scanned.
  - `run.mjs` discovers only top-level `*.test.mjs` under `test/architecture/` (no recursion); new guard test files must live at that top level.
  - Import forms found inside comments are still reported (strict: false positives possible, not silent misses).
  - Any `classList` write of the exact token `'dark'` on any element in `apps/web` is a violation, not only `document.documentElement`. Intentional under a class-strategy dark root: a subtree `dark` is a second dark root.
  - Import scanning is regex/specifier based, not AST based. Template-literal dynamic imports, variable/computed specifiers, path aliases beyond `@echotype/*`, and bundler-rewritten imports are not fully covered.
  - One-time CI red verification on 2026-10-31: temporary branch `chore/architecture-guard-ci-probe`, probe commit `6623642`, CI run #27; typecheck passed; `pnpm test` architecture segment reported `# fail 2` pointing at `apps/web/src/lib/__architecture_ci_probe__.ts`; the probe never reached main and the branch was deleted. Supplemental run URL: https://github.com/dennycgan/echoType/actions/runs/41177452327
  - No new product-approval workflow is added beyond the existing owner gates; the agent-facing gate is full `pnpm test` before diff for `apps/`/`packages/` changes.
- Supersedes / superseded-by: none

---

## ADR-0045 — Typing page: Any-key mode (all input graded correct; sessions excluded from averages)
- Status: Accepted (2026-12-21)
- Commit/PR anchor: 65de63c
- Plain summary: A third typing-page mode where every typed character is graded
  correct (passage turns green, live accuracy 100%). For a signed-in user with
  unsaved progress, entering or leaving it saves that segment and starts over, so a saved session is either
  entirely Any-key or entirely not. Any-key sessions still count toward time,
  loops, and session count, but are excluded from course average WPM/accuracy.
- Context: Owner wants a no-pressure "just type" experience. Live grading would
  report 100% accuracy and keyboard-mashing would inflate WPM; persisting those
  into course averages would make them meaningless and the rows would be
  indistinguishable from genuine perfect sessions.
- Decision:
  1. **AlignMode** — `'strict' | 'forgiving' | 'anyKey'`. Single source of truth
     on the typing page; Forgiving switch = `mode !== 'strict'`, Any-key switch =
     `mode === 'anyKey'`. Transitions: Any-key on → anyKey; Any-key off →
     forgiving; Forgiving off → strict (from either forgiving or anyKey);
     Forgiving on → forgiving.
  2. **Grading** — Same sync walk as strict (ADR-0007/0020). In anyKey,
     `countAlignedErrors` = 0 and every consumed target index is `correct`
     (`correct-newline` for Enter on `\n`; Enter elsewhere is `correct`).
  3. **Session boundary** — Any transition into or out of anyKey (regardless of
     which switch) with an unsaved segment saves that segment using the
     pre-switch mode, then begins a fresh session and applies the new mode. Save
     failure keeps the old mode. No unsaved segment or guest → switch only.
     strict ↔ forgiving remains a live re-grade (ADR-0020), no save.
     The guarantee that a segment does not span an Any-key boundary applies to
     records saved by signed-in users. A guest cannot save, and a guest switch
     keeps the current in-memory progress, so that progress may contain input
     from both sides of the boundary.
     While an IME composition is active (`composingRef.current`), a Forgiving or
     Any-key toggle is ignored; the user can toggle again after the composition
     commits.
     The Forgiving preference in `echotype-forgiving-mode` is written only after
     the mode change takes effect, so a failed boundary save leaves the stored
     preference unchanged.
  4. **Persistence** — `TypingSession.usedAnyKey` (= mode at save is anyKey;
     saved segments of signed-in users never span a boundary).
     `Course.unscoredCharCount` += charCount for
     such sessions; `totalWpmCharSum`/`totalAccCharSum` not incremented. Averages
     use `totalCharCount - unscoredCharCount` as denominator. No backfill.
     Invariant: `course.unscoredCharCount` equals the sum of `charCount` over
     that course's sessions where `usedAnyKey` is true.
  5. **Preference** — Any-key is not persisted; the page loads at most in
     forgiving. Existing `echotype-forgiving-mode` key unchanged.
  6. **Save-in-progress UI** — `TypingModeSwitch` has a `busy` parameter. While
     busy, the button is disabled and cannot be clicked, but it does not apply
     `disabled:opacity-40`. The existing `disabled` parameter still fades the
     switch. Forgiving and Any-key use `disabled={timerEndOpen}` and
     `busy={submitMutation.isPending}`, so they stay visually unchanged while a
     save is in flight and fade while the timer-end dialog is open, matching
     Immersive mode. Immersive and Night mode are unchanged.
     While any session save is in flight, including manual Save, the typing
     textarea is `readOnly`. A boundary save also ignores `commitDraft` while
     its request is pending. Start over is disabled while a save is pending.
- Rejected alternatives:
  - Sticky "used Any-key" flag on mixed sessions — would discard genuine
    pre-toggle data from averages; replaced by save-and-start-over at boundary.
  - Splitting stats within a session per mode — grading happens per pass at
    completion, not per keystroke; exact split infeasible.
  - Tagging strict vs forgiving on sessions — mixed sessions make a per-row tag
    lossy; future need judged unlikely; strict and forgiving stay pooled.
  - `scoredCharCount` with backfill — deploy-window drift risk; inverse
    `unscoredCharCount` needs no backfill.
  - Persisting Any-key preference — risk of weeks of unscored practice.
  - Ref-based snapshot of typing state to include an unfinished IME composition
    in the boundary save — replaced by ignoring the toggle during composition.
- Consequences:
  - Toggling Any-key mid-passage returns the cursor to the passage start.
  - Very short sessions may be created by an early toggle (same as manual Save).
  - Course average definitions change denominator only; historical values
    unchanged (unscoredCharCount = 0).
  - A toggle attempted during IME composition has no effect until the user
    clicks again after composition ends.
- Supersedes / superseded-by: none (extends ADR-0020; ADR-0006 charCount unchanged)

---

## ADR-0046 — Stats: retained-text accuracy, pasted input excluded from WPM, overflow clamped
- Status: Accepted (2026-12-21)
- Commit/PR anchor: 2619a38
- Plain summary: Saved accuracy now measures only what is left in each pass
  (correct graded positions / graded positions), so deleted keystrokes no longer
  inflate it, and Forgiving mode no longer counts spaces and punctuation as free
  correct answers. Pasted text is allowed. Pasted characters do not count toward
  WPM, while loops and accuracy still include pasted content and are calculated
  as usual. Input past the end of the passage is dropped. History is not
  recomputed.
- Context: ADR-0006 accepted `accuracy = 1 - errorCount / charCount`, where the
  numerator counts only errors left at pass completion but the denominator
  includes deleted keystrokes, so correcting typos pushed accuracy toward 100%.
  ADR-0020 kept that denominator in Forgiving mode, where ignorable positions
  are always correct. The kickoff required pasted characters to be excluded from
  both WPM and accuracy; only `pasteRanges` was ever recorded. `clampTyped` never capped overflow,
  contrary to ADR-0006 §1. A pasted 171-character text on a 161-character
  passage completed a loop instantly and showed 2052 WPM.
- Decision:
  1. **clampTyped** — returns the longest prefix that does not run past the
     target (same newline auto-skip as ADR-0007); overflow is dropped, not
     carried into the next pass.
  2. **gradeAligned** — returns `{ errors, graded }`. strict: every consumed
     position is graded; skipped newlines are not. forgiving: occupied target
     positions that are not whitespace or punctuation, including symbols such as
     `$`, `+`, `=`, and emoji, are graded using `forgivingCharsMatch`; Enter on
     a non-newline target is graded as an error; other ignorable targets are not
     graded; Enter on a newline target is not graded. anyKey: every consumed
     position is graded and errors are always 0.
     `countAlignedErrors` = `gradeAligned().errors` (unchanged results).
  3. **Session accuracy** — `1 - errorCount / graded` over completed passes plus
     the trailing partial at save; `1` when `graded` is 0. Passes that contain
     pasted text are included. `charCount` remains the WPM numerator.
  4. **Paste** — a commit is a paste when the native input event's `inputType`
     starts with `insertFromPaste` or equals `insertFromDrop`. An IME
     composition commit is never a paste. A paste commit adds nothing to
     `charCount`. Completed passes that contain pasted text still count in
     `loopCount`, and their errors and graded positions are included in
     accuracy. Unfinished input at save is graded as usual.
     `pasteMetaRef` only supplies positions for `pasteRanges`. Every
     `commitDraft` clears it, including early-return branches, and
     `beginFreshSession()` clears it. `pasteRanges` is recorded only for paste
     commits: with `pasteMetaRef`, the existing position logic applies; without
     it, the range comes from the common prefix and common suffix of the
     previous input and the clamped new input, and is recorded only when its
     length is greater than 0. A paste while the input is not accepting text is
     ignored. Text drag-and-drop into the typing box is blocked.
  5. **Live accuracy** — current pass only (ADR-0006 kept). anyKey always 100%;
     otherwise a pass with no graded positions shows "—", and every other pass
     shows `1 - errors / graded`.
  6. **Persistence** — no schema or API change. Course average accuracy stays
     the `charCount`-weighted mean of session accuracy; sessions saved after this
     change use the new per-session formula and accumulate onto existing course
     totals. History is not recomputed.
- Rejected alternatives:
  - Keystroke accuracy (every wrong keystroke counts even if corrected) — owner
    chose retained-text accuracy.
  - Recompute history — no keystroke log; retained length and Forgiving rows
    cannot be recovered.
  - New `gradedCharCount` column — not needed for averages; rows are told apart
    by save time instead.
  - New accumulators that start averages fresh — owner chose to accumulate onto
    existing totals.
  - Block paste — the kickoff says allow paste.
  - Exclude a pass that contains pasted text from loops and accuracy (the kickoff
    also excluded pasted characters from accuracy) — implemented during review,
    then rejected by the owner: loops and accuracy stay normal; only WPM excludes
    paste.
  - Carry overflow into the next pass — needs splitting one input across two
    passes for little benefit.
- Consequences:
  - Course average accuracy will drift down as new sessions arrive; this is a
    definition change, not a skill decline.
  - A single row cannot tell which accuracy formula produced it; rows saved
    after this deploy use the new one.
  - A session with `graded = 0` but `charCount > 0` stores accuracy 1 and is
    weighted by `charCount` (rare), for example when forgiving mode input
    occupies only whitespace or punctuation target positions.
  - A session made only of pasted text can have `charCount = 0` while its
    content is still counted in loops and accuracy. Because course averages
    weight sessions by `charCount`, that session adds no weight to those
    averages.
  - Pasting a whole passage completes a loop and is graded like typed input; the
    loop counts toward totalCompletedPasses.
  - In a session that mixes pasted and hand-typed input, pasted content can
    change that session's accuracy, which enters course averages weighted by the
    hand-typed charCount.
- Supersedes / superseded-by: partially supersedes ADR-0006 (accuracy
  denominator; charCount excludes paste) and ADR-0020 (Forgiving accuracy
  denominator).

---

## ADR-0047 — Course content length independent of mode; Edit never changes mode
- Status: Accepted (2026-12-21)
- Commit/PR anchor: bd42086
- Plain summary: Short and Article are now just your own labels. Every course,
  in either mode, accepts 5–5000 characters, counted after extra blank lines and
  leading/trailing whitespace are cleaned up. Editing a course never changes its
  mode: the mode is set when the course is created, and only a future "move
  between modes" feature may change it. Existing courses are unchanged.
- Context: ADR-0009 locked mode by list route partly because Short (5–500) and
  Article (200–5000) overlapped at 200–500, so the route had to decide which
  range validated the text. After months of real use the owner decided mode is
  purely the user's own classification, not a size category. ADR-0018 made .txt
  import validate against the locked mode's range. `PUT /courses/:id` and the
  guest store wrote whatever `mode` the request carried; only the UI prevented a
  change, and the mode-specific length ranges were a partial, accidental guard.
- Decision:
  1. **Length rule** — `COURSE_CONTENT_MIN = 5` and `COURSE_CONTENT_MAX = 5000`
     replace `SHORT_MIN/SHORT_MAX/ARTICLE_MIN/ARTICLE_MAX`.
     `validateCourseContentLength(content)` normalizes whitespace internally and
     returns `content_required` (0), `content_too_short` (1–4) or
     `content_too_long` (>5000). Step 1, pre-submit, the API, .txt import and
     onboarding catalog validation all use this one function.
  2. **API** — still HTTP 422, checked after whitespace normalization (not in
     Zod). Error id `content_length_violation` replaces `mode_length_violation`.
  3. **.txt import** — `parseAnnotatedTxt(raw)`; the mode argument is removed
     (it only selected length bounds). The parser parses; the editor owns mode.
  4. **Step 1 counter** — shows the normalized length,
     `N / 5000 characters, incl. spaces and line breaks`, the same value Step 1
     validation uses. Normalized text is still written back only on Next
     (ADR-0030 unchanged).
  5. **Mode ownership** — `UpdateCourseInput` has no `mode`; unknown keys are
     stripped, so an older client that still sends `mode` is not rejected.
     `PUT /courses/:id` and `updateGuestCourse` keep the stored mode.
     `useSaveCourse` takes a create/edit union (create → `CreateCourseInput`,
     edit → `UpdateCourseInput`). A user course's mode is set at create;
     ordinary Edit never changes it; in future only an explicit cross-mode move
     may change it. Onboarding materialization
     (`apps/api/prisma/fixtures/materializeCourse.ts`) writes the same mode it
     looked up by (`userId + mode + title`) and is not a mode migration.
  6. **Data** — no migration; existing courses fit (old ranges ⊂ 5–5000). No
     DB-level immutability on `mode`, so a future move is not blocked.
- Rejected alternatives:
  - Set the four old constants to equal values — still expresses per-mode
    rules that only happen to match; invites drift and "Short mode requires
    5–5000" copy.
  - Move the length check into Zod (400) — Zod sees pre-normalize content, so
    Step 1 and the server would disagree near the bounds.
  - Reject a PUT whose mode differs from the stored mode (422) — an editor left
    open while a future move happens would fail to save content; PUT not owning
    mode gives one clear writer.
  - Keep the raw-length counter — `/ 5000` could show 5003 while Next is enabled.
- Consequences:
  - `Course.mode` is the only source of truth for Short vs Article (list routes,
    `GET ?mode=`, collections, `@@unique([userId, mode, title])`, list indexes,
    modeLastPractice); length can no longer imply a mode.
  - A future cross-mode move needs its own endpoint (plus a guest equivalent)
    and must decide collection membership, title collisions under
    `@@unique([userId, mode, title])`, and refreshing modeLastPractice for both
    modes. It needs no content re-validation.
  - The counter may not grow on a just-typed trailing space, a fourth
    consecutive newline or a whitespace-only line.
  - Deploy API before web. Old web + new API saves anything valid under the old
    rules; if a request hits the new length error, old web does not know
    `content_length_violation` and shows its generic error (normally blocked
    client-side first).
  - Verification: shared schema test (`UpdateCourseInput` drops `mode`) and
    guest store test (update keeps mode and collection). API PUT verified by
    code review; there is no API route test harness.
  - Known gap, not addressed here: POST/PUT `categoryId` is not checked for
    ownership or mode match (PATCH `/courses/category` is). Tracked in STATE
    Known debt.
- Supersedes / superseded-by: partially supersedes ADR-0009 (length-overlap
  rationale only; route-locked mode and read-only editor mode stay) and
  ADR-0018 (import validated against the locked mode's range; marker format
  stays).

---

## ADR-0048 — Course collection membership is assigned at create or through explicit moves
- Status: Accepted (2026-12-21)
- Commit/PR anchor: 198f4e3
- Plain summary: A course can be put into a collection when it is created, and
  only into one of your own collections in the same mode. Editing a course never
  changes which collection it is in; moving between collections still uses the
  move action. If a collection is deleted while you are creating a course in it,
  you now see "Collection not found" instead of a server error.
- Context: ADR-0037 made `PUT /courses/:id` preserve membership when
  `categoryId` is omitted but kept explicit `null` (clear) and a cuid (set),
  with no ownership or mode check. `POST /courses` also wrote any `categoryId`
  unchecked, while `PATCH /courses/category` checked both (recorded as a known
  gap in ADR-0047). Before this change: a signed-in user who knew another
  user's collection id could attach their own course to it; their responses
  then carried that collection's name (`categoryName`), success vs failure
  revealed whether the id exists, and the owner's collection `courseCount` and
  rollup stats counted the foreign course (`categoryInclude` does not filter by
  owner); deleting the collection cascaded to that course. A user's own course
  could sit in a collection of the other mode, hidden from both the collection
  detail and the uncategorized list. Creating a course in a collection that was
  deleted in another tab hit an FK failure and returned 500. The official web
  client never sent `categoryId` on PUT.
- Decision:
  1. **PUT does not own membership** — `categoryId` moved from shared
     `courseFields` into `CreateCourseInput`; `UpdateCourseInput` has neither
     `mode` nor `categoryId` (unknown keys stripped). The PUT update `data` has
     no `categoryId`; `updateGuestCourse` keeps it via `...existing`.
  2. **POST validates the target** — when `categoryId` is non-null, load the
     collection with `{ id, userId }`; `decideCourseCategoryTarget`
     (`packages/shared/src/category.ts`) returns `ok | category_not_found |
     mode_mismatch`. Missing and someone else's collection are
     indistinguishable. Both errors return **422**.
  3. **Why 422** — production CloudFront rewrites every origin 404 to
     `200 + /index.html` for the whole distribution, including `/api/*`
     (ADR-0010); the web client turns that HTML into `ApiError(410, not_found)`
     and the error code is lost. Also, `/courses` exists; the collection
     referenced in the body is the unprocessable part.
  4. **FK race** — on `P2003` during POST create, and only when the request
     carried a `categoryId`, re-query `{ id, userId }`: missing → 422
     `category_not_found`; otherwise rethrow. No Prisma error metadata is parsed
     (`isForeignKeyConstraintViolation` in `apps/api/src/prismaErrors.ts`
     checks the code only).
  5. **PATCH** — the target check calls the same function after its existing
     `if (!target)` 404; batch, source-collection and `mixed_modes` logic are
     unchanged; PATCH keeps 404.
  6. **Web copy** — 422 `category_not_found` → "Collection not found — it may
     have been deleted."; 422 `mode_mismatch` → "The course and collection must
     be in the same mode."; on failure the editor stays open with its content.
- Rejected alternatives:
  - Validate `categoryId` on PUT like PATCH — keeps an unused write path and
    duplicates PATCH rules.
  - Map every `P2003` to `category_not_found` — `P2003` is any FK failure
    (Course has User and Category FKs).
  - Parse `P2003` metadata for the constraint name — version-dependent format.
  - 404 for `category_not_found` on POST — rewritten by production CloudFront.
- Deferred alternative:
  - DB composite FK `(categoryId, userId, mode) → Category(id, userId, mode)` —
    would enforce ownership and mode for every writer; needs a Category
    composite unique key, schema + migration, and a prior data audit/repair. A
    future cross-mode move would have to keep it satisfied inside its
    transaction (e.g. clear membership → change mode → set new membership).
    Not blocked, just stricter.
- Consequences:
  - Breaking API contract for PUT: explicit `categoryId: null` no longer clears
    and a cuid no longer sets; compatible with the official web client only.
    An edit no longer re-writes a membership that changed while the editor was
    open.
  - Course write responsibilities: POST sets the initial mode and collection;
    PUT edits content only; `PATCH /courses/category` moves; a future
    cross-mode move changes mode and membership.
  - Existing rows are untouched. A read-only production audit is tracked in
    STATE Known debt; a zero result only shows no inconsistent rows in that
    snapshot.
  - `PATCH /courses/category` still returns 404 `category_not_found`, which
    production CloudFront rewrites; list pages show a generic move error, so
    the UI is unaffected today (STATE Known debt).
  - Old web + new API: creating in a deleted collection gets 422
    `category_not_found`, which old web shows as its generic error. Deploy API
    before web.
  - Verification: unit tests (schemas, decision function, guest store). Local
    run of `198f4e3`: create in a collection and uncategorized, edit inside a
    collection, move in and out, guest create/edit, save after the collection
    was deleted (422 + copy, editor kept open), direct API calls (422
    `mode_mismatch`, 422 `category_not_found`, PUT with `categoryId: null` /
    another collection id / another mode keeps membership and mode). Not
    verified at acceptance: the `P2003` branch (code review only) and the
    production CloudFront path (post-deploy check).
- Supersedes / superseded-by: partially supersedes ADR-0037 (explicit `null` /
  cuid on PUT); keeps its principle that editing must not eject a course from
  its collection.

---

## ADR-0049 — Note popover: fixed top on the slot, 2-line cap, grows right inside the text column
- Status: Accepted (2026-12-21)
- Commit/PR anchor: 71228e8
- Plain summary (owner reads this): Clicking a note opens a popover whose top
  is fixed to the note slot, so every popover on a line starts at the same
  height. It never covers body text: at most two lines, growing to the right
  inside the text column; if it still doesn't fit it shifts left, and as a last
  resort shows two lines with an ellipsis.
- Context: ADR-0039 bottom-aligned the popover to the note box and grew it
  upward. Note boxes are 1 or 2 lines tall and popover height varies with
  width, so tops on the same line differed by up to 12px (measured
  2026-12-21). Tall popovers also covered the previous body line, and the
  flip-down fallback covered the anchored body line.
- Decision:
  1. Top = slot top − (popover padding-top + border); not derived from the
     note box height.
  2. NOTE_SLOT_PX 26 → 30 so a 2-line popover ends above the body line box;
     row gap (10px) absorbs the 5px rise. Popover geometry (padding, border,
     font size, line height) and the row gap become constants applied inline.
     Border style is inline too, and a max-height cap derived from the same
     constants is applied after measurement so I2 holds even if a font yields
     line boxes taller than NOTE_LINE_PX.
  3. Width (each step checks the measured line count, since hard line breaks
     make max-content width alone insufficient): natural width if it fits
     before the column's right edge in ≤ 2 lines; else fill to the right edge
     and wrap; else shift left (right edge pinned); else clamp to 2 lines at
     min(max(natural width, minWidth), column width). Column = AnnotatedText
     boxRef, read at open time.
  4. No vertical flip; no viewport-margin logic.
  5. Layout contract recorded as LN-001 in docs/reference/ui-layout-notes.md.
- Rejected alternatives:
  - Keep bottom alignment, anchor to slot bottom — tops still vary with height.
  - Allow the popover beyond the text column into the page margin — column size
    may change; owner wants the popover bound to the column.
  - Allow covering body text for long notes — owner hard constraint.
  - Reduce popover bottom padding instead of enlarging the slot — asymmetric
    look; slot budget is easier to state and test.
- Consequences:
  - Annotated lines are 4px taller (typing page and editor preview).
  - Notes longer than ~2 column-width lines are truncated with an ellipsis in
    the popover (NOTE_TEXT_MAX stays 500).
  - Popover may cover neighboring in-place notes on the same line.
  - Popover text jumps 9px right on open (left border, not text, aligns with
    the phrase).
- Supersedes / superseded-by: supersedes ADR-0039

---

## ADR-0050 — Note wrap sim honors line-break prohibitions (corrects ADR-0038 root cause)
- Status: Accepted (2026-12-21)
- Commit/PR anchor: 479feb1
- Plain summary (owner reads this): The note-width simulator now keeps
  punctuation together with the text it belongs to, the way the browser does.
  Notes such as `bɪniːθ "在...之下"` were cut off with an ellipsis because the
  simulator allowed line breaks that the browser does not, and then decided
  the bubble did not need to widen. The 6px safety margin stays.
- Context: On the typing page, the note for `{beneath}` in *The Buried Giant*,
  `bɪniːθ "在...之下"`, showed an ellipsis although the gap to the next note
  was 48.20px, above the 24px extension threshold, and the width cap before
  the next note was 111.69px. The bubble stayed at its phrase width, 67.48px.
  Chromium needs about 72.5px to show this note on two lines.

  At 67.48px the line breaks differed:
  - Simulator: `bɪniːθ "` / `在...之下"` (2 lines)
  - Browser: `bɪniːθ` / `"在...之` / `下"` (3 lines)

  The simulator left the opening quote at the end of the first line. The
  browser moves that quote to the next line. Because the simulator reported
  2 lines, `extendNoteWidths` returned at `if (fits(note.width)) continue;`.
  The binary search and the slack were never reached.

  ADR-0038 described a ≥3px difference on the conspires sample
  `kənspaɪə/暗中配合（非贬义）/ 原意-共谋；图谋（一般贬义）` as a pixel-level
  dead zone between the simulator and `-webkit-line-clamp`, and raised the
  slack from 2px to 6px. At 178px the line breaks were:
  - Simulator: `kənspaɪə/暗中配合（非贬义）` / `/ 原意-共谋；图谋（一般贬义）`
  - Browser: `kənspaɪə/暗中配合（非贬` / `义）/ 原意-共谋；图谋（一般贬` / `义）`

  The simulator broke between `）` and `/`. The browser does not start a line
  with `/`. That difference is a line-break rule mismatch. Slack of 6px
  happened to cover that sample. When the line-break rules disagree and the
  simulator reports that the current width fits, increasing slack has no
  effect, because `fits(note.width)` exits before slack is applied.

  Two further mismatches appeared in comparison with Chromium:
  - `aaaa 〈中文〉原意` at 60px: simulator `aaaa 〈` / `中文〉原意`;
    Chromium `aaaa ` / `〈中文〉原` / `意`.
  - The conspires sample at 74.5px: the simulator started a line with `-`
    (`-共谋；图谋`); Chromium kept the hyphen at the end of `意-`.
- Decision:
  1. **Fix tokenization, keep canvas measurement.** `tokenizeForWrap` glues
     tokens where the browser prohibits a line break. Hidden DOM measurement
     is not used. `useTextMeasurement` and charEdges are unchanged.
  2. **Characters that must not start a line** join the previous token when
     there is no space before them:
     - ASCII: `, . ; : ! ? / ) ] } -`
     - CJK and full-width: `，。、；：！？）》」』】〉〕`
     - closing quotes: `” ’`
  3. **Characters that must not end a line**: when the previous token ends
     with one of these and there is no space before the current token, the
     current token joins the previous token:
     - ASCII: `( [ {`
     - CJK and full-width: `（《「『【〈〔`
     - opening quotes: `“ ‘`
  4. **Straight quotes `"` and `'` belong to both groups.** Neither side
     breaks unless a space separates the quote from the neighboring text.
     This follows UAX #14 LB19 for quotation marks that do not distinguish
     opening from closing. The cost of a wrong guess is asymmetric: a
     conservative simulator can make a bubble a few pixels wider, still
     within hardCap; an optimistic simulator skips extension and leaves the
     ellipsis.
  5. **Glue chains.** `义` + `）` + `/` becomes one token. `"在` and `下"`
     each become one token.
  6. **Hyphen `-`** is only in the no-break-before group, following UAX #14
     LB21: no break before `-`, a break after `-` is allowed. A hyphen inside
     a Latin word such as `well-known` is already inside one word token.
  7. **Keep `NOTE_WRAP_SLACK_PX = 6`.** Extension structure, hardCap, the
     24px threshold, the 4px minimum gap, and the typing-page-only
     `extendNotes` scope are unchanged.
  8. **Known limitation.** These rules cover common brackets, quotes, and
     closing punctuation. They are not the complete UAX #14. Number-related
     rules, the dash `—`, and the ellipsis `…` are not covered. If a note is
     truncated again, compare the line breaks produced by the simulator and
     the browser before changing slack.
- Rejected alternatives:
  - Raise slack again — slack is skipped when the simulator says the current
    width already fits.
  - Hidden DOM `fits()` in production — measurement cost rejected by ADR-0016
    and ADR-0038.
  - Decide whether a straight quote is opening or closing from its position —
    a wrong classification can leave a break that the browser forbids.
  - Leave `〈〉〔〕` and `-` to the 6px slack — a line-break mismatch can skip
    extension before slack runs, and the size of the mismatch depends on the
    text.
- Consequences:
  - The beneath note enters extension and widens to about 79px, within the
    111.69px cap, and shows its full text on two lines.
  - The simulator is more conservative around the listed punctuation, so some
    notes can become wider. Extended widths remain limited by hardCap.
  - ADR-0038 keeps slack at 6px. Its explanation of the conspires difference
    as a pixel-level dead zone is corrected here.
- Supersedes / superseded-by: partially supersedes the root-cause explanation
  in ADR-0038; ADR-0038 slack value remains in effect.

---

## ADR-0051 — Typing page: Edit this course link, background session snapshot, and paused countdown fix
- Status: Accepted (2026-12-21)
- Commit/PR anchor: 26a59f5 (paused countdown fix); 3649902 (Edit this course)
- Plain summary (owner reads this): The typing page has an "Edit this course"
  text link after the course title, styled like "Export .txt". It opens the
  course editor immediately. A signed-in user's current practice is saved in
  the background. A guest with progress is asked before that progress is
  discarded. A started countdown freezes when Edit is clicked and continues
  from the remaining time on the next accepted keystroke.
- Context: Editing a course from the typing page should use the same editor as
  the course-card Edit action and leave the user on the typing page with the
  saved course. Unsaved practice and a running countdown need defined behavior
  while the editor is open. Starting a fresh session while the countdown was
  paused previously cleared the pause without recalibrating the countdown, so
  the paused duration was subtracted from the remaining time.
- Decision:
  1. **Entry.** Add an "Edit this course" link button after the title on the
     typing page. It reuses `CourseEditorModal` and `useSaveCourse`.
  2. **Visibility.** Signed-in users see the link on every course. Guests see
     it only on courses that are not read-only. The visibility rules for Edit
     on course cards are unchanged.
  3. **Click behavior.** The editor opens immediately.
     - Signed-in user with progress: the current practice segment is captured
       as a snapshot and saved in the background, with no confirmation.
     - Guest with progress: a confirmation asks "Editing this course will
       discard your current progress. Continue?". Confirming discards the
       progress and opens the editor.
     - No progress: the editor opens directly.
     IME composition ignores the click. The link is disabled while the
     timer-end dialog is open or a manual session save is pending.
  4. **Input blocking.** While the editor is open, and while a snapshot
     exists, all typing input is rejected. `isTypingInputAccepted` makes this
     decision, including the paths where a keystroke or paste would resume the
     countdown. Existing guards for manual save, the timer-end dialog, and the
     Any-key boundary save remain separate.
  5. **Countdown.** Clicking Edit freezes a countdown that has started. It
     stays frozen after the editor closes. The first keystroke after input is
     accepted again continues from the remaining time.
  6. **Snapshot status.** While the editor is closed and the snapshot is
     saving, the page shows "Saving your session…". If saving fails, the page
     shows "Couldn't save your session from before editing." with Retry and
     Discard. A failed snapshot blocks leaving the page for a signed-in user,
     and Save and leave in the leave confirmation saves the snapshot. While a
     request for the snapshot is in progress, Retry and Save and leave cannot
     submit it again. The snapshot save does not retry automatically
     (`retry: 0`).
  7. **Course cache.** After a course is saved, `useSaveCourse` writes the new
     course synchronously into the single-course cache through
     `courseCache.ts` (`['course', id]` for signed-in users and
     `['guest-course', id]` for guests). Existing list invalidation remains.
  8. **Layout.**
     - The link follows the title and is outside `<h1>`.
     - On the same line, it aligns with the title on the text baseline. The
       gap comes from a space with `word-spacing: 8px`.
     - When it does not fit, it wraps to the next line and aligns with the
       left edge of the title.
     - Adding the link does not change the height of `<h1>`.
     - It shares `typingTextLinkClass()` with "Export .txt", in both the
       enabled and disabled states.
     - The control remains a `<button>` because it performs an action on the
       page.
  9. **Revision of ADR-0014.** When a new practice segment starts while the
     countdown is paused (manual Save, or the Any-key mode-switch save), the
     countdown first recalibrates its start from the remaining time and then
     leaves the paused state. The paused duration is no longer subtracted.
     The fix is commit `26a59f5`.
- Rationale:
  - Edit is a course-management action, in the same category as Export .txt,
    so it uses the text-link style instead of the bordered button used for
    practice actions.
  - This is the second place that saves practice automatically, after
    ADR-0045.
  - Opening the editor immediately and saving in the background was chosen
    because the click must respond at once.
  - The background save cannot reuse `submitMutation`, because that mutation
    clears the input and moves focus after a successful save.
  - There is no automatic retry because the request that saves practice is
    not idempotent and could create duplicate records.
  - Input stays read-only while a snapshot exists, so the page has at most one
    unsaved practice segment at any time.
  - The countdown uses the freeze approach. Continuing the countdown during
    editing was rejected because it could reach zero during editing and the
    timer-end dialog would cover the editor. Returning to the unstarted state
    was rejected because it would discard time already used.
- Why this layout is not an LN entry and has no guard: this styling is written
  in class names and is not a geometry constant. The only check that verifies
  it is a Playwright test that does not run in CI. The two links share one
  style function, which keeps them consistent through the code structure. If a
  later style change breaks this, it can be promoted to an LN entry.
- Rejected alternatives:
  - Bordered button style, the same as Set session timer.
  - Placing the button inside `<h1>`.
  - Creating the gap with `ml-3`, which adds an indent after the link wraps.
  - Saving first and then opening the editor, which delays the response to
    the click.
  - Pausing during editing and resuming when the editor closes.
  - Resetting progress only when the course body changed.
  - Discarding the snapshot immediately when saving fails.
  - Letting the countdown continue during editing, or returning it to the
    unstarted state.
  - Hiding Edit for guests on course cards as well.
  - Preserving newer statistics from the cache when writing the saved course.
- Consequences:
  - A signed-in user who opens the editor and cancels, or changes nothing,
    still creates a practice record, which may be short.
  - A guest with progress sees a confirmation when clicking Edit.
  - A manual retry can still create a duplicate record if the response is lost.
  - If the user goes back in the browser or closes the tab while the
    background save is in progress, and that save fails, this practice is
    lost.
  - The saved course response replaces the single-course cache entry,
    including its statistics, so those statistics can lag briefly behind a
    background session save; the typing page does not show cumulative course
    statistics.
- Supersedes / superseded-by: revises the paused-countdown behavior of
  ADR-0014 for starting a new practice segment; the rest of ADR-0014 remains
  in effect.

---

## ADR-0052 — Session timer strip returns after a timer block ends
- Status: Accepted (2026-12-21)
- Commit/PR anchor: e36f3ce (timer strip returns after a timer block); b6fcd77 (leave dialog copy for an unsaved pre-edit session); ae8d446 (timer icon)
- Plain summary (owner reads this): After the countdown ends and the timer-end
  dialog is closed, the session timer button appears again in its unset state,
  and the user can set a new countdown right away. The previously selected
  duration is kept. The leave confirmation uses separate wording when the
  unsaved session is the one from before editing. The timer uses one
  hand-drawn alarm clock icon in its three states.
- Context: ADR-0014 T3-A hid the timer strip for the rest of the visit after
  the timer-end dialog was handled, and only Start over restored it. After a
  countdown ends, the user continues typing and starts a new practice segment,
  but could set another countdown only through Start over. Separately, when
  the background save of the session from before editing failed and the user
  clicked Back, the leave dialog said "You have unsaved typing progress."
  There was no typing in progress at that point; the unsaved content was the
  practice from before Edit. The running countdown used the `⏱` emoji, whose
  appearance depends on the system font.
- Decision:
  1. **Timer strip after a timer block.** After the timer-end dialog closes,
     through either Save session or Don't save, the session timer button
     appears immediately in the unset (`idle`) state. The user can set a new
     countdown immediately. The `timerVisitDone` state is removed.
  2. **Previous duration.** Opening the timer settings again keeps the
     previously selected duration (`presetMinutes` and `customMinutesInput`).
     Start over still resets the duration to 30 minutes through
     `resetTimerState()`.
  3. **Hidden setting.** Setting a countdown requires the timer to be shown
     first, and showing it clears the hidden setting stored in
     `echotype-session-timer-hidden`. After a countdown ends, the full button
     is therefore always shown.
  4. **Adoption of T3-B.** This decision overturns ADR-0014 T3-A and adopts
     T3-B, which ADR-0014 rejected: the countdown can be set again after a
     timer block ends.
  5. **Leave dialog copy.** This supplements ADR-0051. `TypingLeaveDialog`
     accepts `reason: 'progress' | 'snapshot'`, with `'progress'` as the
     default and the existing text unchanged. For `'snapshot'`, the text is
     "Your session from before editing hasn't been saved. Course statistics
     update only when you save a session." `leaveDialogReason()` in
     `typingEditEntry.ts` returns `'snapshot'` when the snapshot is in the
     failed state and there is no current typing progress; otherwise it
     returns `'progress'`.
  6. **Timer icon.** The unset Set session timer button, the armed state, and
     the running countdown use the same hand-drawn alarm clock icon from
     `TimerIcon.tsx`, at 18px, before the text. It replaces the `⏱` emoji.
     The icon is decorative (`aria-hidden`), the button's accessible name
     remains "Set session timer", and the collapsed "—" control has no icon.
- Rationale:
  - After the countdown ends, the user continues typing and starts a new
    practice segment. Requiring Start over before another countdown can be set
    does not fit that continuation.
  - The leave dialog should describe the unsaved pre-edit session when that is
    the content that has not been saved.
  - The emoji's appearance depends on the system font, so one drawn icon keeps
    the three timer states consistent.
- Rejected alternatives:
  - Keep T3-A (timer strip hidden for the rest of the visit until Start over).
  - Reset the duration to 30 minutes after a timer block ends; rejected because
    a user who sets another block usually wants the same length.
  - Testing a "hidden setting stays on through a countdown" state with a test
    hook; rejected because that state cannot be reached through the interface.
  - Adding the icon only to the Set session timer button; rejected because the
    running state would keep the `⏱` emoji and the timer would use two
    different symbols.
  - Using an icon library, or copying a shape from one; rejected to avoid a new
    dependency and license notices; the icon follows the existing hand-drawn
    InfoTooltip icon.
- Consequences:
  - Users can run several timed blocks in one visit without Start over.
  - The Set session timer button is about 24px wider because of the icon; its
    height stays 38px.
  - The leave dialog has two wordings; the default wording is unchanged for
    every existing caller.
  - `phase6-timer-probe.mjs` and `phase7-pause-probe.mjs` (both still broken
    since Auth) now assert the new rule; end-to-end coverage is in
    `edit-entry-probe.mjs` E23–E31.
  - `docs/STATS.md` §2.2 is unchanged: segment save and discard rules do not
    depend on whether the strip is shown.
- Supersedes / superseded-by: supersedes ADR-0014 T3-A (strip hidden for the
  rest of the visit) and adopts the previously rejected T3-B; supplements
  ADR-0051 with the leave dialog copy for an unsaved pre-edit session.

---

## ADR-0053 — Cross-line note host: compare the first fragment with the next fragment that has text
- Status: Accepted (2026-12-22)
- Commit/PR anchor: a567e44
- Plain summary (owner reads this): When an annotated phrase spans several
  visual lines, the note text stays near the start of the phrase. If the phrase
  begins at the start of a visual line, the note is placed above that first
  line. If the phrase begins in the middle of a line, the note moves to the
  next line only when the first fragment is clearly narrower than the next
  fragment that has text.
- Context: The previous rule placed the note above the first fragment by
  default. When the first fragment contained fewer than 50% of the characters
  in the whole annotated range, the note moved to the fragment with the most
  characters. That test compared the first line with the length of the whole
  range, so a longer passage made a misplaced note more likely: the first line
  of a passage that spans many lines is a small share of the whole range even
  when that line fills the column. With an 832px text column, the annotation
  on the HearCopy passage beginning "A background service runs the capture
  session." spans 8 visual lines, and its note appeared above the 3rd line.
  The local kickoff notes, item 10, recorded this 50% fallback.
- Decision:
  1. **Candidates.** Only the first fragment and the first fragment after it
     that has text (the "next fragment") are compared. Later lines are not
     considered.
  2. **Rule 1.** If there is only one fragment, or no later fragment has text,
     the note is placed on the first fragment.
  3. **Rule 2.** If the first fragment starts at the beginning of its visual
     line, the note is placed on the first fragment. The start is detected by
     comparing the fragment's first character index with the first character
     index of that visual line.
  4. **Rule 3.** If the first fragment starts in the middle of its line and
     its pixel width is at least 90% of the next fragment's pixel width, the
     two are treated as equally wide and the note is placed on the first
     fragment. The threshold is the named constant
     `NOTE_HOST_SIMILAR_WIDTH_RATIO` (0.9).
  5. **Rule 4.** Otherwise, the note is placed on the next fragment.
  6. **Pixel width.** Widths are compared as pixel widths from `charEdges`,
     rather than as character counts.
  7. **Blank lines.** A blank-line fragment contains only `\n`. When
     `charEdges` is present, that fragment has pixel width 0 and is skipped
     when looking for the next fragment that has text. No separate branch
     handles the case where `charEdges` is absent.
  8. **Shared rule.** The typing page, the editor selection view, and the
     editor preview use the same selection in `selectNoteHost`, called by
     `buildLineData`.
  9. **Changes for annotations that span two lines.** With exactly two
     fragments, the previous condition "first fragment < 50% of the whole
     range" was equivalent to "first fragment has fewer characters than the
     second", so the previous rule chose the fragment with more characters.
     The new rule differs in three ways:
     - When the first fragment starts at the beginning of its visual line,
       the note is always placed on the first line.
     - When the first fragment starts in the middle of its line and its width
       is between 90% and 100% of the next fragment's width, the note is
       placed on the first line.
     - The comparison uses pixel width instead of character count.
- Rejected alternatives:
  - Always place the note on the first line. A phrase that begins at the end
    of a line would squeeze its note onto a small fragment.
  - Always place the note on the first line when the annotation spans three or
    more lines. An annotation spanning two full lines would still be placed on
    the wrong line, and a phrase that begins with one word at the end of a
    line and continues across full lines would squeeze its note onto that
    word.
  - Choose the first fragment that is "wide enough". There was no defined
    standard for wide enough, no rule for the case where no fragment is wide
    enough, and the choice could skip a wider next line.
  - Require every fragment to be a full line before keeping the note on the
    first line. The HearCopy passage contains short lines such as `service.`,
    `status.`, and `show it.`, so that condition would not apply and the
    misplaced note would remain.
- Consequences:
  - The note is placed either on the first fragment or on the next fragment
    that has text, never on a later one. This holds even when that next
    fragment is a short line and a longer line follows it.
  - When a phrase begins with a short standalone line, such as `Summary:`
    followed by a long paragraph, the note in the editor and the preview may
    be shown with an ellipsis, because notes there do not extend to the right.
    The typing page extends note widths and is unaffected.
  - The editor and the typing page have different column widths, so the same
    annotation can appear on different line numbers in the two views.
  - The unused `findNoteHost`, which contained the previous rule and had no
    callers, is removed.
  - Highlight bands still cover every fragment of the annotated range, and
    each note is placed on exactly one line. Per-character measurement in
    `useTextMeasurement` is unchanged.
  - Layout contract: `docs/reference/ui-layout-notes.md` LN-002. Unit tests:
    `layoutUtils.test.ts`. Browser probe: `apps/web/scripts/note-host-probe.mjs`
    (`pnpm --filter @echotype/web probe:note-host`).
- Supersedes / superseded-by: supersedes the 50% fallback for cross-line note
  placement recorded in item 10 of the local `docs/project-kickoff.md`.
  ADR-0016 (note bubble width extension) and LN-001 (note popover anchor) are
  unchanged.


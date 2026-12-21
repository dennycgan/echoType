# UI layout notes

Stable layout contracts for echoType. Restyling (colors, radius, fonts' look,
theme, any third-party design skill) MUST NOT change these invariants.
Each entry lists where it is enforced. Changing an invariant requires owner
approval and a new ADR in docs/DECISIONS.md.

Rule of thumb: properties that affect geometry (padding, border width, font
size, line height, row gaps, slot height) are constants in code and applied as
inline styles. Purely visual properties (color, background, border color,
radius, dark-mode palette) live in class names and may be restyled freely.

---

## LN-001 — Annotation note popover anchor (typing page)

Scope: `NotePopover` opened by clicking a note bubble on the typing page.

Invariants (viewport coordinates, border-box):
1. **Fixed top.** `popover.top = slotTop − (PAD_Y + BORDER)` — the popover's
   first text line sits exactly on the in-place note's first line. All popovers
   on one visual line share the same top regardless of text length.
2. **Never covers body text.** Bottom ≤ top of the body line box below the slot;
   top ≥ bottom of the previous body line. At most `NOTE_MAX_LINES` (2) lines.
3. **Grows right only, inside the text column.** Width expands rightward from the
   phrase, never past the text column's content box (`boxRef`). The column is read
   from the DOM at open time; never hard-code its width.
4. **Left edge = phrase left**, except in the fallbacks below.
5. **Fallbacks, in order:** (a) shift left with the right edge pinned to the
   column's right edge, until it fits in 2 lines; (b) if even the full column
   width needs more than 2 lines, clamp to 2 lines with an ellipsis at width
   `min(max(naturalWidth, minWidth), column width)`, keeping the left edge on the
   phrase when it fits, else pinning the right edge to the column. Never cross
   the column or the body lines.
6. The popover may cover neighboring in-place notes on the same line. It must not
   cast a downward shadow onto body text.

Enforced by:
- Constants: `apps/web/src/components/annotated-text/layoutUtils.ts`
  (`NOTE_SLOT_PX`, `NOTE_POPOVER_PAD_X_PX`, `NOTE_POPOVER_PAD_Y_PX`,
  `NOTE_POPOVER_BORDER_PX`, `NOTE_ROW_GAP_PX`, `NOTE_LINE_PX`, `NOTE_MAX_LINES`)
- Popover border style and max-height are inline; max-height =
  NOTE_MAX_LINES × NOTE_LINE_PX + 2 × PAD_Y + 2 × BORDER, applied after
  measurement.
- Placement: `apps/web/src/components/annotated-text/notePopoverPlacement.ts`
- Tests: `notePopoverPlacement.test.ts` (invariants loop), `layoutUtils.test.ts`
  (slot / gap budget)
- Decision: ADR-0049 (supersedes ADR-0039)

---

## LN-002 — Cross-line note host line

Scope: note text for annotations on the typing page, the editor selection
view, and the editor preview.

Invariants:
1. **Candidates.** The host is chosen from the first fragment of the annotated
   range and the first fragment after it that has text (the "next fragment").
   Later lines are not considered. A blank-line fragment (only `\n`) has pixel
   width 0 when `charEdges` is present and is skipped when looking for the
   next fragment that has text.
2. **Rule 1.** If there is only one fragment, or no later fragment has text,
   the note is on the first fragment.
3. **Rule 2.** If the first fragment starts at the beginning of its visual
   line, the note is on the first fragment.
4. **Rule 3.** If the first fragment starts in the middle of its line and its
   pixel width is at least `NOTE_HOST_SIMILAR_WIDTH_RATIO` (90%) of the next
   fragment's pixel width, the note is on the first fragment.
5. **Rule 4.** Otherwise, the note is on the next fragment.
6. **One host line.** Each annotation with note text has exactly one host line,
   and its note text is never shown on more than one line. `left` and `width`
   come from the host fragment before any typing-page width extension. The
   editor may temporarily hide the note that is being edited or re-anchored.
7. **Highlight.** Highlight bands still cover every fragment of the annotated
   range.
8. **Measurement.** Host selection does not change per-character measurement.

Enforced by:
- Selection: `apps/web/src/components/annotated-text/layoutUtils.ts`
  (`selectNoteHost`, `NOTE_HOST_SIMILAR_WIDTH_RATIO`), called by `buildLineData`
- Tests: `apps/web/src/components/annotated-text/layoutUtils.test.ts`
  (`buildLineData cross-line note host`)
- Local browser probe: `apps/web/scripts/note-host-probe.mjs`
  (`pnpm --filter @echotype/web probe:note-host`, N1–N10)
- Decision: ADR-0053

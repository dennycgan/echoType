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

import { NOTE_MAX_LINES, NOTE_POPOVER_BORDER_PX, NOTE_POPOVER_PAD_Y_PX } from './layoutUtils';

export type NotePopoverLayoutInput = {
  /** Note box left (viewport px). */
  phraseLeft: number;
  /** Note box width (border-box floor). */
  minWidth: number;
  /** LineDecorations top (viewport px). */
  slotTop: number;
  /** boxRef content box (viewport px). */
  column: { left: number; right: number };
  /** Line count of the note text when the popover border-box is `width` px wide (clamp OFF). */
  linesAt: (width: number) => number;
  /** Single-line (max-content) border-box width of the note text. */
  naturalWidth: number;
};

export type NotePopoverLayout = {
  top: number;
  left: number;
  width: number;
  fit: 'right' | 'shifted' | 'clamped';
};

/**
 * Compute fixed-position layout for NotePopover (LN-001).
 *
 * The top is pinned to the note slot, so every popover on one visual line
 * shares the same top. Width grows rightward inside the text column, then
 * shifts left, and only as a last resort clamps to two lines.
 *
 * `naturalWidth` is the border-box width at `max-content`. Under `pre-wrap`
 * it equals the width of the longest manual line only, and does not mean the
 * whole note is one line, so steps 2 and 3 both check the line count.
 *
 * Binary search assumes `linesAt` does not increase as width grows, and is
 * never below the number of manual lines. Step 4 first checks
 * `linesAt(colW) <= 2`, so the upper bound is guaranteed to have a solution.
 *
 * Step 5 does not stretch to the full column: once the width reaches
 * `naturalWidth`, no line soft-wraps any further, so the visible text is the
 * full text of the first two manual lines, and a wider box would not show
 * more. A long note without manual breaks has `naturalWidth > colW`, which
 * naturally yields the full column width with `left = column.left`.
 *
 * Notes without manual line breaks get the same result as the earlier
 * algorithm that did not check line counts on the natural-width branch.
 */
export function computeNotePopoverPlacement(input: NotePopoverLayoutInput): NotePopoverLayout {
  const { phraseLeft, minWidth, slotTop, column, linesAt, naturalWidth } = input;

  // 1. Fixed top for every branch.
  const top = slotTop - (NOTE_POPOVER_PAD_Y_PX + NOTE_POPOVER_BORDER_PX);

  const avail = column.right - phraseLeft;
  const colW = column.right - column.left;
  const w0 = Math.max(naturalWidth, minWidth);

  // 2. Natural width, if it stays before the column's right edge and fits in 2 lines.
  if (w0 <= avail && linesAt(w0) <= NOTE_MAX_LINES) {
    return { top, left: phraseLeft, width: w0, fit: 'right' };
  }

  // 3. Extend to the column's right edge and wrap.
  if (linesAt(avail) <= NOTE_MAX_LINES) {
    return { top, left: phraseLeft, width: avail, fit: 'right' };
  }

  // 4. Shift left with the right edge pinned to the column's right edge.
  if (linesAt(colW) <= NOTE_MAX_LINES) {
    const width = smallestWidthFitting(linesAt, avail, colW);
    return { top, left: column.right - width, width, fit: 'shifted' };
  }

  // 5. Clamp to 2 lines; the ellipsis comes from -webkit-line-clamp.
  const width = Math.min(w0, colW);
  const left = phraseLeft + width <= column.right ? phraseLeft : column.right - width;
  return { top, left, width, fit: 'clamped' };
}

/**
 * Smallest width in (loExclusive, hi] at which the text fits in NOTE_MAX_LINES.
 * Precondition: linesAt(hi) <= NOTE_MAX_LINES and linesAt is non-increasing.
 * Searches whole-pixel widths and keeps `hi` itself as the fallback upper bound.
 */
function smallestWidthFitting(
  linesAt: (width: number) => number,
  loExclusive: number,
  hi: number,
): number {
  let lo = Math.floor(loExclusive) + 1;
  let high = Math.floor(hi);

  // No whole pixel lies strictly inside (loExclusive, hi], or the largest
  // whole pixel still needs more than 2 lines: use hi, which fits.
  if (lo > high || lo > hi || linesAt(high) > NOTE_MAX_LINES) return hi;

  while (lo < high) {
    const mid = (lo + high) >> 1;
    if (linesAt(mid) <= NOTE_MAX_LINES) high = mid;
    else lo = mid + 1;
  }
  return lo;
}

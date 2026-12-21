import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { computeNotePopoverPlacement } from './notePopoverPlacement.js';
import {
  NOTE_MAX_LINES,
  NOTE_POPOVER_BORDER_PX,
  NOTE_POPOVER_PAD_X_PX,
  NOTE_POPOVER_PAD_Y_PX,
} from './layoutUtils.js';

const CHAR_PX = 7.2;
const CHROME_X = 2 * NOTE_POPOVER_PAD_X_PX + 2 * NOTE_POPOVER_BORDER_PX;

/**
 * Stub line counter. Each manual line contributes at least one line, and
 * wraps further when it is wider than the content width. The manual line
 * count is therefore a lower bound at every width.
 * Wrapping per character assumes the popover sets `overflow-wrap: anywhere`,
 * so an unbreakable long token wraps instead of overflowing.
 */
function linesAtFor(text: string): (width: number) => number {
  const manual = text.split('\n');
  return (width: number) => {
    const inner = width - CHROME_X;
    let lines = 0;
    for (const line of manual) {
      const textWidth = line.length * CHAR_PX;
      if (inner <= 0) {
        lines += Math.max(1, Math.ceil(textWidth / CHAR_PX));
        continue;
      }
      lines += Math.max(1, Math.ceil(textWidth / inner));
    }
    return lines;
  };
}

function naturalWidthFor(text: string): number {
  const longest = Math.max(...text.split('\n').map((line) => line.length));
  return longest * CHAR_PX + CHROME_X;
}

const column = { left: 100, right: 700 };
const colW = column.right - column.left;

function layout(opts: {
  text: string;
  phraseLeft: number;
  minWidth?: number;
  slotTop?: number;
  column?: { left: number; right: number };
}) {
  return computeNotePopoverPlacement({
    phraseLeft: opts.phraseLeft,
    minWidth: opts.minWidth ?? 40,
    slotTop: opts.slotTop ?? 200,
    column: opts.column ?? column,
    linesAt: linesAtFor(opts.text),
    naturalWidth: naturalWidthFor(opts.text),
  });
}

describe('computeNotePopoverPlacement', () => {
  it('short note stays at the phrase and uses max(natural, minWidth)', () => {
    const text = 'short note';
    const out = layout({ text, phraseLeft: 150, minWidth: 120 });
    assert.equal(out.fit, 'right');
    assert.equal(out.left, 150);
    assert.equal(out.width, Math.max(naturalWidthFor(text), 120));
  });

  it('medium note wraps within the space up to the column right edge', () => {
    const text = 'a'.repeat(70);
    const phraseLeft = 400;
    const avail = column.right - phraseLeft;
    assert.ok(naturalWidthFor(text) > avail);
    assert.ok(linesAtFor(text)(avail) <= 2);
    const out = layout({ text, phraseLeft });
    assert.equal(out.fit, 'right');
    assert.equal(out.left, phraseLeft);
    assert.equal(out.width, avail);
  });

  it('long note near the end of the line shifts left and pins its right edge', () => {
    const text = 'a'.repeat(120);
    const phraseLeft = 620;
    const avail = column.right - phraseLeft;
    assert.ok(linesAtFor(text)(avail) > 2);
    assert.ok(linesAtFor(text)(colW) <= 2);
    const out = layout({ text, phraseLeft });
    assert.equal(out.fit, 'shifted');
    assert.equal(out.left + out.width, column.right);
    assert.ok(out.left >= column.left);
    assert.ok(out.width > avail);
    assert.ok(linesAtFor(text)(out.width) <= 2);
  });

  it('very long note without manual breaks spans the full column and clamps', () => {
    const text = 'a'.repeat(500);
    const out = layout({ text, phraseLeft: 250 });
    assert.equal(out.fit, 'clamped');
    assert.equal(out.width, colW);
    assert.equal(out.left, column.left);
  });

  it('four short manual lines clamp at max(natural, minWidth) without filling the column', () => {
    const text = 'a\nb\nc\nd';
    const phraseLeft = 150;
    const avail = column.right - phraseLeft;
    assert.ok(naturalWidthFor(text) <= avail);
    const out = layout({ text, phraseLeft, minWidth: 40 });
    assert.equal(out.fit, 'clamped');
    assert.equal(out.width, Math.max(naturalWidthFor(text), 40));
    assert.equal(out.left, phraseLeft);
    assert.notEqual(out.width, colW);
  });

  it('more than two manual lines with one line wider than the column clamps to the column', () => {
    const text = `a\n${'b'.repeat(200)}\nc`;
    assert.ok(naturalWidthFor(text) > colW);
    const out = layout({ text, phraseLeft: 180 });
    assert.equal(out.fit, 'clamped');
    assert.equal(out.width, colW);
    assert.equal(out.left, column.left);
  });

  it('more than two manual lines near the line end pins the clamped right edge', () => {
    const text = `${'a'.repeat(40)}\nb\nc`;
    const phraseLeft = 600;
    const avail = column.right - phraseLeft;
    const natural = naturalWidthFor(text);
    assert.ok(avail < natural && natural <= colW);
    const out = layout({ text, phraseLeft, minWidth: 30 });
    assert.equal(out.fit, 'clamped');
    assert.equal(out.left + out.width, column.right);
  });

  it('two short manual lines stay a narrow popover aligned to the phrase', () => {
    const text = 'first line\nsecond line';
    const out = layout({ text, phraseLeft: 160, minWidth: 20 });
    assert.equal(out.fit, 'right');
    assert.equal(out.left, 160);
    assert.equal(out.width, Math.max(naturalWidthFor(text), 20));
    assert.ok(out.width < colW / 2);
  });

  it('two notes on the same line with different text lengths share the same top', () => {
    const slotTop = 320;
    const oneLine = layout({ text: 'abyss', phraseLeft: 140, slotTop });
    const twoLines = layout({ text: 'b'.repeat(70), phraseLeft: 420, slotTop, minWidth: 90 });
    const manual = layout({ text: 'a\nb\nc\nd', phraseLeft: 500, slotTop });
    assert.equal(oneLine.top, twoLines.top);
    assert.equal(oneLine.top, manual.top);
    assert.equal(oneLine.top, slotTop - (NOTE_POPOVER_PAD_Y_PX + NOTE_POPOVER_BORDER_PX));
  });

  it('holds the top, column, and line-count invariants across combinations', () => {
    const texts = [
      'x',
      'beneath the surface',
      'a'.repeat(60),
      'a'.repeat(140),
      'word '.repeat(100),
      'a\nb',
      'a\nb\nc\nd',
      `${'c'.repeat(150)}\nd\ne`,
      '中文注释内容'.repeat(20),
    ];
    const columns = [
      { left: 0, right: 320 },
      { left: 100, right: 700 },
      { left: 40, right: 1040 },
    ];
    const slotTops = [12, 180, 455.5];

    for (const col of columns) {
      const width = col.right - col.left;
      for (const fraction of [0, 0.1, 0.35, 0.6, 0.85, 0.97]) {
        const phraseLeft = col.left + width * fraction;
        for (const text of texts) {
          for (const minWidth of [10, 60, Math.min(160, col.right - phraseLeft)]) {
            const linesAt = linesAtFor(text);
            for (const slotTop of slotTops) {
              const out = computeNotePopoverPlacement({
                phraseLeft,
                minWidth,
                slotTop,
                column: col,
                linesAt,
                naturalWidth: naturalWidthFor(text),
              });
              const label = JSON.stringify({ col, phraseLeft, text, minWidth, slotTop, out });

              // I1: top depends only on slotTop.
              assert.equal(
                out.top,
                slotTop - (NOTE_POPOVER_PAD_Y_PX + NOTE_POPOVER_BORDER_PX),
                label,
              );
              // I5: inside the column.
              assert.ok(out.left >= col.left - 1e-6, label);
              assert.ok(out.left + out.width <= col.right + 1e-6, label);
              // I6: left moves only when shifted or clamped.
              if (out.fit === 'right') assert.equal(out.left, phraseLeft, label);
              if (out.fit === 'shifted') {
                assert.ok(Math.abs(out.left + out.width - col.right) < 1e-6, label);
              }
              // Non-clamped branches fit in two lines.
              if (out.fit !== 'clamped') {
                assert.ok(linesAt(out.width) <= NOTE_MAX_LINES, label);
              }
            }
          }
        }
      }
    }
  });
});

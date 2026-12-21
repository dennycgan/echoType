import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  NOTE_LINE_PX,
  NOTE_MAX_LINES,
  NOTE_POPOVER_BORDER_PX,
  NOTE_POPOVER_PAD_Y_PX,
  NOTE_ROW_GAP_PX,
  NOTE_SLOT_PX,
  buildLineData,
  type CharEdgeMetrics,
  type LayoutAnnotation,
  type VisualLine,
} from './layoutUtils.js';

// charWidth fallback path (no charEdges): band width = charCount * 10.
const CHAR_WIDTH = 10;

const ann = (id: string, startIndex: number, endIndex: number): LayoutAnnotation => ({
  id,
  startIndex,
  endIndex,
  noteText: `note ${id}`,
});

function bandsOf(data: ReturnType<typeof buildLineData>, lineIdx: number) {
  return data[lineIdx]!.bands.map((b) => ({ id: b.id, left: b.left, width: b.width }));
}

describe('note popover geometry budget', () => {
  it('I2: the note slot fits a 2-line popover below its top padding and border', () => {
    assert.ok(
      NOTE_SLOT_PX >=
        NOTE_LINE_PX * NOTE_MAX_LINES + NOTE_POPOVER_PAD_Y_PX + NOTE_POPOVER_BORDER_PX,
    );
  });

  it('I3: the popover rise above the slot fits inside the gap between rows', () => {
    assert.ok(NOTE_POPOVER_PAD_Y_PX + NOTE_POPOVER_BORDER_PX <= NOTE_ROW_GAP_PX);
  });
});

describe('buildLineData adjacent-band gap', () => {
  it('shrinks the leading band by 3px when two phrases are index-adjacent', () => {
    // "abcd" one line; [0,1] + [2,3] touch (2 === 1 + 1)
    const lines: VisualLine[] = [[0, 3]];
    const data = buildLineData(lines, [ann('a', 0, 1), ann('b', 2, 3)], CHAR_WIDTH, 16);
    assert.deepEqual(bandsOf(data, 0), [
      { id: 'a', left: 0, width: 17 },
      { id: 'b', left: 20, width: 20 },
    ]);
  });

  it('keeps widths when any character separates the phrases', () => {
    // "ab cd": [0,1] + [3,4], index 2 (space) in between
    const lines: VisualLine[] = [[0, 4]];
    const data = buildLineData(lines, [ann('a', 0, 1), ann('b', 3, 4)], CHAR_WIDTH, 16);
    assert.deepEqual(bandsOf(data, 0), [
      { id: 'a', left: 0, width: 20 },
      { id: 'b', left: 30, width: 20 },
    ]);
  });

  it('three consecutive phrases: first two shrink, last does not', () => {
    // "abcdef": [0,1] + [2,3] + [4,5]
    const lines: VisualLine[] = [[0, 5]];
    const data = buildLineData(
      lines,
      [ann('a', 0, 1), ann('b', 2, 3), ann('c', 4, 5)],
      CHAR_WIDTH,
      16,
    );
    assert.deepEqual(bandsOf(data, 0), [
      { id: 'a', left: 0, width: 17 },
      { id: 'b', left: 20, width: 17 },
      { id: 'c', left: 40, width: 20 },
    ]);
  });

  it('does not shrink a phrase with no adjacent successor', () => {
    const lines: VisualLine[] = [[0, 3]];
    const data = buildLineData(lines, [ann('a', 0, 1)], CHAR_WIDTH, 16);
    assert.deepEqual(bandsOf(data, 0), [{ id: 'a', left: 0, width: 20 }]);
  });

  it('does not shrink when the adjacent phrase starts on the next visual line', () => {
    // Two lines [0,3] / [4,7]; a = [2,3] ends at line 0's last char,
    // b = [4,5] starts line 1. Index-adjacent but never fuse visually.
    const lines: VisualLine[] = [
      [0, 3],
      [4, 7],
    ];
    const data = buildLineData(lines, [ann('a', 2, 3), ann('b', 4, 5)], CHAR_WIDTH, 16);
    assert.deepEqual(bandsOf(data, 0), [{ id: 'a', left: 20, width: 20 }]);
    assert.deepEqual(bandsOf(data, 1), [{ id: 'b', left: 0, width: 20 }]);
  });

  it('shrinks only the tail fragment of a phrase spanning two lines', () => {
    // a = [2,5] spans line 0 ([0,3]) and line 1 ([4,7]); b = [6,7] adjacent.
    const lines: VisualLine[] = [
      [0, 3],
      [4, 7],
    ];
    const data = buildLineData(lines, [ann('a', 2, 5), ann('b', 6, 7)], CHAR_WIDTH, 16);
    // Line 0 fragment (no phrase tail): full width.
    assert.deepEqual(bandsOf(data, 0), [{ id: 'a', left: 20, width: 20 }]);
    // Line 1 tail fragment shrinks; b unchanged.
    assert.deepEqual(bandsOf(data, 1), [
      { id: 'a', left: 0, width: 17 },
      { id: 'b', left: 20, width: 20 },
    ]);
  });

  it('leaves note bubble left/width untouched for adjacent phrases', () => {
    const lines: VisualLine[] = [[0, 3]];
    const data = buildLineData(lines, [ann('a', 0, 1), ann('b', 2, 3)], CHAR_WIDTH, 16);
    assert.deepEqual(
      data[0]!.notes.map((n) => ({ id: n.id, left: n.left, width: n.width })),
      [
        { id: 'a', left: 0, width: 20 },
        { id: 'b', left: 20, width: 20 },
      ],
    );
  });
});

type FragmentExpectation = { lineIdx: number; left: number; width: number };

/** Expected fragment geometry under the charWidth fallback (no charEdges). */
function fallbackFragment(
  lines: VisualLine[],
  lineIdx: number,
  startIndex: number,
  endIndex: number,
): FragmentExpectation {
  const [ls, le] = lines[lineIdx]!;
  const cs = Math.max(startIndex, ls);
  const ce = Math.min(endIndex, le);
  return { lineIdx, left: (cs - ls) * CHAR_WIDTH, width: (ce - cs + 1) * CHAR_WIDTH };
}

function edgeFragment(
  lines: VisualLine[],
  lineIdx: number,
  startIndex: number,
  endIndex: number,
  edges: CharEdgeMetrics,
): FragmentExpectation {
  const [ls, le] = lines[lineIdx]!;
  const cs = Math.max(startIndex, ls);
  const ce = Math.min(endIndex, le);
  return {
    lineIdx,
    left: edges.left[cs]! - edges.left[ls]!,
    width: edges.right[ce]! - edges.left[cs]!,
  };
}

function notesOf(data: ReturnType<typeof buildLineData>, id: string) {
  const found: { lineIdx: number; left: number; width: number }[] = [];
  data.forEach((datum, lineIdx) => {
    for (const note of datum.notes) {
      if (note.id === id) found.push({ lineIdx, left: note.left, width: note.width });
    }
  });
  return found;
}

function assertHost(
  data: ReturnType<typeof buildLineData>,
  id: string,
  expected: FragmentExpectation,
  lines: VisualLine[],
  startIndex: number,
  endIndex: number,
) {
  const notes = notesOf(data, id);
  assert.equal(notes.length, 1, `note ${id} appears exactly once`);
  assert.deepEqual(notes[0], expected);

  lines.forEach(([ls, le], lineIdx) => {
    const overlaps = !(endIndex < ls || startIndex > le);
    const bands = data[lineIdx]!.bands.filter((b) => b.id === id);
    assert.equal(
      bands.length,
      overlaps ? 1 : 0,
      `highlight for ${id} on line ${lineIdx} covers the fragment exactly when the range overlaps it`,
    );
  });
}

describe('buildLineData cross-line note host', () => {
  it('keeps a line-start annotation on line 1 across several full lines when line 3 is longest and short lines sit between', () => {
    // Full, full, longest, short, full, short.
    const lines: VisualLine[] = [
      [0, 19],
      [20, 39],
      [40, 64],
      [65, 69],
      [70, 89],
      [90, 94],
    ];
    const data = buildLineData(lines, [ann('a', 0, 94)], CHAR_WIDTH, 16);
    assertHost(data, 'a', fallbackFragment(lines, 0, 0, 94), lines, 0, 94);
  });

  it('keeps a line-start annotation on line 1 across two full lines when line 2 is slightly longer', () => {
    const lines: VisualLine[] = [
      [0, 19],
      [20, 40],
    ];
    const data = buildLineData(lines, [ann('a', 0, 40)], CHAR_WIDTH, 16);
    assertHost(data, 'a', fallbackFragment(lines, 0, 0, 40), lines, 0, 40);
  });

  it('keeps two complete verse lines of 36 and 48 characters on line 1', () => {
    const lines: VisualLine[] = [
      [0, 35], // 36 chars
      [36, 83], // 48 chars
    ];
    const data = buildLineData(lines, [ann('a', 0, 83)], CHAR_WIDTH, 16);
    assert.equal(35 - 0 + 1, 36);
    assert.equal(83 - 36 + 1, 48);
    assertHost(data, 'a', fallbackFragment(lines, 0, 0, 83), lines, 0, 83);
  });

  it('keeps a short standalone first line such as "Summary:" on line 1 before a long paragraph', () => {
    const lines: VisualLine[] = [
      [0, 8], // "Summary:\n"
      [9, 48],
      [49, 88],
    ];
    const data = buildLineData(lines, [ann('a', 0, 88)], CHAR_WIDTH, 16);
    assertHost(data, 'a', fallbackFragment(lines, 0, 0, 88), lines, 0, 88);
  });

  it('keeps a mid-line first fragment on line 1 when it is exactly 90% of the next fragment', () => {
    // Line 0 has 30 chars; annotation starts at index 21, so the first fragment has 9 chars.
    // Line 1 fragment has 10 chars. 90 / 100 = 90%.
    const lines: VisualLine[] = [
      [0, 29],
      [30, 39],
    ];
    const data = buildLineData(lines, [ann('a', 21, 39)], CHAR_WIDTH, 16);
    const expected = fallbackFragment(lines, 0, 21, 39);
    assert.equal(expected.width, 0.9 * fallbackFragment(lines, 1, 21, 39).width);
    assertHost(data, 'a', expected, lines, 21, 39);
  });

  it('moves a mid-line first fragment to line 2 when it is slightly below 90% of the next fragment', () => {
    // First fragment: indices 14..30 = 17 chars = 170px, starting mid-line.
    // Next fragment: indices 31..49 = 19 chars = 190px.
    // 170 / 190 ≈ 89.5% < 90%.
    const lines: VisualLine[] = [
      [0, 30],
      [31, 49],
    ];
    const startIndex = 14;
    const endIndex = 49;
    const data = buildLineData(lines, [ann('a', startIndex, endIndex)], CHAR_WIDTH, 16);
    const first = fallbackFragment(lines, 0, startIndex, endIndex);
    const next = fallbackFragment(lines, 1, startIndex, endIndex);
    assert.equal(30 - startIndex + 1, 17);
    assert.equal(49 - 31 + 1, 19);
    assert.equal(first.width, 170);
    assert.equal(next.width, 190);
    assert.ok(first.width < 0.9 * next.width);
    assert.ok(first.width >= 0.89 * next.width);
    assertHost(data, 'a', next, lines, startIndex, endIndex);
  });

  it('moves a mid-line annotation spanning two lines to line 2 when the first fragment is about 30% and line 2 is wider', () => {
    // First fragment: 6 of 20 chars on line 0 = 30%. Next fragment: 14 chars.
    const lines: VisualLine[] = [
      [0, 19],
      [20, 33],
    ];
    const data = buildLineData(lines, [ann('a', 14, 33)], CHAR_WIDTH, 16);
    assertHost(data, 'a', fallbackFragment(lines, 1, 14, 33), lines, 14, 33);
  });

  it('keeps a mid-line annotation spanning two lines on line 1 when the first fragment is wider', () => {
    // First fragment: indices 5..29 = 25 chars. Next fragment: 8 chars.
    const lines: VisualLine[] = [
      [0, 29],
      [30, 37],
    ];
    const data = buildLineData(lines, [ann('a', 5, 37)], CHAR_WIDTH, 16);
    assertHost(data, 'a', fallbackFragment(lines, 0, 5, 37), lines, 5, 37);
  });

  it('moves a mid-line first fragment of about 40% to line 2 when later full lines follow and line 3 is longest', () => {
    // Line 0: 20 chars, annotation starts at index 12 -> 8 chars = 40% of the line.
    const lines: VisualLine[] = [
      [0, 19],
      [20, 39],
      [40, 64],
      [65, 84],
    ];
    const data = buildLineData(lines, [ann('a', 12, 84)], CHAR_WIDTH, 16);
    assertHost(data, 'a', fallbackFragment(lines, 1, 12, 84), lines, 12, 84);
  });

  it('skips a blank line after a short tail fragment and uses the first line of the following paragraph', () => {
    // Line 0: tail word at the end. Line 1: blank line, only "\n", width 0.
    // Line 2 and 3: long paragraph.
    const lines: VisualLine[] = [
      [0, 20], // indices 0..19 text, 20 = "\n"
      [21, 21], // blank line "\n"
      [22, 51],
      [52, 81],
    ];
    const left: number[] = [];
    const right: number[] = [];
    for (const [ls, le] of lines) {
      for (let i = ls; i <= le; i++) {
        const isNewline = (i === 20 || i === 21) && i === le;
        const col = i - ls;
        left.push(col * CHAR_WIDTH);
        right.push(isNewline ? col * CHAR_WIDTH : (col + 1) * CHAR_WIDTH);
      }
    }
    const edges: CharEdgeMetrics = { left, right };
    const blank = edgeFragment(lines, 1, 18, 81, edges);
    assert.equal(blank.width, 0, 'blank-line fragment width is 0 under charEdges');

    const data = buildLineData(lines, [ann('a', 18, 81)], CHAR_WIDTH, 16, undefined, edges);
    assertHost(data, 'a', edgeFragment(lines, 2, 18, 81, edges), lines, 18, 81);
  });

  it('places a single-line annotation on its own line', () => {
    const lines: VisualLine[] = [
      [0, 9],
      [10, 29],
      [30, 39],
    ];
    const data = buildLineData(lines, [ann('a', 13, 20)], CHAR_WIDTH, 16);
    assertHost(data, 'a', fallbackFragment(lines, 1, 13, 20), lines, 13, 20);
  });

  it('stops on the next fragment when it is a wider short line, even if the third line is a full long line', () => {
    // Line 0: short tail at the end. Line 1: wider short line. Line 2: full long line.
    const lines: VisualLine[] = [
      [0, 29],
      [30, 37], // 8 chars
      [38, 77], // 40 chars
    ];
    const startIndex = 27; // 3 chars at the end of line 0
    const endIndex = 77;
    const data = buildLineData(lines, [ann('a', startIndex, endIndex)], CHAR_WIDTH, 16);
    const first = fallbackFragment(lines, 0, startIndex, endIndex);
    const next = fallbackFragment(lines, 1, startIndex, endIndex);
    assert.ok(next.width > first.width);
    assert.ok(next.width < fallbackFragment(lines, 2, startIndex, endIndex).width);
    assertHost(data, 'a', next, lines, startIndex, endIndex);
  });

  it('chooses the host by pixel width when pixel width and character count disagree', () => {
    // Mid-line first fragment: 10 characters, each 10px wide -> 100px.
    // Next fragment: 12 characters, each 5px wide -> 60px.
    // By character count the next fragment is longer; by pixel width the first is wider.
    const lines: VisualLine[] = [
      [0, 29],
      [30, 41],
    ];
    const startIndex = 20;
    const endIndex = 41;
    const left: number[] = [];
    const right: number[] = [];
    for (let i = 0; i <= 29; i++) {
      left.push(i * 10);
      right.push((i + 1) * 10);
    }
    for (let i = 30; i <= 41; i++) {
      const col = i - 30;
      left.push(col * 5);
      right.push((col + 1) * 5);
    }
    const edges: CharEdgeMetrics = { left, right };
    const first = edgeFragment(lines, 0, startIndex, endIndex, edges);
    const next = edgeFragment(lines, 1, startIndex, endIndex, edges);
    assert.equal(first.width, 100);
    assert.equal(next.width, 60);
    assert.ok(29 - startIndex + 1 < 41 - 30 + 1, 'first fragment has fewer characters');

    const data = buildLineData(lines, [ann('a', startIndex, endIndex)], CHAR_WIDTH, 16, undefined, edges);
    assertHost(data, 'a', first, lines, startIndex, endIndex);
  });
});

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { courseStatsFromRow, type CourseStatsRow } from './courseStats.ts';

function row(overrides: Partial<CourseStatsRow>): CourseStatsRow {
  return {
    totalDurationSec: 0,
    totalCompletedPasses: 0,
    sessionCount: 0,
    totalCharCount: 0,
    totalWpmCharSum: 0,
    totalAccCharSum: 0,
    unscoredCharCount: 0,
    lastPracticedAt: null,
    ...overrides,
  };
}

describe('courseStatsFromRow averages', () => {
  it('matches the previous formula when unscoredCharCount is 0', () => {
    const stats = courseStatsFromRow(
      row({
        totalCharCount: 300,
        totalWpmCharSum: 40 * 100 + 50 * 200,
        totalAccCharSum: 0.9 * 100 + 0.8 * 200,
      }),
    );
    assert.equal(stats.avgWpm, Number(((40 * 100 + 50 * 200) / 300).toFixed(2)));
    assert.equal(stats.avgAccuracy, Number(((0.9 * 100 + 0.8 * 200) / 300).toFixed(4)));
  });

  it('keeps averages null when there are no characters', () => {
    const stats = courseStatsFromRow(row({}));
    assert.equal(stats.avgWpm, null);
    assert.equal(stats.avgAccuracy, null);
  });

  it('returns null averages when every session is Any-key', () => {
    const stats = courseStatsFromRow(
      row({
        sessionCount: 1,
        totalCharCount: 900,
        unscoredCharCount: 900,
      }),
    );
    assert.equal(stats.avgWpm, null);
    assert.equal(stats.avgAccuracy, null);
    assert.equal(stats.sessionCount, 1);
  });

  it('averages only scored sessions when an Any-key session is added', () => {
    const stats = courseStatsFromRow(
      row({
        sessionCount: 2,
        totalCharCount: 100 + 900,
        unscoredCharCount: 900,
        totalWpmCharSum: 40 * 100,
        totalAccCharSum: 0.9 * 100,
      }),
    );
    assert.equal(stats.avgWpm, 40);
    assert.equal(stats.avgAccuracy, 0.9);
  });
});

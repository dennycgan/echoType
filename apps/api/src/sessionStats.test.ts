import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CreateSessionInput, courseStatsFromRow } from '@echotype/shared';
import { courseUpdateForSession } from './sessionStats.js';

const baseInput = {
  courseId: 'clh3am1yt0000qzrmn831i7rn',
  startedAt: '2026-12-21T00:00:00.000Z',
  endedAt: '2026-12-21T00:01:00.000Z',
  durationSec: 60,
  loopCount: 1,
  pasteRanges: [],
};

type CourseTotals = {
  totalDurationSec: number;
  totalCompletedPasses: number;
  sessionCount: number;
  totalCharCount: number;
  totalWpmCharSum: number;
  totalAccCharSum: number;
  unscoredCharCount: number;
  lastPracticedAt: Date | null;
};

type StoredSession = { charCount: number; usedAnyKey: boolean };

function incrementOf(value: unknown): number {
  if (value && typeof value === 'object' && 'increment' in value) {
    return Number((value as { increment: number }).increment);
  }
  return 0;
}

/** Apply the route's course update the way Prisma increments would. */
function saveSession(
  course: CourseTotals,
  sessions: StoredSession[],
  raw: Record<string, unknown>,
): void {
  const body = CreateSessionInput.parse(raw);
  const update = courseUpdateForSession(body);
  sessions.push({ charCount: body.charCount, usedAnyKey: body.usedAnyKey });
  course.totalDurationSec += incrementOf(update.totalDurationSec);
  course.totalCompletedPasses += incrementOf(update.totalCompletedPasses);
  course.sessionCount += incrementOf(update.sessionCount);
  course.totalCharCount += incrementOf(update.totalCharCount);
  course.totalWpmCharSum += incrementOf(update.totalWpmCharSum);
  course.totalAccCharSum += incrementOf(update.totalAccCharSum);
  course.unscoredCharCount += incrementOf(update.unscoredCharCount);
  if (update.lastPracticedAt instanceof Date) course.lastPracticedAt = update.lastPracticedAt;
}

function emptyCourse(): CourseTotals {
  return {
    totalDurationSec: 0,
    totalCompletedPasses: 0,
    sessionCount: 0,
    totalCharCount: 0,
    totalWpmCharSum: 0,
    totalAccCharSum: 0,
    unscoredCharCount: 0,
    lastPracticedAt: null,
  };
}

describe('courseUpdateForSession', () => {
  it('Any-key session only adds unscoredCharCount and leaves WPM/accuracy sums unchanged', () => {
    const course = emptyCourse();
    const sessions: StoredSession[] = [];
    saveSession(course, sessions, {
      ...baseInput,
      charCount: 100,
      errorCount: 10,
      wpm: 40,
      accuracy: 0.9,
    });
    const wpmBefore = course.totalWpmCharSum;
    const accBefore = course.totalAccCharSum;

    saveSession(course, sessions, {
      ...baseInput,
      charCount: 900,
      errorCount: 0,
      wpm: 150,
      accuracy: 1,
      usedAnyKey: true,
    });

    assert.equal(course.unscoredCharCount, 900);
    assert.equal(course.totalWpmCharSum, wpmBefore);
    assert.equal(course.totalAccCharSum, accBefore);
    assert.equal(course.totalCharCount, 1000);
    assert.equal(course.sessionCount, 2);
    assert.equal(course.totalDurationSec, 120);
    assert.equal(course.totalCompletedPasses, 2);

    const stats = courseStatsFromRow(course);
    assert.equal(stats.avgWpm, 40);
    assert.equal(stats.avgAccuracy, 0.9);
  });

  it('treats a missing usedAnyKey as false', () => {
    const body = CreateSessionInput.parse({
      ...baseInput,
      charCount: 50,
      errorCount: 0,
      wpm: 30,
      accuracy: 1,
    });
    assert.equal(body.usedAnyKey, false);

    const update = courseUpdateForSession(body);
    assert.equal(update.unscoredCharCount, undefined);
    assert.deepEqual(update.totalWpmCharSum, { increment: 30 * 50 });
    assert.deepEqual(update.totalAccCharSum, { increment: 1 * 50 });
  });

  it('keeps unscoredCharCount equal to the sum of Any-key session charCounts', () => {
    const course = emptyCourse();
    const sessions: StoredSession[] = [];
    const inputs = [
      { charCount: 100, wpm: 40, accuracy: 0.9 },
      { charCount: 900, wpm: 150, accuracy: 1, usedAnyKey: true },
      { charCount: 0, wpm: 0, accuracy: 1, usedAnyKey: true },
      { charCount: 25, wpm: 55, accuracy: 0.8, usedAnyKey: false },
      { charCount: 70, wpm: 120, accuracy: 1, usedAnyKey: true },
    ];
    for (const input of inputs) {
      saveSession(course, sessions, { ...baseInput, errorCount: 0, ...input });
    }

    const expected = sessions
      .filter((s) => s.usedAnyKey)
      .reduce((sum, s) => sum + s.charCount, 0);
    assert.equal(expected, 970);
    assert.equal(course.unscoredCharCount, expected);
  });
});

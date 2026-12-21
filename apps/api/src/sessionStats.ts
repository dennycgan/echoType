import type { Prisma } from '@prisma/client';
import type { CreateSessionInput } from '@echotype/shared';

/**
 * Course cumulative increments for one saved session.
 * Any-key sessions still count toward time, loops, sessions, and character totals,
 * but add their characters to unscoredCharCount and skip the weighted WPM/accuracy sums.
 */
export function courseUpdateForSession(body: CreateSessionInput): Prisma.CourseUpdateInput {
  const update: Prisma.CourseUpdateInput = {
    totalDurationSec: { increment: body.durationSec },
    totalCompletedPasses: { increment: body.loopCount },
    sessionCount: { increment: 1 },
    totalCharCount: { increment: body.charCount },
    lastPracticedAt: new Date(body.endedAt),
  };

  if (body.usedAnyKey) {
    update.unscoredCharCount = { increment: body.charCount };
  } else {
    update.totalWpmCharSum = { increment: body.wpm * body.charCount };
    update.totalAccCharSum = { increment: body.accuracy * body.charCount };
  }

  return update;
}

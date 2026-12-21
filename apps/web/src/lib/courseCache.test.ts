import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { QueryClient } from '@tanstack/react-query';
import type { CourseDTO, CourseStatsDTO } from '@echotype/shared';
import {
  applyCourseSaveSuccess,
  applySavedCourseToCache,
  mergeCourseStatsIntoCache,
} from './courseCache.js';

const stats: CourseStatsDTO = {
  totalDurationSec: 0,
  totalCompletedPasses: 0,
  sessionCount: 0,
  lastPracticedAt: null,
  avgWpm: null,
  avgAccuracy: null,
};

function course(overrides: Partial<CourseDTO> = {}): CourseDTO {
  return {
    id: 'course-1',
    title: 'Old title',
    content: 'Old content',
    mode: 'SHORT',
    categoryId: null,
    categoryName: null,
    description: null,
    annotations: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    stats,
    lastPracticeHere: false,
    ...overrides,
  };
}

const saved = course({
  title: 'New title',
  content: 'New content',
  annotations: [
    { id: 'a1', startIndex: 0, endIndex: 2, noteText: 'note', anchoredText: 'New' },
  ],
});

describe('U7 course cache writes', () => {
  it('writes the saved course to the signed-in detail key', () => {
    const qc = new QueryClient();
    qc.setQueryData(['course', 'course-1'], course());
    applySavedCourseToCache(qc, false, saved);
    const cached = qc.getQueryData<CourseDTO>(['course', 'course-1']);
    assert.equal(cached?.content, 'New content');
    assert.equal(cached?.title, 'New title');
    assert.equal(cached?.annotations.length, 1);
    assert.equal(qc.getQueryData(['guest-course', 'course-1']), undefined);
  });

  it('writes the saved course to the guest detail key', () => {
    const qc = new QueryClient();
    qc.setQueryData(['guest-course', 'course-1'], course());
    applySavedCourseToCache(qc, true, saved);
    const cached = qc.getQueryData<CourseDTO>(['guest-course', 'course-1']);
    assert.equal(cached?.content, 'New content');
    assert.equal(cached?.title, 'New title');
    assert.equal(cached?.annotations[0]?.noteText, 'note');
    assert.equal(qc.getQueryData(['course', 'course-1']), undefined);
  });

  it('merges snapshot stats without replacing newly saved content', () => {
    const qc = new QueryClient();
    applySavedCourseToCache(qc, false, saved);
    const nextStats = { ...stats, sessionCount: 1, totalDurationSec: 12 };
    mergeCourseStatsIntoCache(qc, 'course-1', nextStats);
    const cached = qc.getQueryData<CourseDTO>(['course', 'course-1']);
    assert.equal(cached?.content, 'New content');
    assert.equal(cached?.title, 'New title');
    assert.equal(cached?.stats.sessionCount, 1);
  });

  it('still invalidates the signed-in course list and collections', async () => {
    const qc = new QueryClient();
    qc.setQueryData(['courses', 'SHORT'], [course()]);
    qc.setQueryData(['categories', 'SHORT'], []);
    qc.setQueryData(['course', 'course-1'], course());
    applyCourseSaveSuccess(qc, false, saved);
    assert.equal(qc.getQueryState(['courses', 'SHORT'])?.isInvalidated, true);
    assert.equal(qc.getQueryState(['categories', 'SHORT'])?.isInvalidated, true);
    assert.equal(qc.getQueryData<CourseDTO>(['course', 'course-1'])?.content, 'New content');
  });

  it('still invalidates the guest course list and collections', () => {
    const qc = new QueryClient();
    qc.setQueryData(['guest-courses', 'SHORT'], [course()]);
    qc.setQueryData(['guest-categories', 'SHORT'], []);
    qc.setQueryData(['guest-course', 'course-1'], course());
    applyCourseSaveSuccess(qc, true, saved);
    assert.equal(qc.getQueryState(['guest-courses', 'SHORT'])?.isInvalidated, true);
    assert.equal(qc.getQueryState(['guest-categories', 'SHORT'])?.isInvalidated, true);
    assert.equal(qc.getQueryData<CourseDTO>(['guest-course', 'course-1'])?.content, 'New content');
  });
});

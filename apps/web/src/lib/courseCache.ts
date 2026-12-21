import type { QueryClient } from '@tanstack/react-query';
import type { CourseDTO, CourseStatsDTO } from '@echotype/shared';

export function courseDetailQueryKey(isGuest: boolean, courseId: string) {
  return isGuest ? (['guest-course', courseId] as const) : (['course', courseId] as const);
}

/** Write a saved course into the single-course cache so readers see it immediately. */
export function applySavedCourseToCache(
  qc: QueryClient,
  isGuest: boolean,
  saved: CourseDTO,
): void {
  qc.setQueryData(courseDetailQueryKey(isGuest, saved.id), saved);
}

/** Cache updates after a course create or edit succeeds, including the existing list refreshes. */
export function applyCourseSaveSuccess(qc: QueryClient, isGuest: boolean, saved: CourseDTO): void {
  applySavedCourseToCache(qc, isGuest, saved);
  if (isGuest) {
    void qc.invalidateQueries({ queryKey: ['guest-courses'] });
    void qc.invalidateQueries({ queryKey: ['guest-categories'] });
    void qc.invalidateQueries({ queryKey: ['guest-course'] });
  } else {
    void qc.invalidateQueries({ queryKey: ['courses'] });
    void qc.invalidateQueries({ queryKey: ['categories'] });
  }
}

/** Merge session stats into the signed-in course detail without replacing course content. */
export function mergeCourseStatsIntoCache(
  qc: QueryClient,
  courseId: string,
  stats: CourseStatsDTO,
): void {
  qc.setQueryData<CourseDTO>(['course', courseId], (old) => (old ? { ...old, stats } : old));
}

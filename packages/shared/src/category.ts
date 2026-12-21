import { z } from 'zod';
import { CourseMode, CourseListSort, DESCRIPTION_MAX, SEARCH_Q_MAX } from './course.js';
import { CategoryRollupDTO } from './categoryRollup.js';

export const CATEGORY_NAME_MAX = 200;
export const PATCH_COURSES_CATEGORY_MAX = 100;

export const CreateCategoryInput = z.object({
  name: z.string().trim().min(1, 'name is required').max(CATEGORY_NAME_MAX),
  mode: CourseMode,
  description: z.string().trim().max(DESCRIPTION_MAX).nullish(),
});
export type CreateCategoryInput = z.input<typeof CreateCategoryInput>;

export const UpdateCategoryInput = z.object({
  name: z.string().trim().min(1, 'name is required').max(CATEGORY_NAME_MAX),
  description: z.string().trim().max(DESCRIPTION_MAX).nullish(),
});
export type UpdateCategoryInput = z.input<typeof UpdateCategoryInput>;

export const CategoryDTO = z.object({
  id: z.string(),
  name: z.string(),
  mode: CourseMode,
  description: z.string().nullable(),
  courseCount: z.number().int().nonnegative(),
  createdAt: z.string(),
  updatedAt: z.string(),
  rollup: CategoryRollupDTO,
  /** True when the mode-wide most recently practiced course belongs to this collection. */
  lastPracticeHere: z.boolean(),
});
export type CategoryDTO = z.infer<typeof CategoryDTO>;

export const ListCategoriesQuery = z.object({
  mode: CourseMode.optional(),
  q: z.string().trim().max(SEARCH_Q_MAX).optional(),
  sort: CourseListSort.optional(),
});
export type ListCategoriesQuery = z.infer<typeof ListCategoriesQuery>;

export type CourseCategoryTargetDecision =
  | { ok: true }
  | { ok: false; error: 'category_not_found' | 'mode_mismatch' };

// Decides whether a target collection, already loaded with the current user's
// ownership scope, can receive a course of the given mode.
export function decideCourseCategoryTarget(
  target: { mode: CourseMode } | null,
  courseMode: CourseMode,
): CourseCategoryTargetDecision {
  if (!target) {
    return { ok: false, error: 'category_not_found' };
  }
  if (target.mode !== courseMode) {
    return { ok: false, error: 'mode_mismatch' };
  }
  return { ok: true };
}

export const PatchCoursesCategoryInput = z.object({
  courseIds: z.array(z.string().cuid()).min(1).max(PATCH_COURSES_CATEGORY_MAX),
  categoryId: z.string().cuid().nullable(),
});
export type PatchCoursesCategoryInput = z.infer<typeof PatchCoursesCategoryInput>;

import { z } from 'zod';
import { CourseStatsDTO } from './courseStats.js';

export const CourseMode = z.enum(['SHORT', 'ARTICLE']);
export type CourseMode = z.infer<typeof CourseMode>;

// Short and Article are user-chosen classifications. Every course uses the
// same content-length range, independent of mode.
export const COURSE_CONTENT_MIN = 5;
export const COURSE_CONTENT_MAX = 5000;

export const MAX_ANNOTATIONS = 200;
export const NOTE_TEXT_MAX = 500;
/** Optional background notes on Course (Phase 5 Category reuses this cap). */
export const DESCRIPTION_MAX = 1000;

// What the client sends per annotation. anchoredText is NOT accepted from the
// client: the server derives it from `content` at save time (see deriveAnchoredText)
// so the stored snapshot is always trustworthy. endIndex is INCLUSIVE, i.e. the
// annotated slice is content.slice(startIndex, endIndex + 1).
export const AnnotationInput = z.object({
  startIndex: z.number().int().nonnegative(),
  endIndex: z.number().int().nonnegative(),
  noteText: z.string().trim().min(1, 'note text is required').max(NOTE_TEXT_MAX),
});
export type AnnotationInput = z.infer<typeof AnnotationInput>;

export const AnnotationDTO = z.object({
  id: z.string(),
  startIndex: z.number().int(),
  endIndex: z.number().int(),
  noteText: z.string(),
  anchoredText: z.string(),
});
export type AnnotationDTO = z.infer<typeof AnnotationDTO>;

// Shared shape for create + edit. Both go through the same multi-step editor.
// Create sets the course mode and may set the initial collection. Edit does not
// own mode or collection membership: UpdateCourseInput omits both, and unknown
// keys (including mode or categoryId sent by an older client) are stripped.
// NOTE: content length is intentionally NOT constrained here. Content length is a
// business rule, not a payload-shape rule, so it lives in
// validateCourseContentLength() and is rejected with 422 — the same class as
// annotation rules — instead of Zod's 400. Zod here only guards the *shape*.
const courseFields = {
  title: z.string().trim().min(1, 'title is required').max(200),
  content: z.string(),
  description: z.string().trim().max(DESCRIPTION_MAX).nullish(),
  annotations: z.array(AnnotationInput).max(MAX_ANNOTATIONS).default([]),
};

export const CreateCourseInput = z.object({
  ...courseFields,
  mode: CourseMode,
  categoryId: z.string().cuid().nullish(),
});
// Request-payload type (z.input): annotations/categoryId are optional for callers
// because of .default()/.nullish(); .parse() still yields them fully populated.
export type CreateCourseInput = z.input<typeof CreateCourseInput>;

export const UpdateCourseInput = z.object(courseFields);
export type UpdateCourseInput = z.input<typeof UpdateCourseInput>;

export const CourseDTO = z.object({
  id: z.string(),
  title: z.string(),
  content: z.string(),
  mode: CourseMode,
  categoryId: z.string().nullable(),
  categoryName: z.string().nullable(),
  description: z.string().nullable(),
  annotations: z.array(AnnotationDTO),
  createdAt: z.string(),
  updatedAt: z.string(),
  stats: CourseStatsDTO,
  /** True when this course is the mode-wide most recently practiced (tie-break: smallest id). */
  lastPracticeHere: z.boolean(),
});
export type CourseDTO = z.infer<typeof CourseDTO>;

export const SEARCH_Q_MAX = 200;

export const CourseListSort = z.enum([
  'createdAt_desc',
  'createdAt_asc',
  'updatedAt_desc',
  'title_asc',
  'loopCount_desc',
  'totalDuration_desc',
  'lastPracticed_desc',
]);
export type CourseListSort = z.infer<typeof CourseListSort>;

export const ListCoursesQuery = z.object({
  mode: CourseMode.optional(),
  q: z.string().trim().max(SEARCH_Q_MAX).optional(),
  sort: CourseListSort.optional(),
  /** `null` = uncategorized only; omit = all courses for the user/mode filter. */
  categoryId: z.union([z.literal('null'), z.string().cuid()]).optional(),
});
export type ListCoursesQuery = z.infer<typeof ListCoursesQuery>;

export const CheckCourseTitleQuery = z.object({
  mode: CourseMode,
  title: z.string().trim().min(1).max(200),
  excludeId: z.string().cuid().optional(),
});
export type CheckCourseTitleQuery = z.infer<typeof CheckCourseTitleQuery>;

export const CourseTitleAvailabilityDTO = z.object({
  available: z.boolean(),
});
export type CourseTitleAvailabilityDTO = z.infer<typeof CourseTitleAvailabilityDTO>;

// --- Content-length business rule ---------------------------------------------
// Same class as annotation rules: the payload shape is valid, but the content
// length is outside the course range. Server returns 422; the editor and TXT
// import reuse the same result. Length is measured after whitespace
// normalization and does not depend on course mode.

export type CourseContentLengthIssueCode =
  | 'content_required'
  | 'content_too_short'
  | 'content_too_long';

export type CourseContentLengthIssue = {
  code: CourseContentLengthIssueCode;
  message: string;
};

// Returns null when the normalized content length is within
// [COURSE_CONTENT_MIN, COURSE_CONTENT_MAX], otherwise a single structured issue.
// Normalizes internally so every caller measures the same content that is stored.
export function validateCourseContentLength(content: string): CourseContentLengthIssue | null {
  const len = normalizeCourseWhitespace(content).length;
  if (len === 0) {
    return {
      code: 'content_required',
      message: 'Text content is required.',
    };
  }
  if (len < COURSE_CONTENT_MIN) {
    return {
      code: 'content_too_short',
      message: `Text must contain at least ${COURSE_CONTENT_MIN} characters.`,
    };
  }
  if (len > COURSE_CONTENT_MAX) {
    return {
      code: 'content_too_long',
      message: `Text cannot exceed ${COURSE_CONTENT_MAX} characters.`,
    };
  }
  return null;
}

// --- Content hygiene (line endings + control characters) ----------------------
// normalizeLineEndings runs before validateContentCharacters. Callers store
// LF-only content. validateContentCharacters assumes input is already normalized.

export function normalizeLineEndings(content: string): string {
  return content.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

// Whitespace normalization for course content, applied when content is
// CONFIRMED (editor Step 1 Next, .txt import, API save) — never per keystroke,
// because trimming while typing would eat trailing spaces/newlines as the user
// writes. Steps, in order:
//   1. line endings -> LF
//   2. whitespace-only lines become truly empty lines
//   3. runs of 4+ \n (= 3+ visual blank lines) compress to 3 \n (= 2 blank lines)
//   4. leading/trailing whitespace trimmed
// Interior blank lines (1-2) are preserved on purpose: they are user layout
// intent (e.g. passages from different sources separated by blank lines).
export function normalizeCourseWhitespace(raw: string): string {
  const blanked = normalizeLineEndings(raw)
    .split('\n')
    .map((line) => (line.trim() === '' ? '' : line))
    .join('\n');
  return blanked.replace(/\n{4,}/g, '\n\n\n').trim();
}

export type ContentIssueCode = 'control_character';

export type ContentIssue = {
  code: ContentIssueCode;
  index: number;
  charCode: number;
};

/** Map an index in pre-normalization content to the normalized string. */
export function remapAnnotationIndexAfterLineEndingNormalization(
  oldContent: string,
  index: number,
): number {
  let newIndex = 0;
  let oldPos = 0;
  while (oldPos < index && oldPos < oldContent.length) {
    if (oldContent[oldPos] === '\r' && oldContent[oldPos + 1] === '\n') {
      oldPos += 2;
      newIndex += 1;
    } else if (oldContent[oldPos] === '\r') {
      oldPos += 1;
      newIndex += 1;
    } else {
      oldPos += 1;
      newIndex += 1;
    }
  }
  return newIndex;
}

export function validateContentCharacters(content: string): ContentIssue | null {
  for (let i = 0; i < content.length; i++) {
    const ch = content[i]!;
    if (ch === '\n') continue;
    if (/\p{Cc}/u.test(ch)) {
      return {
        code: 'control_character',
        index: i,
        charCode: ch.codePointAt(0) ?? ch.charCodeAt(0),
      };
    }
  }
  return null;
}

export function formatContentIssueMessage(issue: ContentIssue): string {
  if (issue.charCode === 0x09) {
    return 'Text cannot contain tab characters. Please remove them and try again.';
  }
  return `Text contains an invisible character at position ${issue.index + 1}. Please remove it and try again.`;
}

export function prepareCourseContent(raw: string): {
  content: string;
  issue: ContentIssue | null;
} {
  // Full whitespace normalization (not just line endings): the app's own
  // clients send already-normalized content, so this is a no-op for them;
  // for raw API callers annotations are validated against the normalized
  // content afterwards.
  const content = normalizeCourseWhitespace(raw);
  return { content, issue: validateContentCharacters(content) };
}

// --- Annotation business rules (content-aware) --------------------------------
// Shape is validated by Zod; these rules depend on `content` and are shared by
// the server (returns 422) and, later, the editor for pre-submit checks.

export type AnnotationIssueCode =
  | 'order' // startIndex must be <= endIndex
  | 'bounds' // index outside [0, content.length)
  | 'anchor_start_whitespace' // start anchor char is whitespace
  | 'anchor_end_whitespace' // end anchor char is whitespace
  | 'ill_formed_range' // slice splits a surrogate pair / grapheme (e.g. partial emoji)
  | 'overlap'; // two annotations share characters

export type AnnotationIssue = {
  index: number; // position in the submitted annotations array
  code: AnnotationIssueCode;
  message: string;
};

// endIndex is inclusive: the anchored slice is content.slice(start, end + 1).
export function deriveAnchoredText(content: string, startIndex: number, endIndex: number): string {
  return content.slice(startIndex, endIndex + 1);
}

/** Detect lone UTF-16 surrogates (invalid for PostgreSQL text). */
function isWellFormedUtf16String(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 >= value.length) return false;
      const next = value.charCodeAt(i + 1);
      if (next < 0xdc00 || next > 0xdfff) return false;
      i++;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return false;
    }
  }
  return true;
}

/** True when the inclusive range is safe to store (no split UTF-16 surrogates). */
export function isWellFormedAnnotationRange(
  content: string,
  startIndex: number,
  endIndex: number,
): boolean {
  if (startIndex > endIndex) return false;
  return isWellFormedUtf16String(deriveAnchoredText(content, startIndex, endIndex));
}

/**
 * Expand an inclusive range to grapheme-cluster boundaries so emoji/ZWJ sequences
 * are not split. Indices remain UTF-16 code-unit offsets (same as content.length).
 */
export function expandRangeToGraphemeBoundaries(
  content: string,
  startIndex: number,
  endIndex: number,
): { startIndex: number; endIndex: number } {
  let start = startIndex;
  let end = endIndex;
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  for (const { index, segment } of segmenter.segment(content)) {
    const segEnd = index + segment.length - 1;
    if (startIndex > index && startIndex <= segEnd) {
      start = index;
    }
    if (endIndex >= index && endIndex < segEnd) {
      end = segEnd;
    }
  }
  return { startIndex: start, endIndex: end };
}

export function validateAnnotations(
  content: string,
  annotations: AnnotationInput[],
): AnnotationIssue[] {
  const issues: AnnotationIssue[] = [];
  const len = content.length;

  annotations.forEach((a, i) => {
    if (a.startIndex > a.endIndex) {
      issues.push({ index: i, code: 'order', message: 'startIndex must be <= endIndex' });
      return;
    }
    if (a.startIndex < 0 || a.endIndex >= len) {
      issues.push({
        index: i,
        code: 'bounds',
        message: `range [${a.startIndex}, ${a.endIndex}] is outside content [0, ${len - 1}]`,
      });
      return;
    }
    if (!isWellFormedAnnotationRange(content, a.startIndex, a.endIndex)) {
      issues.push({
        index: i,
        code: 'ill_formed_range',
        message: 'anchor range splits a multi-code-unit character (e.g. emoji)',
      });
      return;
    }
    if (/\s/.test(content.charAt(a.startIndex))) {
      issues.push({
        index: i,
        code: 'anchor_start_whitespace',
        message: 'start anchor cannot be a whitespace character',
      });
    }
    if (/\s/.test(content.charAt(a.endIndex))) {
      issues.push({
        index: i,
        code: 'anchor_end_whitespace',
        message: 'end anchor cannot be a whitespace character',
      });
    }
  });

  // Overlap: sort by start, then any interval whose start <= the max end seen so
  // far collides. endIndex is inclusive, so adjacent ranges (prevEnd + 1 == start)
  // do NOT overlap.
  const ordered = annotations
    .map((a, i) => ({ a, i }))
    .sort((x, y) => x.a.startIndex - y.a.startIndex || x.a.endIndex - y.a.endIndex);
  let maxEnd = -1;
  let maxOwner = -1;
  for (const { a, i } of ordered) {
    if (a.startIndex <= maxEnd) {
      issues.push({
        index: i,
        code: 'overlap',
        message: `annotation overlaps annotation #${maxOwner}`,
      });
    }
    if (a.endIndex > maxEnd) {
      maxEnd = a.endIndex;
      maxOwner = i;
    }
  }

  return issues;
}

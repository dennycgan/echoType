import {
  validateAnnotations,
  validateContentCharacters,
  validateCourseContentLength,
  formatContentIssueMessage,
  type AnnotationIssue,
  type AnnotationInput,
  type UpdateCourseInput,
} from '@echotype/shared';
import {
  STEP3_NO_ANNOTATION_MESSAGE,
  mapAnnotationIssueMessage,
} from './annotationMessages';
import type { DraftAnnotation } from './useCourseEditor';

export type PreSubmitFailure =
  | { kind: 'd5' }
  | { kind: 'content'; message: string }
  | { kind: 'content_length'; message: string }
  | { kind: 'annotation'; issues: AnnotationIssue[]; messages: string[]; highlightLocalId: number | null };

export type PreSubmitResult = { ok: true } | ({ ok: false } & PreSubmitFailure);

export function runPreSubmitValidation(
  payload: UpdateCourseInput,
  annotations: DraftAnnotation[],
  needAnnotation: boolean | null,
): PreSubmitResult {
  if (needAnnotation === true && annotations.length === 0) {
    return { ok: false, kind: 'd5' };
  }

  const contentIssue = validateContentCharacters(payload.content);
  if (contentIssue) {
    return { ok: false, kind: 'content', message: formatContentIssueMessage(contentIssue) };
  }

  const lengthIssue = validateCourseContentLength(payload.content);
  if (lengthIssue) {
    return { ok: false, kind: 'content_length', message: lengthIssue.message };
  }

  const annPayload = payload.annotations ?? [];
  const issues = validateAnnotations(payload.content, annPayload);
  if (issues.length > 0) {
    return {
      ok: false,
      kind: 'annotation',
      issues,
      messages: issues.map((issue) => mapAnnotationIssueMessage(issue, annotations, annPayload)),
      highlightLocalId: annotations[issues[0]!.index]?.localId ?? null,
    };
  }

  return { ok: true };
}

export function annotationIssuesFromApi(
  issues: AnnotationIssue[],
  annotations: DraftAnnotation[],
  payloadAnnotations: AnnotationInput[] | undefined,
): { messages: string[]; highlightLocalId: number | null } {
  const list = payloadAnnotations ?? [];
  return {
    messages: issues.map((issue) => mapAnnotationIssueMessage(issue, annotations, list)),
    highlightLocalId: annotations[issues[0]?.index ?? -1]?.localId ?? null,
  };
}

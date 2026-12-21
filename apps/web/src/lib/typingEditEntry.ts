import type { CreateSessionInput } from '@echotype/shared';

/** Whether the typing-page "Edit this course" button is shown. */
export function shouldShowEditCourseButton(input: {
  isGuest: boolean;
  isGuestReadOnly: boolean;
}): boolean {
  return !input.isGuest || !input.isGuestReadOnly;
}

/** Whether the typing-page "Edit this course" button is disabled. */
export function isEditCourseButtonDisabled(input: {
  timerEndOpen: boolean;
  submitPending: boolean;
}): boolean {
  return input.timerEndOpen || input.submitPending;
}

export type EditClickAction =
  | 'ignore'
  | 'open'
  | 'save-snapshot-and-open'
  | 'confirm-discard-and-open';

/** Decide what clicking "Edit this course" does. Manual pause counts as progress when startedAt is set. */
export function decideEditClick(input: {
  composing: boolean;
  isGuest: boolean;
  hasProgress: boolean;
}): EditClickAction {
  if (input.composing) return 'ignore';
  if (!input.hasProgress) return 'open';
  return input.isGuest ? 'confirm-discard-and-open' : 'save-snapshot-and-open';
}

export const GUEST_EDIT_DISCARD_CONFIRM =
  'Editing this course will discard your current progress. Continue?';

export type SnapshotStatus = 'empty' | 'saving' | 'failed';

export type SnapshotState<T> = {
  status: SnapshotStatus;
  payload: T | null;
};

export type SnapshotEvent = 'start' | 'success' | 'failure' | 'retry' | 'discard';

export function emptySnapshot<T>(): SnapshotState<T> {
  return { status: 'empty', payload: null };
}

/**
 * Snapshot state transitions.
 * Illegal events return the same state unchanged and accepted=false.
 * While saving, retry and discard are rejected so only one request is in flight.
 */
export function transitionSnapshot<T>(
  state: SnapshotState<T>,
  event: SnapshotEvent,
  payload?: T,
): { state: SnapshotState<T>; accepted: boolean } {
  switch (event) {
    case 'start':
      if (state.status !== 'empty' || payload === undefined) {
        return { state, accepted: false };
      }
      return { state: { status: 'saving', payload }, accepted: true };
    case 'success':
      if (state.status !== 'saving') return { state, accepted: false };
      return { state: emptySnapshot<T>(), accepted: true };
    case 'failure':
      if (state.status !== 'saving') return { state, accepted: false };
      return { state: { status: 'failed', payload: state.payload }, accepted: true };
    case 'retry':
      if (state.status !== 'failed') return { state, accepted: false };
      return { state: { status: 'saving', payload: state.payload }, accepted: true };
    case 'discard':
      if (state.status !== 'failed') return { state, accepted: false };
      return { state: emptySnapshot<T>(), accepted: true };
    default:
      return { state, accepted: false };
  }
}

export function snapshotExists<T>(state: SnapshotState<T>): boolean {
  return state.status !== 'empty';
}

/**
 * Whether typing input from the new edit-entry conditions is accepted.
 * Existing guards (manual save pending, timer-end dialog, Any-key boundary save)
 * stay outside this function.
 */
export function isTypingInputAccepted(input: {
  editorOpen: boolean;
  snapshotPresent: boolean;
}): boolean {
  return !input.editorOpen && !input.snapshotPresent;
}

export function shouldBlockNavigationForSnapshot(input: {
  isGuest: boolean;
  snapshotStatus: SnapshotStatus;
}): boolean {
  return !input.isGuest && input.snapshotStatus === 'failed';
}

export function shouldBlockNavigation(input: {
  isGuest: boolean;
  hasUnsavedProgress: boolean;
  timerEndOpen: boolean;
  snapshotStatus: SnapshotStatus;
}): boolean {
  if (input.isGuest) return false;
  return (
    input.hasUnsavedProgress ||
    input.timerEndOpen ||
    shouldBlockNavigationForSnapshot({
      isGuest: input.isGuest,
      snapshotStatus: input.snapshotStatus,
    })
  );
}

export function selectLeaveSavePayload<T>(input: {
  snapshot: SnapshotState<T>;
  currentPayload: T | null;
}): T | null {
  if (input.snapshot.status !== 'empty' && input.snapshot.payload !== null) {
    return input.snapshot.payload;
  }
  return input.currentPayload;
}

export type SessionSnapshotPayload = CreateSessionInput;

export type LeaveDialogReason = 'progress' | 'snapshot';

/**
 * Which leave-dialog copy to show.
 * A failed pre-edit snapshot with no current typing progress uses the snapshot copy.
 */
export function leaveDialogReason(input: {
  hasUnsavedProgress: boolean;
  snapshotStatus: SnapshotStatus;
}): LeaveDialogReason {
  if (input.snapshotStatus === 'failed' && !input.hasUnsavedProgress) return 'snapshot';
  return 'progress';
}

/** Notice shown above the passage for a snapshot. */
export function snapshotNotice(
  status: SnapshotStatus,
  editorOpen: boolean,
): 'saving' | 'failed' | null {
  if (editorOpen) return null;
  if (status === 'saving') return 'saving';
  if (status === 'failed') return 'failed';
  return null;
}

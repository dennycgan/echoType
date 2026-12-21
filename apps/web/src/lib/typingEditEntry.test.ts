import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  decideEditClick,
  emptySnapshot,
  isEditCourseButtonDisabled,
  isTypingInputAccepted,
  leaveDialogReason,
  selectLeaveSavePayload,
  shouldBlockNavigation,
  shouldBlockNavigationForSnapshot,
  shouldShowEditCourseButton,
  transitionSnapshot,
  type SnapshotState,
} from './typingEditEntry.js';

describe('U1 edit button visibility', () => {
  it('shows for signed-in users on read-only and editable courses', () => {
    assert.equal(shouldShowEditCourseButton({ isGuest: false, isGuestReadOnly: true }), true);
    assert.equal(shouldShowEditCourseButton({ isGuest: false, isGuestReadOnly: false }), true);
  });

  it('hides for guests on read-only courses and shows on their editable courses', () => {
    assert.equal(shouldShowEditCourseButton({ isGuest: true, isGuestReadOnly: true }), false);
    assert.equal(shouldShowEditCourseButton({ isGuest: true, isGuestReadOnly: false }), true);
  });
});

describe('U2 edit button disabled state', () => {
  it('disables while the timer-end dialog is open', () => {
    assert.equal(isEditCourseButtonDisabled({ timerEndOpen: true, submitPending: false }), true);
  });

  it('disables while a manual or Any-key save is pending', () => {
    assert.equal(isEditCourseButtonDisabled({ timerEndOpen: false, submitPending: true }), true);
  });

  it('is enabled when neither condition holds', () => {
    assert.equal(isEditCourseButtonDisabled({ timerEndOpen: false, submitPending: false }), false);
  });
});

describe('U3 edit click action', () => {
  it('ignores the click during IME composition', () => {
    assert.equal(decideEditClick({ composing: true, isGuest: false, hasProgress: true }), 'ignore');
    assert.equal(decideEditClick({ composing: true, isGuest: true, hasProgress: true }), 'ignore');
  });

  it('saves a snapshot and opens for a signed-in user with progress', () => {
    assert.equal(
      decideEditClick({ composing: false, isGuest: false, hasProgress: true }),
      'save-snapshot-and-open',
    );
  });

  it('opens directly for a signed-in user without progress', () => {
    assert.equal(decideEditClick({ composing: false, isGuest: false, hasProgress: false }), 'open');
  });

  it('asks a guest with progress to confirm discarding it', () => {
    assert.equal(
      decideEditClick({ composing: false, isGuest: true, hasProgress: true }),
      'confirm-discard-and-open',
    );
  });

  it('opens directly for a guest without progress', () => {
    assert.equal(decideEditClick({ composing: false, isGuest: true, hasProgress: false }), 'open');
  });

  it('treats manually paused progress as progress', () => {
    const pausedWithProgress = { composing: false, isGuest: false, hasProgress: true };
    assert.equal(decideEditClick(pausedWithProgress), 'save-snapshot-and-open');
  });
});

describe('U4 snapshot transitions', () => {
  const payload = { charCount: 3 };

  it('start -> success -> empty', () => {
    const started = transitionSnapshot(emptySnapshot<typeof payload>(), 'start', payload);
    assert.equal(started.accepted, true);
    assert.equal(started.state.status, 'saving');
    const done = transitionSnapshot(started.state, 'success');
    assert.equal(done.accepted, true);
    assert.deepEqual(done.state, { status: 'empty', payload: null });
  });

  it('start -> failure -> retry -> success', () => {
    let state: SnapshotState<typeof payload> = transitionSnapshot(
      emptySnapshot<typeof payload>(),
      'start',
      payload,
    ).state;
    state = transitionSnapshot(state, 'failure').state;
    assert.equal(state.status, 'failed');
    assert.deepEqual(state.payload, payload);
    const retry = transitionSnapshot(state, 'retry');
    assert.equal(retry.accepted, true);
    assert.equal(retry.state.status, 'saving');
    assert.deepEqual(retry.state.payload, payload);
    const done = transitionSnapshot(retry.state, 'success');
    assert.equal(done.state.status, 'empty');
  });

  it('failure -> discard', () => {
    const failed = transitionSnapshot(
      transitionSnapshot(emptySnapshot<typeof payload>(), 'start', payload).state,
      'failure',
    ).state;
    const discarded = transitionSnapshot(failed, 'discard');
    assert.equal(discarded.accepted, true);
    assert.equal(discarded.state.status, 'empty');
  });

  it('rejects retry and discard while saving, and retry while empty', () => {
    const saving = transitionSnapshot(emptySnapshot<typeof payload>(), 'start', payload).state;
    const retry = transitionSnapshot(saving, 'retry');
    assert.equal(retry.accepted, false);
    assert.equal(retry.state, saving);
    const discard = transitionSnapshot(saving, 'discard');
    assert.equal(discard.accepted, false);
    assert.equal(discard.state, saving);
    const emptyRetry = transitionSnapshot(emptySnapshot<typeof payload>(), 'retry');
    assert.equal(emptyRetry.accepted, false);
    assert.equal(emptyRetry.state.status, 'empty');
  });

  it('allows only one request in flight', () => {
    const saving = transitionSnapshot(emptySnapshot<typeof payload>(), 'start', payload).state;
    const second = transitionSnapshot(saving, 'start', { charCount: 9 });
    assert.equal(second.accepted, false);
    assert.deepEqual(second.state.payload, payload);

    const failed = transitionSnapshot(saving, 'failure').state;
    const firstRetry = transitionSnapshot(failed, 'retry');
    assert.equal(firstRetry.accepted, true);
    const secondRetry = transitionSnapshot(firstRetry.state, 'retry');
    assert.equal(secondRetry.accepted, false);
  });
});

describe('U5 derived behavior', () => {
  it('rejects input while the editor is open or a snapshot exists', () => {
    assert.equal(isTypingInputAccepted({ editorOpen: true, snapshotPresent: false }), false);
    assert.equal(isTypingInputAccepted({ editorOpen: false, snapshotPresent: true }), false);
    assert.equal(isTypingInputAccepted({ editorOpen: false, snapshotPresent: false }), true);
  });

  it('blocks leaving only for a signed-in user with a failed snapshot', () => {
    assert.equal(shouldBlockNavigationForSnapshot({ isGuest: false, snapshotStatus: 'failed' }), true);
    assert.equal(shouldBlockNavigationForSnapshot({ isGuest: false, snapshotStatus: 'saving' }), false);
    assert.equal(shouldBlockNavigationForSnapshot({ isGuest: false, snapshotStatus: 'empty' }), false);
    assert.equal(shouldBlockNavigationForSnapshot({ isGuest: true, snapshotStatus: 'failed' }), false);
  });

  it('keeps existing leave blocking for unsaved progress and the timer-end dialog', () => {
    assert.equal(
      shouldBlockNavigation({
        isGuest: false,
        hasUnsavedProgress: true,
        timerEndOpen: false,
        snapshotStatus: 'empty',
      }),
      true,
    );
    assert.equal(
      shouldBlockNavigation({
        isGuest: true,
        hasUnsavedProgress: true,
        timerEndOpen: false,
        snapshotStatus: 'failed',
      }),
      false,
    );
  });

  it('Save and leave uses the snapshot when one exists, otherwise current progress', () => {
    const snapshot = { status: 'failed' as const, payload: { id: 'snapshot' } };
    assert.deepEqual(
      selectLeaveSavePayload({ snapshot, currentPayload: { id: 'current' } }),
      { id: 'snapshot' },
    );
    assert.deepEqual(
      selectLeaveSavePayload({
        snapshot: emptySnapshot<{ id: string }>(),
        currentPayload: { id: 'current' },
      }),
      { id: 'current' },
    );
  });
});

describe('leave dialog reason', () => {
  const statuses = ['empty', 'saving', 'failed'] as const;

  for (const snapshotStatus of statuses) {
    for (const hasUnsavedProgress of [false, true]) {
      const expected =
        snapshotStatus === 'failed' && !hasUnsavedProgress ? 'snapshot' : 'progress';
      it(`snapshot ${snapshotStatus}, unsaved progress ${hasUnsavedProgress} -> ${expected}`, () => {
        assert.equal(leaveDialogReason({ hasUnsavedProgress, snapshotStatus }), expected);
      });
    }
  }
});

describe('U8 input rejection and pause resume', () => {
  function simulateInput(entry: 'keydown' | 'paste', state: { editorOpen: boolean; snapshotPresent: boolean; paused: boolean }) {
    if (isTypingInputAccepted(state)) {
      return { ...state, paused: false, recorded: true, entry };
    }
    return { ...state, recorded: false, entry };
  }

  for (const entry of ['keydown', 'paste'] as const) {
    it(`${entry} does not resume while the editor is open`, () => {
      const next = simulateInput(entry, { editorOpen: true, snapshotPresent: false, paused: true });
      assert.equal(next.paused, true);
      assert.equal(next.recorded, false);
    });

    it(`${entry} does not resume while a snapshot exists`, () => {
      const next = simulateInput(entry, { editorOpen: false, snapshotPresent: true, paused: true });
      assert.equal(next.paused, true);
      assert.equal(next.recorded, false);
    });

    it(`${entry} resumes once input is accepted again`, () => {
      const next = simulateInput(entry, { editorOpen: false, snapshotPresent: false, paused: true });
      assert.equal(next.paused, false);
      assert.equal(next.recorded, true);
    });
  }
});

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  countdownAfterEditClick,
  countdownAfterFreshSession,
  countdownRemainingAt,
  freezeCountdown,
  resumeCountdown,
  type CountdownState,
} from './typingCountdown.js';

const SEC = 1000;

function running(totalSec: number, startedAt = 0): CountdownState {
  return { startedAt, totalSec, remainingSec: totalSec, paused: false };
}

describe('U6 countdown freeze and resume', () => {
  it('keeps 600 seconds after freezing and resuming 10 minutes later', () => {
    const start = running(600);
    const frozen = freezeCountdown(start, 0);
    assert.equal(frozen.paused, true);
    assert.equal(frozen.remainingSec, 600);
    assert.equal(countdownRemainingAt(frozen, 600 * SEC), 600);

    const resumed = resumeCountdown(frozen, 600 * SEC);
    assert.equal(resumed.paused, false);
    assert.equal(countdownRemainingAt(resumed, 600 * SEC), 600);
    assert.equal(countdownRemainingAt(resumed, 601 * SEC), 599);
  });

  it('does not end immediately when 1 second remained and a long time passed while frozen', () => {
    const frozen = freezeCountdown({ startedAt: 0, totalSec: 600, remainingSec: 1, paused: false }, 599 * SEC);
    assert.equal(frozen.remainingSec, 1);
    const later = 599 * SEC + 60 * 60 * SEC;
    assert.equal(countdownRemainingAt(frozen, later), 1);
    const resumed = resumeCountdown(frozen, later);
    assert.equal(countdownRemainingAt(resumed, later), 1);
    assert.ok((countdownRemainingAt(resumed, later) ?? 0) > 0);
  });

  it('does nothing when the countdown has not started', () => {
    const idle: CountdownState = { startedAt: null, totalSec: null, remainingSec: null, paused: false };
    assert.deepEqual(freezeCountdown(idle, 10 * SEC), idle);
    assert.deepEqual(countdownAfterEditClick(idle, 10 * SEC), idle);
  });

  it('keeps remaining time when manually paused before the Edit flow', () => {
    const paused: CountdownState = { startedAt: 0, totalSec: 1800, remainingSec: 1790, paused: true };
    const afterEdit = countdownAfterEditClick(paused, 5 * 60 * SEC);
    assert.equal(afterEdit.paused, true);
    assert.equal(afterEdit.remainingSec, 1790);
    const resumed = resumeCountdown(afterEdit, 20 * 60 * SEC);
    assert.equal(countdownRemainingAt(resumed, 20 * 60 * SEC), 1790);
  });

  it('keeps remaining time when a paused countdown starts a fresh segment', () => {
    const paused: CountdownState = { startedAt: 0, totalSec: 1800, remainingSec: 1797, paused: true };
    const pausedFor = 5 * 60 * SEC;
    assert.equal(countdownRemainingAt(paused, pausedFor), 1797);
    const fresh = countdownAfterFreshSession(paused, pausedFor);
    assert.equal(fresh.paused, false);
    assert.equal(countdownRemainingAt(fresh, pausedFor), 1797);
    assert.equal(countdownRemainingAt(fresh, pausedFor + 10 * SEC), 1787);
  });
});

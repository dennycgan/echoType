export type CountdownState = {
  /** Wall-clock ms when the current countdown segment started; null if not started. */
  startedAt: number | null;
  /** Seconds in the current countdown segment. */
  totalSec: number | null;
  /** Last displayed remaining seconds. */
  remainingSec: number | null;
  paused: boolean;
};

export function countdownRemainingAt(state: CountdownState, now: number): number | null {
  if (state.startedAt == null || state.totalSec == null) return state.remainingSec;
  if (state.paused) return state.remainingSec;
  return state.totalSec - Math.floor((now - state.startedAt) / 1000);
}

/** Freeze a running countdown. A countdown that has not started is unchanged. */
export function freezeCountdown(state: CountdownState, now: number): CountdownState {
  if (state.startedAt == null) return state;
  if (state.paused) return state;
  return {
    ...state,
    remainingSec: countdownRemainingAt(state, now),
    paused: true,
  };
}

/** Resume a paused countdown from its remaining time, measured from `now`. */
export function resumeCountdown(state: CountdownState, now: number): CountdownState {
  if (!state.paused) return state;
  if (state.startedAt != null && state.remainingSec != null) {
    return {
      ...state,
      startedAt: now,
      totalSec: state.remainingSec,
      paused: false,
    };
  }
  return { ...state, paused: false };
}

/**
 * Start a fresh practice segment. If the countdown is paused, recalibrate it from
 * the remaining time before unpausing.
 */
export function countdownAfterFreshSession(state: CountdownState, now: number): CountdownState {
  return resumeCountdown(state, now);
}

/**
 * Clicking Edit starts a fresh segment, then freezes a countdown that has started.
 */
export function countdownAfterEditClick(state: CountdownState, now: number): CountdownState {
  const fresh = countdownAfterFreshSession(state, now);
  return freezeCountdown(fresh, now);
}
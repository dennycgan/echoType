/** Per-target-index display status for the typing page (direction R). */
export type TargetCharStatus =
  | 'untyped'
  | 'correct'
  | 'wrong'
  | 'correct-newline'
  | 'wrong-enter'
  | 'skipped-newline'
  | 'skipped-ignorable'
  | 'cursor';

export type AlignMode = 'strict' | 'forgiving' | 'anyKey';

export type AlignModeToggle = 'forgiving' | 'anyKey';

/**
 * Next mode after a switch change. Forgiving and Any-key share one state so
 * Any-key can never be on while Forgiving is off.
 */
export function nextAlignMode(
  current: AlignMode,
  toggle: AlignModeToggle,
  enabled: boolean,
): AlignMode {
  if (toggle === 'forgiving') {
    if (enabled) return current === 'anyKey' ? 'anyKey' : 'forgiving';
    return 'strict';
  }
  if (enabled) return 'anyKey';
  return current === 'anyKey' ? 'forgiving' : current;
}

/** True when a mode change enters or leaves Any-key mode. */
export function crossesAnyKeyBoundary(prev: AlignMode, next: AlignMode): boolean {
  return (prev === 'anyKey') !== (next === 'anyKey');
}

export interface SyncResult {
  targetCursor: number;
  typedConsumed: number;
  complete: boolean;
}

/** Whitespace and Unicode punctuation — forgiving grading only; cursor still visits each index. */
export function isIgnorableChar(ch: string): boolean {
  if (ch.length !== 1) return false;
  if (ch === '\n' || ch === '\r' || ch === '\t' || ch === ' ') return true;
  return /\p{Z}/u.test(ch) || /\p{P}/u.test(ch);
}

/** Letters and numbers — must match in forgiving mode (Latin case-insensitive). */
export function isCoreChar(ch: string): boolean {
  if (ch.length !== 1) return false;
  return /\p{L}/u.test(ch) || /\p{N}/u.test(ch);
}

export function forgivingCharsMatch(typedCh: string, targetCh: string): boolean {
  if (isCoreChar(typedCh) && isCoreChar(targetCh)) {
    if (/\p{Script=Latin}/u.test(typedCh) && /\p{Script=Latin}/u.test(targetCh)) {
      return typedCh.toLocaleLowerCase('en') === targetCh.toLocaleLowerCase('en');
    }
    return typedCh === targetCh;
  }
  return typedCh === targetCh;
}

/** Forgiving grading at one aligned index (cursor walk matches strict). */
export function forgivingPositionMatches(typedCh: string, targetCh: string): boolean {
  if (isIgnorableChar(targetCh)) return true;
  return forgivingCharsMatch(typedCh, targetCh);
}

function syncTypedToTargetStrict(typed: string, target: string): SyncResult {
  let u = 0;
  let t = 0;

  while (u < typed.length) {
    if (t < target.length && target[t] === '\n' && typed[u] !== '\n') {
      t++;
      continue;
    }
    if (t >= target.length) {
      u++;
      continue;
    }
    u++;
    t++;
  }

  while (t < target.length && target[t] === '\n') {
    t++;
  }

  return {
    targetCursor: t,
    typedConsumed: u,
    complete: t === target.length && u === typed.length,
  };
}

/**
 * Align typed keystrokes to target. Forgiving mode uses the same index walk as strict
 * (ADR-0007 newline skip); only error/status grading differs.
 */
export function syncTypedToTarget(
  typed: string,
  target: string,
  _mode: AlignMode = 'strict',
): SyncResult {
  return syncTypedToTargetStrict(typed, target);
}

export function isPassComplete(
  typed: string,
  target: string,
  mode: AlignMode = 'strict',
): boolean {
  return target.length > 0 && syncTypedToTarget(typed, target, mode).complete;
}

export interface AlignedGrade {
  errors: number; // graded positions that are wrong
  graded: number; // positions that count toward accuracy
}

function gradeAlignedStrict(typed: string, target: string): AlignedGrade {
  let u = 0;
  let t = 0;
  let errors = 0;
  let graded = 0;

  while (u < typed.length) {
    if (t < target.length && target[t] === '\n' && typed[u] !== '\n') {
      t++;
      continue;
    }
    graded++;
    if (t >= target.length) {
      errors++;
      u++;
      continue;
    }
    if (typed[u] !== target[t]) errors++;
    u++;
    t++;
  }

  return { errors, graded };
}

function gradeAlignedForgiving(typed: string, target: string): AlignedGrade {
  let u = 0;
  let t = 0;
  let errors = 0;
  let graded = 0;

  while (u < typed.length) {
    if (t < target.length && target[t] === '\n' && typed[u] !== '\n') {
      t++;
      continue;
    }
    if (t >= target.length) {
      if (!isIgnorableChar(typed.charAt(u))) {
        graded++;
        errors++;
      }
      u++;
      continue;
    }

    const typedCh = typed.charAt(u);
    const targetCh = target.charAt(t);

    if (typedCh === '\n' && targetCh === '\n') {
      /* Enter on a newline target is not graded. */
    } else if (typedCh === '\n') {
      graded++;
      errors++;
    } else if (!isIgnorableChar(targetCh)) {
      // Letters, numbers, and symbols (anything that is not whitespace or punctuation).
      graded++;
      if (!forgivingCharsMatch(typedCh, targetCh)) errors++;
    }
    u++;
    t++;
  }

  return { errors, graded };
}

function gradeAlignedAnyKey(typed: string, target: string): AlignedGrade {
  let u = 0;
  let t = 0;
  let graded = 0;

  while (u < typed.length) {
    if (t < target.length && target[t] === '\n' && typed[u] !== '\n') {
      t++;
      continue;
    }
    graded++;
    if (t >= target.length) {
      u++;
      continue;
    }
    u++;
    t++;
  }

  return { errors: 0, graded };
}

/** Errors and graded positions for the retained text, using ADR-0007 newline alignment. */
export function gradeAligned(
  typed: string,
  target: string,
  mode: AlignMode = 'strict',
): AlignedGrade {
  if (mode === 'anyKey') return gradeAlignedAnyKey(typed, target);
  return mode === 'forgiving'
    ? gradeAlignedForgiving(typed, target)
    : gradeAlignedStrict(typed, target);
}

export function countAlignedErrors(
  typed: string,
  target: string,
  mode: AlignMode = 'strict',
): number {
  return gradeAligned(typed, target, mode).errors;
}

/** Longest prefix of `value` that does not run past the end of target (ADR-0006 §1). */
export function clampTyped(value: string, target: string, _mode: AlignMode = 'strict'): string {
  let u = 0;
  let t = 0;
  while (u < value.length) {
    if (t < target.length && target[t] === '\n' && value[u] !== '\n') {
      t++;
      continue;
    }
    if (t >= target.length) break; // target exhausted; the rest is overflow
    u++;
    t++;
  }
  return value.slice(0, u);
}

function buildTargetStatusesStrict(typed: string, target: string): TargetCharStatus[] {
  const statuses: TargetCharStatus[] = Array.from({ length: target.length }, () => 'untyped');
  let u = 0;
  let t = 0;

  while (u < typed.length) {
    if (t < target.length && target[t] === '\n' && typed[u] !== '\n') {
      statuses[t] = 'skipped-newline';
      t++;
      continue;
    }
    if (t >= target.length) break;

    if (typed[u] === '\n' && target[t] === '\n') {
      statuses[t] = 'correct-newline';
    } else if (typed[u] === '\n') {
      statuses[t] = 'wrong-enter';
    } else if (typed[u] === target[t]) {
      statuses[t] = 'correct';
    } else {
      statuses[t] = 'wrong';
    }
    u++;
    t++;
  }

  while (t < target.length && target[t] === '\n') {
    statuses[t] = 'skipped-newline';
    t++;
  }

  if (t < target.length) {
    statuses[t] = 'cursor';
  }

  return statuses;
}

function buildTargetStatusesForgiving(typed: string, target: string): TargetCharStatus[] {
  const statuses: TargetCharStatus[] = Array.from({ length: target.length }, () => 'untyped');
  let u = 0;
  let t = 0;

  while (u < typed.length) {
    if (t < target.length && target[t] === '\n' && typed[u] !== '\n') {
      statuses[t] = 'skipped-newline';
      t++;
      continue;
    }
    if (t >= target.length) break;

    const typedCh = typed.charAt(u);
    const targetCh = target.charAt(t);

    if (typedCh === '\n' && targetCh === '\n') {
      statuses[t] = 'correct-newline';
    } else if (typedCh === '\n') {
      statuses[t] = 'wrong-enter';
    } else if (forgivingPositionMatches(typedCh, targetCh)) {
      statuses[t] = 'correct';
    } else {
      statuses[t] = 'wrong';
    }
    u++;
    t++;
  }

  while (t < target.length && target[t] === '\n') {
    statuses[t] = 'skipped-newline';
    t++;
  }

  if (t < target.length) {
    statuses[t] = 'cursor';
  }

  return statuses;
}

/** Any-key grading: every consumed target index is correct; cursor walk matches strict. */
function buildTargetStatusesAnyKey(typed: string, target: string): TargetCharStatus[] {
  const statuses: TargetCharStatus[] = Array.from({ length: target.length }, () => 'untyped');
  let u = 0;
  let t = 0;

  while (u < typed.length) {
    if (t < target.length && target[t] === '\n' && typed[u] !== '\n') {
      statuses[t] = 'skipped-newline';
      t++;
      continue;
    }
    if (t >= target.length) break;

    if (typed[u] === '\n' && target[t] === '\n') {
      statuses[t] = 'correct-newline';
    } else {
      statuses[t] = 'correct';
    }
    u++;
    t++;
  }

  while (t < target.length && target[t] === '\n') {
    statuses[t] = 'skipped-newline';
    t++;
  }

  if (t < target.length) {
    statuses[t] = 'cursor';
  }

  return statuses;
}

export function buildTargetStatuses(
  typed: string,
  target: string,
  mode: AlignMode = 'strict',
): TargetCharStatus[] {
  if (mode === 'anyKey') return buildTargetStatusesAnyKey(typed, target);
  return mode === 'forgiving'
    ? buildTargetStatusesForgiving(typed, target)
    : buildTargetStatusesStrict(typed, target);
}

/** Progress fraction from sync cursor (0..1). */
export function alignedProgress(
  typed: string,
  target: string,
  mode: AlignMode = 'strict',
): number {
  if (target.length === 0) return 0;
  const { targetCursor } = syncTypedToTarget(typed, target, mode);
  return targetCursor / target.length;
}

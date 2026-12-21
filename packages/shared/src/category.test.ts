import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { decideCourseCategoryTarget } from './category.js';

describe('decideCourseCategoryTarget', () => {
  it('accepts a target collection in the same mode', () => {
    assert.deepEqual(decideCourseCategoryTarget({ mode: 'SHORT' }, 'SHORT'), { ok: true });
    assert.deepEqual(decideCourseCategoryTarget({ mode: 'ARTICLE' }, 'ARTICLE'), { ok: true });
  });

  it('reports category_not_found when the target is unavailable', () => {
    assert.deepEqual(decideCourseCategoryTarget(null, 'SHORT'), {
      ok: false,
      error: 'category_not_found',
    });
  });

  it('reports mode_mismatch when the target collection has a different mode', () => {
    assert.deepEqual(decideCourseCategoryTarget({ mode: 'ARTICLE' }, 'SHORT'), {
      ok: false,
      error: 'mode_mismatch',
    });
    assert.deepEqual(decideCourseCategoryTarget({ mode: 'SHORT' }, 'ARTICLE'), {
      ok: false,
      error: 'mode_mismatch',
    });
  });
});

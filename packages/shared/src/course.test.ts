import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CreateCourseInput,
  UpdateCourseInput,
  normalizeCourseWhitespace,
  validateCourseContentLength,
} from './course.js';

describe('validateCourseContentLength — unified 5–5000 range', () => {
  it('rejects 4 characters', () => {
    assert.deepEqual(validateCourseContentLength('x'.repeat(4)), {
      code: 'content_too_short',
      message: 'Text must contain at least 5 characters.',
    });
  });

  for (const length of [5, 199, 200, 500, 501, 5000]) {
    it(`accepts ${length} characters`, () => {
      assert.equal(validateCourseContentLength('x'.repeat(length)), null);
    });
  }

  it('rejects 5001 characters', () => {
    assert.deepEqual(validateCourseContentLength('x'.repeat(5001)), {
      code: 'content_too_long',
      message: 'Text cannot exceed 5000 characters.',
    });
  });

  it('reports empty content as required', () => {
    assert.deepEqual(validateCourseContentLength(''), {
      code: 'content_required',
      message: 'Text content is required.',
    });
  });

  it('reports whitespace-only content as required', () => {
    assert.deepEqual(validateCourseContentLength(' \n \n '), {
      code: 'content_required',
      message: 'Text content is required.',
    });
  });

  it('accepts 5000 characters followed by trailing spaces', () => {
    const raw = `${'x'.repeat(5000)}   `;
    assert.equal(normalizeCourseWhitespace(raw).length, 5000);
    assert.equal(validateCourseContentLength(raw), null);
  });

  it('rejects abc followed by 2 trailing spaces', () => {
    const raw = 'abc  ';
    assert.equal(normalizeCourseWhitespace(raw).length, 3);
    assert.deepEqual(validateCourseContentLength(raw), {
      code: 'content_too_short',
      message: 'Text must contain at least 5 characters.',
    });
  });
});

describe('course input schemas — mode ownership', () => {
  it('keeps mode on create input', () => {
    const parsed = CreateCourseInput.parse({
      title: 'Created',
      content: 'abcde',
      mode: 'ARTICLE',
    });
    assert.equal(parsed.mode, 'ARTICLE');
  });

  it('drops an incoming mode from update input', () => {
    const parsed = UpdateCourseInput.parse({
      title: 'Edited',
      content: 'abcde',
      mode: 'ARTICLE',
    });
    assert.equal('mode' in parsed, false);
    assert.equal(parsed.title, 'Edited');
  });
});

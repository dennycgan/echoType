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

const COLLECTION_ID = 'clh1234567890abcdefghijkl';

describe('course input schemas — collection membership', () => {
  it('keeps a valid categoryId on create input', () => {
    const parsed = CreateCourseInput.parse({
      title: 'Created',
      content: 'abcde',
      mode: 'SHORT',
      categoryId: COLLECTION_ID,
    });
    assert.equal(parsed.categoryId, COLLECTION_ID);
  });

  it('allows an omitted categoryId on create input', () => {
    const parsed = CreateCourseInput.parse({
      title: 'Created',
      content: 'abcde',
      mode: 'SHORT',
    });
    assert.equal(parsed.categoryId, undefined);
  });

  it('allows a null categoryId on create input', () => {
    const parsed = CreateCourseInput.parse({
      title: 'Created',
      content: 'abcde',
      mode: 'SHORT',
      categoryId: null,
    });
    assert.equal(parsed.categoryId, null);
  });

  it('drops an incoming categoryId from update input', () => {
    const parsed = UpdateCourseInput.parse({
      title: 'Edited',
      content: 'abcde',
      categoryId: COLLECTION_ID,
    });
    assert.equal('categoryId' in parsed, false);
    assert.equal(parsed.title, 'Edited');
  });

  it('drops an explicit null categoryId from update input', () => {
    const parsed = UpdateCourseInput.parse({
      title: 'Edited',
      content: 'abcde',
      categoryId: null,
    });
    assert.equal('categoryId' in parsed, false);
    assert.equal(parsed.title, 'Edited');
  });
});

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { text, email, password, oneOf, scalar } = require('../../src/validate');
const { AppError } = require('../../src/errors');

const code = (c) => (e) => e instanceof AppError && e.code === c;

describe('text(v, min, max)', () => {
  test('returns the trimmed string when its trimmed length is within bounds', () => {
    assert.equal(text('  hello  ', 2, 5), 'hello');
    assert.equal(text('ab', 2, 2), 'ab');
  });
  test('counts length after trimming', () => {
    assert.throws(() => text('  a  ', 2, 10), code('invalid_input'));
    assert.throws(() => text('   ', 1, 10), code('invalid_input'));
  });
  test('rejects too short and too long', () => {
    assert.throws(() => text('a', 2, 5), code('invalid_input'));
    assert.throws(() => text('abcdef', 2, 5), code('invalid_input'));
  });
  test('rejects anything that is not a string', () => {
    for (const v of [undefined, null, 42, true, ['ab'], { toString: () => 'ab' }]) assert.throws(() => text(v, 1, 5), code('invalid_input'), String(v));
  });
});

describe('email(v)', () => {
  test('lower-cases and trims', () => assert.equal(email('  Ana@Example.COM '), 'ana@example.com'));
  test('needs something@something.something without spaces', () => {
    for (const v of ['ana@example', 'ana.example.com', 'a b@example.com', 'ana@exa mple.com', '@example.com', 'ana@@example.com.']) {
      assert.throws(() => email(v), (e) => e instanceof AppError && ['invalid_email', 'invalid_input'].includes(e.code), v);
    }
    assert.throws(() => email('ana@example'), code('invalid_email'));
  });
  test('5 to 160 characters, checked before the format', () => {
    assert.throws(() => email('a@b'), code('invalid_input'));
    assert.equal(email('a@b.c'), 'a@b.c');
    assert.throws(() => email(`${'a'.repeat(150)}@example.com`), code('invalid_input'));
    assert.throws(() => email(undefined), code('invalid_input'));
  });
});

describe('password(v)', () => {
  test('10 to 128 characters, returned unchanged (no trimming)', () => {
    assert.equal(password('  ten chars '), '  ten chars ');
    assert.equal(password('x'.repeat(128)), 'x'.repeat(128));
  });
  test('anything else is weak_password', () => {
    for (const v of ['x'.repeat(9), 'x'.repeat(129), 1234567890, undefined, null]) assert.throws(() => password(v), code('weak_password'), String(v));
  });
});

describe('oneOf(v, list)', () => {
  test('returns the value when it is in the list', () => assert.equal(oneOf('raw', ['standard', 'raw']), 'raw'));
  test('compares strictly', () => {
    assert.throws(() => oneOf('30', [10, 30]), code('invalid_input'));
    assert.throws(() => oneOf('RAW', ['raw']), code('invalid_input'));
    assert.throws(() => oneOf(undefined, ['raw']), code('invalid_input'));
  });
});

describe('scalar(v)', () => {
  test('keeps strings and numbers as they are', () => {
    for (const v of ['5', '', 0, 5.5, NaN]) assert.equal(scalar(v), v);
  });
  test('turns arrays, objects, booleans and null into undefined', () => {
    for (const v of [[1], ['5'], [], {}, { valueOf: () => 1 }, true, false, null, undefined]) assert.equal(scalar(v), undefined, JSON.stringify(v));
  });
});

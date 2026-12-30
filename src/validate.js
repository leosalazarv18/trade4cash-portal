// @ts-check
// Input validators: return the cleaned value or throw an AppError code.
const { fail } = require('./errors');

/**
 * @param {unknown} v
 * @param {number} min
 * @param {number} max
 * @returns {string}
 */
const text = (v, min, max) => {
  if (typeof v !== 'string') return fail('invalid_input'); // return: fail() throws; this tells TypeScript v is a string below
  const s = v.trim();
  if (s.length < min || s.length > max) fail('invalid_input');
  return s;
};
/**
 * @param {unknown} v
 * @returns {string}
 */
const email = (v) => {
  const s = text(v, 5, 160).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) fail('invalid_email');
  return s;
};
/**
 * @param {unknown} v
 * @returns {string}
 */
const password = (v) => {
  if (typeof v !== 'string' || v.length < 10 || v.length > 128) return fail('weak_password');
  return v;
};
/**
 * @template T
 * @param {unknown} v
 * @param {readonly T[]} list
 * @returns {T}
 */
const oneOf = (v, list) => (list.includes(/** @type {T} */ (v)) ? /** @type {T} */ (v) : fail('invalid_input'));

/**
 * A single JSON value for a numeric field: keeps strings and numbers, turns anything else (arrays, objects,
 * booleans, null) into undefined. Without it, Number([1]) is 1, String(['5']) is '5' and Number(true) is 1.
 * @param {unknown} v
 * @returns {string | number | undefined}
 */
const scalar = (v) => (typeof v === 'string' || typeof v === 'number' ? v : undefined);

module.exports = { text, email, password, oneOf, scalar };

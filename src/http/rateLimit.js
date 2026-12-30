// @ts-check
// In-memory fixed-window rate limiter: limit(key, max, windowMs) throws 429 once key passes max in the window.
const { httpFail } = require('./errors');

/** @returns {(key: string, max: number, windowMs: number) => void} */
function createLimiter() {
  /** @type {Map<string, { n: number, reset: number }>} */
  const hits = new Map();
  /**
   * @param {string} key
   * @param {number} max
   * @param {number} windowMs
   */
  return function limit(key, max, windowMs) {
    const now = Date.now();
    if (hits.size > 5000) for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
    let h = hits.get(key);
    if (!h || h.reset < now) hits.set(key, (h = { n: 0, reset: now + windowMs }));
    if (++h.n > max) httpFail(429, 'too_many_requests');
  };
}

module.exports = { createLimiter };

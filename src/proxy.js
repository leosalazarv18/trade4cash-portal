// @ts-check
// TRUST_PROXY is the number of reverse proxies in front of the server (0 or unset: none).
// Only then is X-Forwarded-For read; otherwise any client could pick its own rate-limit key.
/**
 * @param {string | undefined} value
 * @returns {number}
 */
function parseTrustProxy(value) {
  if (value === undefined || value === '') return 0;
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new Error(`TRUST_PROXY must be a whole number of proxies (0, 1, 2, ...), got ${JSON.stringify(value)}`);
  }
  return Number(value);
}

// Each proxy appends the address it received the request from, so with N trusted proxies the
// client is the Nth address from the right of [...X-Forwarded-For, socket address].
// Entries further left were written by the client and cannot be trusted.
/**
 * @param {{ socket: { remoteAddress?: string }, headers: import('node:http').IncomingHttpHeaders }} req
 * @param {number} trustProxy
 * @returns {string}
 */
function clientIp(req, trustProxy) {
  const remote = req.socket.remoteAddress || '';
  if (!trustProxy) return remote;
  const chain = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
  chain.push(remote);
  return chain[Math.max(0, chain.length - 1 - trustProxy)];
}

module.exports = { parseTrustProxy, clientIp };

// @ts-check
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { openDb } = require('./src/db');
const { createApi } = require('./src/http/routes');
const { errorBody } = require('./src/errors');
const { HttpError, toHttpError } = require('./src/http/errors');
const { parseTrustProxy, clientIp } = require('./src/proxy');

const PUBLIC = path.join(__dirname, 'public');
/** @type {Record<string, string>} */
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml' };
/** @type {Record<string, string>} */
const PAGES = { '/': 'index.html', '/portal': 'portal.html', '/legal': 'legal.html' };
const MAX_BODY = 16384;
const HEADERS_TIMEOUT_MS = 10_000; // whole request head must arrive within this
const REQUEST_TIMEOUT_MS = 30_000; // whole request, body included
const SHUTDOWN_TIMEOUT_MS = 10_000; // then in-flight connections are cut
// Node only enforces the two timeouts above when it checks connections, every 30 s by default.
const TIMEOUT_CHECK_MS = 1_000;

// The client went away mid-request (aborted, reset, or Node's own 408 timeout): nothing to answer.
class ClientGone extends Error {}

const SECURITY = {
  'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'X-Robots-Tag': 'noindex, nofollow',
};

/** @typedef {{ level: 'info' | 'error', msg: string, [key: string]: unknown }} LogEntry */

// One JSON object per line; errors go to stderr.
/** @param {LogEntry} entry */
function writeLog(entry) {
  const line = JSON.stringify({ time: new Date().toISOString(), ...entry }) + '\n';
  (entry.level === 'error' ? process.stderr : process.stdout).write(line);
}

/**
 * @param {http.IncomingMessage} req
 * @returns {Promise<import('./src/types').Body>}
 */
function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    /** @type {Buffer[]} */
    const chunks = [];
    req.on('data', (/** @type {Buffer} */ c) => {
      size += c.length;
      // Close the connection afterwards: the rest of the body is never read.
      if (size > MAX_BODY) { reject(new HttpError(413, 'too_large', { Connection: 'close' })); req.pause(); } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        const v = JSON.parse(Buffer.concat(chunks).toString() || '{}');
        if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error();
        resolve(v);
      } catch { reject(new HttpError(400, 'invalid_json')); }
    });
    req.on('error', () => reject(new ClientGone()));
    req.on('close', () => { if (!req.complete) reject(new ClientGone()); });
  });
}

/**
 * @param {import('./src/types').Db} [db]
 * @param {{ trustProxy?: number, log?: (entry: LogEntry) => void, headersTimeoutMs?: number, requestTimeoutMs?: number, timeoutCheckMs?: number }} [options]
 *   The timeouts are options only so tests can shorten them.
 * @returns {http.Server}
 */
function createServer(db = openDb(), {
  trustProxy = 0, log = writeLog,
  headersTimeoutMs = HEADERS_TIMEOUT_MS, requestTimeoutMs = REQUEST_TIMEOUT_MS, timeoutCheckMs = TIMEOUT_CHECK_MS,
} = {}) {
  const api = createApi(db);
  const server = http.createServer({ connectionsCheckingInterval: timeoutCheckMs }, async (req, res) => {
    const started = process.hrtime.bigint();
    const ms = () => Number(process.hrtime.bigint() - started) / 1e6;
    const ip = clientIp(req, trustProxy);
    const url = /** @type {string} */ (req.url); // always set on requests an http.Server receives
    let pathname = url.split('?')[0]; // replaced by the parsed path below; the query string is never logged
    let isApi = pathname === '/api' || pathname.startsWith('/api/');
    let errorLogged = false;
    // 'close' fires for finished and abandoned responses alike, so every request gets exactly one line.
    res.on('close', () => {
      if (errorLogged) return; // the unhandled_error line already describes this request
      if (!res.writableFinished) return log({ level: 'info', msg: 'request', method: req.method, path: pathname, status: null, aborted: true, ms: ms(), ip });
      if (pathname === '/api/health' && res.statusCode === 200) return; // health checks would flood the log
      log({ level: res.statusCode >= 500 ? 'error' : 'info', msg: 'request', method: req.method, path: pathname, status: res.statusCode, ms: ms(), ip });
    });
    for (const [k, v] of Object.entries(SECURITY)) res.setHeader(k, v);
    /**
     * @param {number} status
     * @param {string | Buffer} body
     * @param {string} type
     */
    const send = (status, body, type) => {
      // Once shutdown has begun, don't keep the socket alive: it would hold server.close() open.
      if (!server.listening) res.setHeader('Connection', 'close');
      res.writeHead(status, { 'Content-Type': type });
      res.end(body);
    };
    /**
     * @param {number} status
     * @param {unknown} value
     */
    const sendJson = (status, value) => send(status, JSON.stringify(value), 'application/json');
    try {
      try {
        // Prefix rather than resolve, so '//x' stays a path instead of becoming a host.
        pathname = new URL(url.startsWith('/') ? `http://localhost${url}` : url, 'http://localhost').pathname;
      } catch {
        throw new HttpError(400, 'bad_request');
      }
      isApi = pathname === '/api' || pathname.startsWith('/api/');
      if (isApi) {
        res.setHeader('Cache-Control', 'no-store');
        /** @type {import('./src/types').Body} */
        let body = {};
        if (req.method !== 'GET') {
          // CSRF defence: JSON-only requests with a custom header, plus SameSite=Strict cookies.
          if (req.headers['x-requested-with'] !== 'trade4cash' || !String(req.headers['content-type']).startsWith('application/json'))
            throw new HttpError(403, 'forbidden');
          body = await readJson(req);
        }
        const result = await api({ req, path: pathname, body, ip, setCookie: (c) => res.setHeader('Set-Cookie', c) });
        return sendJson(200, result);
      }
      const file = path.join(PUBLIC, PAGES[pathname] || pathname);
      if (req.method !== 'GET' || !file.startsWith(PUBLIC + path.sep) || !TYPES[path.extname(file)]) return send(404, 'Not found', 'text/plain');
      fs.readFile(file, (err, data) => (err ? send(404, 'Not found', 'text/plain') : send(200, data, TYPES[path.extname(file)])));
    } catch (e) {
      if (e instanceof ClientGone) return res.destroy();
      if (res.headersSent) return res.destroy();
      const he = toHttpError(e);
      if (he) {
        for (const [k, v] of Object.entries(he.headers)) res.setHeader(k, v);
        return isApi ? sendJson(he.status, errorBody(he.code)) : send(he.status, he.message, 'text/plain');
      }
      // Unexpected: log the details, send none.
      const err = /** @type {Partial<Error> | null | undefined} */ (e);
      errorLogged = true;
      log({
        level: 'error', msg: 'unhandled_error', method: req.method, path: pathname, status: 500, ms: ms(), ip,
        error: String(err?.message ?? err), stack: err?.stack,
      });
      return isApi ? sendJson(500, errorBody('server_error')) : send(500, 'Server error', 'text/plain');
    }
  });
  server.headersTimeout = headersTimeoutMs;
  server.requestTimeout = requestTimeoutMs;
  return server;
}

/**
 * @param {string | undefined} value
 * @returns {number}
 */
function parsePort(value) {
  if (value === undefined || value === '') return 3000;
  if (!/^\d+$/.test(value) || Number(value) > 65535) throw new Error(`PORT must be a whole number from 0 to 65535, got ${JSON.stringify(value)}`);
  return Number(value);
}

function main() {
  let trustProxy, port;
  try {
    trustProxy = parseTrustProxy(process.env.TRUST_PROXY);
    port = parsePort(process.env.PORT);
  } catch (e) {
    writeLog({ level: 'error', msg: 'invalid_config', error: /** @type {Error} */ (e).message });
    process.exit(1);
  }
  const db = openDb();
  const server = createServer(db, { trustProxy });
  server.listen(port, () => writeLog({ level: 'info', msg: 'listening', port: /** @type {import('node:net').AddressInfo} */ (server.address()).port, trustProxy }));

  let stopping = false;
  /** @param {NodeJS.Signals} signal */
  const stop = (signal) => {
    if (stopping) {
      writeLog({ level: 'error', msg: 'forced_exit', signal });
      process.exit(1);
    }
    stopping = true;
    writeLog({ level: 'info', msg: 'shutting_down', signal });
    server.close(() => {
      db.close();
      writeLog({ level: 'info', msg: 'stopped' });
      process.exit(0);
    });
    server.closeIdleConnections();
    setTimeout(() => {
      writeLog({ level: 'error', msg: 'shutdown_timeout', ms: SHUTDOWN_TIMEOUT_MS });
      server.closeAllConnections();
    }, SHUTDOWN_TIMEOUT_MS).unref();
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

if (require.main === module) main();
module.exports = { createServer };

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { openDb } = require('./src/db');
const { createApi, HttpError } = require('./src/api');

const PUBLIC = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml' };
const PAGES = { '/': 'index.html', '/portal': 'portal.html', '/legal': 'legal.html' };

const SECURITY = {
  'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'X-Robots-Tag': 'noindex, nofollow',
};

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 16384) { reject(new HttpError(413, 'too_large')); req.pause(); } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        const v = JSON.parse(Buffer.concat(chunks).toString() || '{}');
        if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error();
        resolve(v);
      } catch { reject(new HttpError(400, 'invalid_json')); }
    });
    req.on('error', reject);
  });
}

function createServer(db = openDb()) {
  const api = createApi(db);
  return http.createServer(async (req, res) => {
    for (const [k, v] of Object.entries(SECURITY)) res.setHeader(k, v);
    const send = (status, body, type) => { res.writeHead(status, { 'Content-Type': type }); res.end(body); };
    try {
      const { pathname } = new URL(req.url, 'http://localhost');
      if (pathname.startsWith('/api/')) {
        res.setHeader('Cache-Control', 'no-store');
        let body = {};
        if (req.method !== 'GET') {
          // CSRF defence: JSON-only requests with a custom header, plus SameSite=Strict cookies.
          if (req.headers['x-requested-with'] !== 'trade4cash' || !String(req.headers['content-type']).startsWith('application/json'))
            throw new HttpError(403, 'forbidden');
          body = await readJson(req);
        }
        const result = await api({ req, path: pathname, body, ip: req.socket.remoteAddress, setCookie: (c) => res.setHeader('Set-Cookie', c) });
        return send(200, JSON.stringify(result), 'application/json');
      }
      const file = path.join(PUBLIC, PAGES[pathname] || pathname);
      if (req.method !== 'GET' || !file.startsWith(PUBLIC + path.sep) || !TYPES[path.extname(file)]) return send(404, 'Not found', 'text/plain');
      fs.readFile(file, (err, data) => (err ? send(404, 'Not found', 'text/plain') : send(200, data, TYPES[path.extname(file)])));
    } catch (e) {
      if (!(e instanceof HttpError)) console.error(e);
      send(e.status || 500, JSON.stringify({ error: e.status ? e.message : 'server_error' }), 'application/json');
    }
  });
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  createServer().listen(port, () => console.log(`Trade4Ca$h running at http://localhost:${port}`));
}
module.exports = { createServer };

// Runs the real server as a child process and sends it signals.
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

function startServer(t, env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't4c-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const child = spawn(process.execPath, [path.join(__dirname, '../server.js')], {
    env: { ...process.env, PORT: '0', DB_FILE: path.join(dir, 'test.db'), NODE_NO_WARNINGS: '1', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => child.kill('SIGKILL'));
  const lines = [];
  let buffer = '';
  const onData = (chunk) => {
    buffer += chunk;
    let i;
    while ((i = buffer.indexOf('\n')) >= 0) { lines.push(JSON.parse(buffer.slice(0, i))); buffer = buffer.slice(i + 1); }
  };
  child.stdout.on('data', onData);
  child.stderr.on('data', onData);
  const exited = new Promise((r) => child.on('exit', (code) => r(code)));
  const waitFor = (msg) => new Promise((resolve, reject) => {
    const timer = setInterval(() => {
      const hit = lines.find((l) => l.msg === msg);
      if (hit) { clearInterval(timer); resolve(hit); }
    }, 10);
    exited.then(() => setTimeout(() => { clearInterval(timer); reject(new Error(`exited before ${msg}`)); }, 50));
  });
  return { child, lines, exited, waitFor };
}

test('an invalid TRUST_PROXY refuses to start', async (t) => {
  const { exited, lines } = startServer(t, { TRUST_PROXY: 'yes' });
  assert.equal(await exited, 1);
  assert.equal(lines[0].msg, 'invalid_config');
});

test('an invalid PORT refuses to start', async (t) => {
  const { exited, lines } = startServer(t, { PORT: 'abc' });
  assert.equal(await exited, 1);
  assert.equal(lines[0].msg, 'invalid_config');
  assert.match(lines[0].error, /PORT/);
});

test('SIGTERM lets an in-flight request finish with Connection: close, then closes the DB and exits 0', async (t) => {
  const { child, exited, waitFor, lines } = startServer(t);
  const { port } = await waitFor('listening');

  // A kept-alive idle socket must not hold the shutdown open. It gets its own agent, so the
  // in-flight request below cannot reuse it and it really is idle when the signal arrives.
  const idleAgent = new http.Agent({ keepAlive: true });
  const idleSocket = await new Promise((resolve) => http.get({ port, path: '/api/health', agent: idleAgent }, (res) => {
    const socket = res.socket; // the agent detaches it from res once the response ends
    res.resume(); res.on('end', () => resolve(socket));
  }));
  const idleClosed = new Promise((r) => idleSocket.on('close', r));
  const agent = new http.Agent({ keepAlive: true });

  // Start a request whose body is still being sent when the signal arrives.
  const body = JSON.stringify({});
  const responded = new Promise((resolve, reject) => {
    const req = http.request({ port, method: 'POST', path: '/api/logout', agent,
      headers: { 'content-type': 'application/json', 'x-requested-with': 'trade4cash', 'content-length': body.length } },
    (res) => { let s = ''; res.on('data', (c) => { s += c; }); res.on('end', () => resolve({ status: res.statusCode, connection: res.headers.connection, body: s })); });
    req.on('error', reject);
    req.write(body.slice(0, 1));
    setTimeout(async () => {
      child.kill('SIGTERM');
      await waitFor('shutting_down');
      setTimeout(() => req.end(body.slice(1)), 200);
    }, 100);
  });

  const res = await responded;
  assert.equal(res.status, 200);
  assert.equal(res.connection, 'close');
  assert.deepEqual(JSON.parse(res.body), { ok: true });
  assert.equal(await exited, 0);
  await idleClosed; // the server closed the idle socket (the test would time out otherwise)
  assert.ok(lines.some((l) => l.msg === 'stopped'));
  agent.destroy();
  idleAgent.destroy();
});

test('a second signal exits at once', async (t) => {
  const { child, exited, waitFor } = startServer(t);
  const { port } = await waitFor('listening');
  // Hold a request open so the first signal cannot finish the shutdown.
  const req = http.request({ port, method: 'POST', path: '/api/logout',
    headers: { 'content-type': 'application/json', 'x-requested-with': 'trade4cash', 'content-length': 2 } });
  req.on('error', () => {});
  req.write('{');
  await new Promise((r) => setTimeout(r, 100));
  child.kill('SIGTERM');
  await waitFor('shutting_down');
  child.kill('SIGINT');
  assert.equal(await exited, 1);
  await waitFor('forced_exit');
});

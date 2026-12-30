# Test coverage

Run `npm run coverage`. It runs every `test/**/*.test.js` with Node's built-in coverage (`--experimental-test-coverage`),
excludes `test/`, and fails (exit 1) below **90% lines, 90% functions or 85% branches**.

Measured on 30 December 2026, Node 25.6.1: 193 tests in 35 suites, all passing. Line numbers below are from that run.

## Totals

| | Lines | Branches | Functions |
|---|---:|---:|---:|
| **All files** | **99.80%** | **97.83%** | **98.80%** |
| Threshold | 90% | 85% | 90% |

## Per file

| File | Lines | Branches | Functions | Uncovered lines |
|---|---:|---:|---:|---|
| server.js | 99.03 | 93.98 | 95.24 | 198–199 |
| src/auth.js | 100 | 100 | 100 | |
| src/db.js | 100 | 80.00 | 100 | |
| src/errors.js | 100 | 100 | 100 | |
| src/http/errors.js | 100 | 100 | 100 | |
| src/http/rateLimit.js | 100 | 100 | 100 | |
| src/http/router.js | 100 | 100 | 100 | |
| src/http/routes.js | 100 | 100 | 100 | |
| src/proxy.js | 100 | 100 | 100 | |
| src/services/accounts.js | 100 | 100 | 100 | |
| src/services/admin.js | 100 | 100 | 100 | |
| src/services/kyc.js | 100 | 100 | 100 | |
| src/services/leads.js | 100 | 100 | 100 | |
| src/services/tickets.js | 100 | 100 | 100 | |
| src/services/transactions.js | 100 | 100 | 100 | |
| src/services/users.js | 100 | 100 | 100 | |
| src/validate.js | 100 | 100 | 100 | |

## Why each uncovered line or branch is not covered

Only `server.js` and `src/db.js` have gaps.

| Where | What is not run | Why |
|---|---|---|
| server.js:198–199 (the only uncovered lines, and the one uncovered function) | The shutdown time limit: after 10 seconds, log `shutdown_timeout` and cut the remaining connections. | Reaching it needs a request held open for 10 seconds during a shutdown. `SHUTDOWN_TIMEOUT_MS` is a constant, so a test would take 10 seconds. The behaviour around it (drain, `Connection: close`, second signal) is tested in `test/shutdown.test.js`. |
| server.js:93, the `'error'` arm of `res.statusCode >= 500 ? 'error' : 'info'` | A `request` log line for a 5xx response. | Unreachable today. The only 5xx the handler sends is `server_error`, and that path logs an `unhandled_error` line and skips the `request` line (one line per failure). The arm is kept so that a future 5xx still logs at error level. |
| server.js:138, `if (res.headersSent) return res.destroy()` | An error thrown after the response headers were sent. | Defensive. Every response is written in one `writeHead` + `end` at the very end of the handler, so nothing can throw afterwards. |
| server.js:149, `String(err?.message ?? err)` | A thrown value that is not an `Error` (or has no message). | Defensive. Nothing in the code base throws a non-Error. |
| server.js:151, the plain-text `500 Server error` for non-API paths | An unexpected exception while serving a page or file. | Unreachable in practice. Static serving only does `path.join` and `fs.readFile`, whose errors become 404s in the callback. Unexpected API errors (the JSON 500) are tested. |
| server.js:164, `return 3000` | Starting with `PORT` unset. | The child-process tests always pass `PORT=0` (or an invalid value) so they never take port 3000, which a developer's running server may be using. |
| src/db.js:10, the default `data/trade4cash.db` path | Opening the database with `DB_FILE` unset. | On purpose: tests never touch the real `data/` folder. Opening via `DB_FILE` and the folder creation for a file path are tested in `test/unit/support.test.js`. |

## What the numbers do and do not include

- **`server.js` startup is counted through child processes.** `main()` (config checks, listen, signal handling) runs
  only inside the server processes that `test/shutdown.test.js` starts. Node passes its coverage settings to them,
  so their lines are counted. Without those tests, `server.js` falls to 78.26% lines and the total to 95.38% lines,
  still above the threshold.
- **Not measured: browser code and the seed script.** Coverage only reports files that a test loads.
  `public/js/*.js` runs in the browser, and `src/seed.js` is a one-off command-line script, so neither appears in the
  table. Their behaviour is not covered by these numbers. `test/http/server.test.js` does check that `portal.js` has
  English and Spanish text for every API error code.
- **Excluded:** `test/` (the tests and `test/helpers.js`). `src/types.js` holds only JSDoc types, is never loaded at
  run time, and so does not appear either.

## Where the tests are

    test/helpers.js                 startServer(t): a fresh server, in-memory DB and rate limiter per test; clients, users, ledger rows
    test/http/auth.test.js          registration rules, login and lockout, sessions and logout, CSRF
    test/http/portal.test.js        KYC flow, accounts and the account limit, deposits and withdrawals, admin approval, tickets
    test/http/server.test.js        every row of the error table, 404 and 405, body limit, health, logs, malformed URLs, aborts, timeouts
    test/http/proxy.test.js         rate limits per visitor behind a proxy
    test/http/pages.test.js         static pages and files, security headers, path traversal
    test/shutdown.test.js           real server process: bad config, graceful shutdown, second signal
    test/unit/validate.test.js      text, email, password, oneOf
    test/unit/services/ledger.test.js  transactions (balance, request, list) and accounts
    test/unit/services/people.test.js  users, kyc, tickets, leads, admin
    test/unit/support.test.js       errors, status mapping, rate limiter, TRUST_PROXY, auth, db

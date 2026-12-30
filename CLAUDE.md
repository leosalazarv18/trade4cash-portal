# CLAUDE.md

## Project
Trade4Ca$h is a **demo** forex/CFD broker website plus a client portal and admin back office.
It is a portfolio project: not a licensed broker, no real money, no real trades. Every balance is simulated.
Runtime has zero npm dependencies: Node.js >= 22.13 built-ins only (`node:http`, `node:sqlite`, `node:crypto`, `node:test`).
Dev dependencies only: oxlint, typescript, @types/node pinned to 22 (so types match the oldest supported Node).
Code stays JavaScript: `// @ts-check` + JSDoc in server.js and src/; shared types in src/types.js. Annotate new
functions; cast SQLite rows to a row type; use `return fail(...)` where TypeScript must know the branch ends.
Never switch a lint rule off for a file or the project; if one line is a false positive, disable it for that line
and add the reason to the README.

## Layout
    server.js            HTTP server: security headers, CSRF check, JSON body reader (16 KiB cap), static files,
                         error -> JSON, JSON request logs, timeouts, graceful shutdown (SIGTERM/SIGINT)
    src/http/routes.js   createApi(db): every /api route; takes the body server.js parsed, applies rate limits, sets session cookies, calls a service
    src/http/router.js   route table, access checks (public / client / admin), 405 + Allow, 404
    src/http/errors.js   HttpError and STATUS: the one place an error code becomes an HTTP status
    src/http/rateLimit.js  in-memory fixed-window limiter (429)
    src/services/*.js    business rules + SQL; take (db, plain values), throw AppError codes, know nothing about HTTP:
                         transactions (ledger, balance), accounts, kyc, tickets, admin (overview + every decision),
                         users (register, credentials, password change), leads (contact form)
    src/validate.js      text, email, password, oneOf, scalar: return the cleaned value or throw an AppError code
                         (wrap numeric body fields in scalar() before Number()/String(): Number([1]) is 1)
    src/types.js         JSDoc typedefs only (Db, User, rows, RouteContext); nothing runs
    src/errors.js        AppError, fail(code), MESSAGES (every code with its English message), errorBody
    src/proxy.js         TRUST_PROXY parsing; client IP from X-Forwarded-For only when TRUST_PROXY > 0
    src/auth.js          scrypt password hashing, sessions (sha256 of token stored), session cookie
    src/db.js            SQLite schema and ping(); DB_FILE env or data/trade4cash.db (':memory:' in tests)
    src/seed.js          creates/resets demo admin + client with random passwords (printed once)
    public/              index.html (site, EN/ES), portal.html (portal, EN only), legal.html, css/, favicon.svg
    public/js/i18n.js    all public-site copy as [English, Spanish]
    public/js/site.js    language toggle, mobile menu, contact form
    public/js/portal.js  portal SPA (hash routes); maps API error codes to messages in ERRORS
    test/helpers.js      startServer(t): fresh server + in-memory DB + rate limiter per test; signed-in users without scrypt
    test/http/*.test.js  HTTP tests, one rule each: auth, portal flows, server (error table, 404/405, limits, logs), proxy, pages
    test/unit/*.test.js  validate.js, services (in-memory DB), errors, rate limiter, proxy, auth, db
    test/shutdown.test.js  real child process: bad config, in-flight request on SIGTERM, second signal
    test/docs.test.js    README endpoint and error tables, and coverage totals, must match the code
    docs/coverage.md     per-file coverage and the reason for every uncovered line
    Dockerfile           stage 1: npm ci + npm run check + npm prune --omit=dev; stage 2: node:22-slim, runtime files only,
                         USER node, writable /app/data, HEALTHCHECK via node fetch, CMD seed && exec node server.js
    .dockerignore        keeps .env*, data/, *.db, node_modules, .git out of the build context
    .github/workflows/ci.yml  push to main + PRs: job 1 npm ci + npm run check (Node 22); job 2 docker build, run,
                         wait for /api/health, check /, /portal, JSON 404 not_found, graceful stop
    render.yaml          Render free web service, Docker runtime; seed runs on every start (DB is not persistent).
                         Render keeps env vars from older versions of the file: set every variable the image reads.

Layers: server.js -> src/http/ -> src/services/ -> SQLite. Services never see req/res, cookies or statuses;
HTTP code never runs SQL. Keep validation order inside a service as it is: it decides which error a client sees first.

The CSRF check runs before routing, so non-GET requests without the headers get 403 even where 405 would apply.
Every /api response is JSON, except `400 bad_request` for an unparsable URL (plain text; the path is unknown). Errors are `{ "error": { "code", "message" } }`. A new code needs a message in
`src/errors.js`, a status in `src/http/errors.js`, and an `[English, Spanish]` entry in `ERRORS` in `public/js/portal.js` (a test checks this). Unexpected errors are
`500 server_error` with no details, logged as one JSON line. Tests use `startServer(t)` from test/helpers.js;
never share a server, database or rate-limit window between tests.

## Rules that must not change
1. **Balances are derived from the ledger, in integer cents.** Never store a balance column or use floats for money.
   Balance = approved deposits - approved withdrawals; `held` = pending withdrawals. Amounts are parsed from strings
   (`^\d{1,7}(\.\d{1,2})?$`, 1.00 to 1,000,000.00) and stored as INTEGER `cents`.
2. **Admin approval is the only way money moves.** Clients only create `pending` transactions; only the admin
   transaction route changes status to `approved`/`rejected`, and only from `pending`. (`src/seed.js` inserting one
   approved demo deposit, and tests editing rows directly, are the only exceptions.)
3. **Cookies are `HttpOnly; SameSite=Strict`** (plus `Secure` when `NODE_ENV=production`), and **every non-GET API
   request must send `X-Requested-With: trade4cash` and `Content-Type: application/json`**, or it gets 403.
4. **No real financial or identity data is ever requested**: no card, bank, ID documents, date of birth or phone.
   KYC is a confirmation checkbox plus admin review. Keep the demo bar on every page (the tests check for it).

Also keep: the CSP stays `'self'` (no CDNs, external fonts or inline scripts); portal DOM is built with text nodes,
never `innerHTML`; parameterised SQL only; the 404 for paths outside `public/`.

## Checks to run
    npm run check            # lint + typecheck + coverage (which runs every test); must pass before any commit
    npm test                 # every test/**/*.test.js
    npm run lint             # oxlint --deny-warnings on src/, server.js, test/, public/js/
    npm run typecheck        # tsc --noEmit (strict, checkJs) on server.js and src/
    npm run coverage         # fails below 90% lines, 90% functions, 85% branches; update docs/coverage.md if it changes
    npm start                # then open http://localhost:3000, /portal, /legal
    npm run seed             # resets demo admin/client passwords in data/trade4cash.db
    docker build -t trade4cash . && docker run --rm -p 3000:3000 trade4cash   # the build runs npm run check

When changing an API route or error code, update `src/errors.js`, `src/http/errors.js`, `public/js/portal.js` (ERRORS),
the README's endpoint or error table, and the tests together.
Shutdown behaviour is tested in `test/shutdown.test.js`. On a host, start node with `exec` (see render.yaml) so the
shell does not swallow SIGTERM. `npm start` hides node:sqlite's ExperimentalWarning so logs stay one JSON object per line. For curl checks, stream request bodies with `-T -`;
`--data-binary @-` reads all of stdin before connecting.
When changing site copy, edit both languages in `public/js/i18n.js`.

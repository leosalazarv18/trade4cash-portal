# Prompts

The prompts used to build this version of Trade4Ca$h with Claude Code, in order, word for word.
The rules the assistant followed are in [CLAUDE.md](CLAUDE.md). After each review there is a short note on the result.

## 1. CLAUDE.md and plan

> Read the whole repository: server.js, src/, public/js/, test/, render.yaml and README.md. Write CLAUDE.md with: the project (a demo broker website and client portal, simulated money only), the layout, the rules that must not change (balances are always derived from the ledger in integer cents; admin approval is the only way money moves; cookies are HttpOnly and SameSite=Strict and every non-GET request needs the X-Requested-With: trade4cash header; no real financial or identity data is ever requested), and the checks to run. Then propose a plan for these steps: error format, splitting src/api.js into layers, tests and coverage, lint and type checking, Docker, CI, README. For each step list the files and the tests. Point out anything ambiguous. Don't write code yet.

## 2. Error format and server hardening

> Make every /api response JSON in the shape { error: { code, message } }. Today errors are { error: "code" } with no message, and public/js/portal.js line 44 reads out.error, so update the portal (and its ERRORS map in English and Spanish) in the same change. Traps: (1) a known path with the wrong method currently falls through to 404; return 405 method_not_allowed with an Allow header instead; (2) the rate limiter uses req.socket.remoteAddress, so behind Render's proxy every visitor shares one limit: add a TRUST_PROXY env var (a whole number of proxies, refuse to start otherwise) and read X-Forwarded-For only when it is set; (3) unexpected errors must return 500 server_error with no details and log one JSON line. Add GET /api/health. In server.js add JSON request logs, request and header timeouts, and graceful shutdown on SIGTERM and SIGINT that closes the database. Requests in flight must finish with Connection: close, or a kept-alive socket holds server.close() open; a second signal exits at once. Check every case with curl against the running server, and test a shutdown with a request in flight.

## 3. Split src/api.js into layers

> src/api.js mixes routing, validation, SQL and business rules in 181 lines. Split it without changing any behaviour: src/http/ (the router, access checks, error mapping), src/validate.js (text, email, password, oneOf), src/services/ (accounts, kyc, transactions, tickets, admin), each taking db and plain arguments and knowing nothing about HTTP, and src/db.js for the schema. Run npm test before you start and after every file you move; the existing tests must pass unchanged. No new features.

## 4. Independent review

> Use a subagent that has not seen this work to review every change since the first commit of today against CLAUDE.md and the prompts in PROMPTS.md. It must run the tests, start the server and probe it with curl, and must not edit files. Report each finding with severity, file and line, evidence, and whether it was confirmed by running something. Then fix the confirmed findings and tell me what changed.

**Review notes.** 10 findings. All 10 were reproduced before fixing, and 9 were fixed:
- The Render start command now uses `exec`, so node receives SIGTERM.
- The request timeout is checked every second.
- Aborted requests are logged.
- An unparsable URL gets `400 bad_request`.
- Each unexpected error writes exactly one log line.
- node:sqlite's warning is hidden, so logs stay JSON.
- An invalid `PORT` is refused at start.
- A test was fixed.
- The documented syntax check now covers every folder.

The tenth finding, two small edits to the old tests that only silence logs, was kept: the original tests pass against the new code.

## 5. Tests and coverage

> Split the two large tests in test/ into small named tests, one rule each: registration rules, login and lockout, sessions and logout, CSRF (missing header or wrong content type is 403), KYC flow, opening accounts and the account limit, deposits and withdrawals (insufficient funds, money held while a withdrawal is pending), admin approval (only admins, already_processed), tickets, every row of the error table, 404 and 405, the body limit, health, rate limits per visitor behind a proxy, and the static pages with their security headers. Add unit tests for src/validate.js and the services, using an in-memory database. Put shared setup in test/helpers.js. Make each HTTP test independent: no test may depend on another test's data or on a shared rate-limit window. Add "coverage": node --test with --experimental-test-coverage, excluding test/, failing below 90% lines and functions and 85% branches. Write docs/coverage.md with the per-file table and the reason for every uncovered line. Tell me the totals.

## 6. Lint and type checking

> Add oxlint with "lint": "oxlint --deny-warnings" for src/, server.js, test/ and public/js/. Fix real findings; turn a rule off only if it does not apply, and write the reason in the README. Keep the code in JavaScript, but add // @ts-check and JSDoc types to src/ and server.js, add typescript as a dev dependency, and add "typecheck": "tsc --noEmit" with checkJs, strict and a tsconfig.json that includes only those files. Fix every type error without changing behaviour. Add "check": lint, typecheck and coverage. Run npm run check.

## 7. Second independent review

> Use a subagent that has not seen this work to review every change since the first commit of today against CLAUDE.md and the prompts in PROMPTS.md. It must run the tests, start the server and probe it with curl, and must not edit files. Report each finding with severity, file and line, evidence, and whether it was confirmed by running something. Then fix the confirmed findings and tell me what changed.

**Review notes.** No high- or medium-severity findings. The same 57 requests, run against the old and new code, gave
the same results. There were 7 low-severity findings and nits:
- **Fixed in code:**
  - Numeric body fields now reject arrays and objects (`scalar()`).
  - The Render seed no longer prints npm's banner.
- **Fixed in the docs:**
  - The CSRF check runs before routing, so HEAD and OPTIONS get 403, not 405.
  - `bad_request` is plain text only.
  - Some layout wording was corrected.
- **Left open:**
  - Spanish error messages appear in the English-only portal.
  - `TRUST_PROXY=1` on Render can only be checked after a real deploy.

## 8. Docker

> Write one multi-stage Dockerfile at the repo root. Stage 1: node:22-slim, npm ci, npm run check, then npm prune --omit=dev. Stage 2: node:22-slim with only server.js, src/, public/, package.json and the pruned node_modules, NODE_ENV=production, a /app/data folder owned by the node user for the database, USER node, EXPOSE 3000, and a HEALTHCHECK on /api/health using node's fetch (the image has no curl). The start command must keep the current behaviour: run the seed, which prints new demo passwords to the log, then start the server, with node as the process that receives SIGTERM. Add a .dockerignore that also excludes .env files and data/. Switch render.yaml to the Docker runtime with TRUST_PROXY=1. Render keeps environment variables from earlier versions of render.yaml, so set every variable the image needs explicitly. Build and run the image, and check /api/health, /, /portal, one API error and a shutdown.

## 9. CI

> Add .github/workflows/ci.yml on pushes to main and on pull requests, using actions/checkout@v5 and actions/setup-node@v5 with Node 22: one job with npm ci and npm run check, and a Docker job that builds the image, starts it, waits for /api/health and checks /, /portal and that an unknown /api path returns JSON with "code":"not_found". Add the CI badge to the README.

## 10. README and this file

> Rewrite README.md with: an overview with the live demo link and the demo-only warning; prerequisites with the versions you tested; how to run locally, with every environment variable and its default, how to seed, and how to run the Docker image; tests and coverage with the totals linking docs/coverage.md; the API as one endpoint table with access level (public, client, admin), 3 success and 3 error curl examples using -H 'Content-Type: application/json' and -H 'X-Requested-With: trade4cash' with real responses from the running server; the full error-code table, which must match every error in the code; "Design decisions and assumptions"; "Future improvements"; and "AI usage" linking PROMPTS.md and CLAUDE.md. Keep the existing design notes. Do not mention other projects. Run every command in the README to check it works. Then tidy PROMPTS.md so it has only the step prompts and short review notes.

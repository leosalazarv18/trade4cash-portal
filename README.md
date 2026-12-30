# Trade4Ca$h: broker website and client portal (demo)

[![CI](https://github.com/leosalazarv18/trade4cash-portal/actions/workflows/ci.yml/badge.svg)](https://github.com/leosalazarv18/trade4cash-portal/actions/workflows/ci.yml)

> **Demo only.** Trade4Ca$h is a portfolio project, not a licensed broker. It handles no real money, executes no
> trades and never asks for card, bank or identity details. Every balance is simulated.

## Overview

A forex and CFD broker website for Latin America (English and Spanish), with a client portal and an admin
back office:

- **Clients** register, log in, open trading accounts, request verification, request simulated deposits and
  withdrawals, send support tickets and change their password.
- **Admins** approve or reject verification and funding requests, reply to tickets, and see clients and website
  enquiries.

Balances are never stored: each one is worked out from the ledger of approved transactions, in integer cents.
An admin's approval is the only thing that moves money.

**Live demo:** <https://trade4cash-4oqx.onrender.com> (Render free plan: the first visit after a quiet spell can
take about a minute while the service wakes up, and the demo data resets on every restart).

| Page | What it is |
|---|---|
| `/` | Public website, English and Spanish |
| `/portal` | Client portal and admin back office (English only) |
| `/legal` | Demo and risk notices (English only; Spanish visitors see a note saying so) |

## Prerequisites

| Tool | Versions tested | Needed for |
|---|---|---|
| Node.js | **22.13.0** (the oldest supported version; full test suite), **22.24.0** (inside the Docker image; `npm run check`), **25.6.1** (development) | everything; `node:sqlite` needs 22.13 or newer |
| npm | 11.9.0 | installing the dev tools, running scripts |
| Docker | 29.10.2 (Docker Desktop, linux/arm64) | only for the image |
| curl | the one that ships with macOS | only for the API examples below |

Development was on macOS 27.3.1. The app has **no runtime dependencies**: `npm install` only fetches the
development tools (oxlint 1.100.0, TypeScript 7.1.2 and Node 22's type definitions).

## Run locally

```sh
npm install        # dev tools only (lint, type check)
npm run seed       # creates the demo admin and client, prints their passwords
npm start          # http://localhost:3000
```

Stop the server with Ctrl+C. It finishes the requests it is handling, closes the database and exits.

### Environment variables

| Variable | Default | What it does |
|---|---|---|
| `PORT` | `3000` | Port to listen on. Must be a whole number from 0 to 65535, or the server refuses to start. |
| `DB_FILE` | `data/trade4cash.db` (in the repository folder) | SQLite database file; its folder is created if needed. `:memory:` gives a throwaway database. |
| `NODE_ENV` | unset | `production` adds `Secure` to the session cookie, so the site then needs HTTPS (browsers make an exception for `localhost`). |
| `TRUST_PROXY` | `0` | Number of reverse proxies in front of the server. Only when it is above 0 is `X-Forwarded-For` used to tell visitors apart for rate limits. Must be a whole number, or the server refuses to start. |

For example: `PORT=8080 DB_FILE=/tmp/t4c.db npm start`.

### Seeding

`npm run seed` creates (or resets) two users with new random passwords and prints them once:

- `admin@trade4cash.test`: the admin.
- `client@trade4cash.test`: a verified client with one account holding a simulated 10,000.00.

Run it again to get new passwords. Anyone else can register at `/portal#register`.

### Docker

```sh
docker build -t trade4cash .                                       # runs npm ci and npm run check inside; a failing check fails the build
docker run --rm -p 3000:3000 trade4cash                            # http://localhost:3000; Ctrl+C stops it gracefully
docker run --rm -p 3000:3000 -v t4c-data:/app/data trade4cash      # keeps the database in the t4c-data volume between runs
```

- **What starts:** the container runs the seed first, so the demo passwords are printed at the top of its output
  (or in `docker logs`). Then it `exec`s the server, which makes node PID 1, so `docker stop` triggers the
  graceful shutdown.
- **Defaults in the image:** `NODE_ENV=production`, `PORT=3000`, `DB_FILE=/app/data/trade4cash.db` and
  `TRUST_PROXY` unset. Override any of them with `-e`.
- **What's in it:** the image (`node:22-slim`) holds only `server.js`, `src/`, `public/` and `package.json`. It runs
  as the `node` user. The code is read-only; only `/app/data` is writable.
- **Health and build context:** a `HEALTHCHECK` calls `/api/health` with node's `fetch` (the image has no curl).
  `.dockerignore` keeps `.env` files, `data/`, databases, `node_modules` and `.git` out of the build.

## Tests and coverage

```sh
npm test           # all tests
npm run coverage   # tests with coverage; fails below 90% lines, 90% functions or 85% branches
npm run lint       # oxlint on src/, server.js, test/ and public/js/; any warning fails
npm run typecheck  # tsc --noEmit (strict, checkJs) on server.js and src/
npm run check      # lint, typecheck and coverage: run before every commit
```

**193 tests** in 35 suites, all passing. Coverage: **99.80% lines, 97.83% branches, 98.80% functions.**
See [docs/coverage.md](docs/coverage.md) for each file's numbers and the reason for every uncovered line.

What the tests cover:
- **`test/http/`:** registration, login and lockout, sessions, CSRF, KYC, accounts, deposits and withdrawals, admin
  approval, tickets, every row of the error table, 404 and 405, the body limit, health, logs, timeouts, rate limits
  behind a proxy, and the static pages with their security headers.
- **`test/unit/`:** the validators and every service, on an in-memory database.
- **`test/shutdown.test.js`:** starts the real server and sends it signals.
- **`test/docs.test.js`:** checks that the endpoint and error tables in this README match the code.

Every HTTP test gets its own server, database and rate limiter from `test/helpers.js`, so no test depends on another.

**Lint rule switched off:** oxlint runs with its default rules, and one rule is off for one line only:
`no-unused-vars` on `const T` in `public/js/i18n.js`. `T` holds the site's text, and `public/js/site.js` reads it.
The two are plain browser scripts loaded one after the other on the same page, so they share one global scope, but
oxlint checks each file alone and cannot see that use.

**Types:** a few places in `src/` write `return fail(...)` where `fail(...)` would do. `fail` always throws; the
`return` tells TypeScript that the code after it only runs when the check passed.

**CI** (`.github/workflows/ci.yml`) runs on every push to `main` and every pull request, in two jobs:
1. `npm ci` and `npm run check` on Node 22.
2. Build the Docker image, start it, wait for `/api/health`, then check `/`, `/portal` and the JSON 404 for an
   unknown `/api` path. Finally, stop it and expect a clean exit.

## API

All endpoints are under `/api` and answer JSON.

**Access levels:**
- **public:** anyone.
- **client:** any signed-in user (the session cookie `sid`).
- **admin:** signed-in users with the admin role.

**Requests:**
- Every request other than GET must send `Content-Type: application/json` and `X-Requested-With: trade4cash`;
  without them it gets `403 forbidden`.
- Bodies are JSON objects of at most 16 KiB.
- Successful changes answer `{"ok":true}`.

| Method | Path | Access | Body | Notes |
|---|---|---|---|---|
| GET | `/api/health` | public | | `{"ok":true}` when the database answers |
| POST | `/api/register` | public | `name`, `email`, `country`, `password`, `acceptDemo: true` | Signs the new client in. 10 per visitor per hour |
| POST | `/api/login` | public | `email`, `password` | Sets the session cookie (8 hours). 10 per visitor per 15 minutes |
| POST | `/api/logout` | public | `{}` | Ends the session and clears the cookie |
| POST | `/api/contact` | public | `name`, `email`, `message` | Website enquiry. 5 per visitor per hour |
| GET | `/api/me` | client | | The user, accounts (with `balance` and `held` in cents), transactions and tickets |
| POST | `/api/kyc` | client | `confirm: true` | Requests verification (no documents are collected) |
| POST | `/api/accounts` | client | `type` (`standard`/`raw`), `platform` (`web`/`desktop`), `leverage` (10/30/50/100) | Up to 5 accounts |
| POST | `/api/transactions` | client | `accountId`, `kind` (`deposit`/`withdrawal`), `amount` (`"500.00"`) | Needs verification. Created as pending |
| POST | `/api/tickets` | client | `subject`, `message` | 10 per user per hour |
| POST | `/api/password` | client | `current`, `next` | Signs out every other session. 5 per user per hour |
| GET | `/api/admin/overview` | admin | | Clients, pending transactions, tickets, the last 100 enquiries |
| POST | `/api/admin/kyc/:userId` | admin | `status` (`verified`/`rejected`) | Only for a pending request |
| POST | `/api/admin/transactions/:id` | admin | `status` (`approved`/`rejected`) | Only for a pending transaction; the only way money moves |
| POST | `/api/admin/tickets/:id` | admin | `reply` | |

### Examples

These were run against `npm start` on a fresh database. `-c`/`-b cookies.txt` keeps the session cookie between
requests, and `-w` prints the HTTP status after the body.

**1. Register (success).**

```sh
curl -s -w '\nHTTP %{http_code}\n' -c cookies.txt http://localhost:3000/api/register \
  -H 'Content-Type: application/json' -H 'X-Requested-With: trade4cash' \
  -d '{"name":"Ana Demo","email":"ana@example.com","country":"Chile","password":"long-password-1","acceptDemo":true}'
```
```
{"ok":true}
HTTP 200
```

**2. Open an account (success).**

```sh
curl -s -w '\nHTTP %{http_code}\n' -b cookies.txt http://localhost:3000/api/accounts \
  -H 'Content-Type: application/json' -H 'X-Requested-With: trade4cash' \
  -d '{"type":"standard","platform":"web","leverage":30}'
```
```
{"ok":true}
HTTP 200
```

**3. Read your data (success).**

```sh
curl -s -w '\nHTTP %{http_code}\n' -b cookies.txt http://localhost:3000/api/me \
  -H 'Content-Type: application/json' -H 'X-Requested-With: trade4cash'
```
```
{"user":{"id":1,"name":"Ana Demo","email":"ana@example.com","country":"Chile","role":"client","kyc":"not_started"},"accounts":[{"id":1,"user_id":1,"type":"standard","platform":"web","leverage":30,"created_at":"2026-12-30 10:37:41","balance":0,"held":0}],"transactions":[],"tickets":[]}
HTTP 200
```

**4. Not signed in (error).**

```sh
curl -s -w '\nHTTP %{http_code}\n' http://localhost:3000/api/me \
  -H 'Content-Type: application/json' -H 'X-Requested-With: trade4cash'
```
```
{"error":{"code":"unauthorized","message":"Please log in."}}
HTTP 401
```

**5. Password too short (error).**

```sh
curl -s -w '\nHTTP %{http_code}\n' http://localhost:3000/api/register \
  -H 'Content-Type: application/json' -H 'X-Requested-With: trade4cash' \
  -d '{"name":"Bo Demo","email":"bo@example.com","country":"Peru","password":"short","acceptDemo":true}'
```
```
{"error":{"code":"weak_password","message":"Use a password with at least 10 characters."}}
HTTP 400
```

**6. Deposit before verification (error).**

```sh
curl -s -w '\nHTTP %{http_code}\n' -b cookies.txt http://localhost:3000/api/transactions \
  -H 'Content-Type: application/json' -H 'X-Requested-With: trade4cash' \
  -d '{"accountId":1,"kind":"deposit","amount":"500.00"}'
```
```
{"error":{"code":"kyc_required","message":"Verification must be approved first."}}
HTTP 403
```

### Error codes

Every error is `{"error":{"code":"...","message":"..."}}` with the status below. The portal shows its own English
or Spanish text for each code. `test/docs.test.js` fails if this table and the code disagree.

| Code | Status | Message | When |
|---|---|---|---|
| `bad_request` | 400 | The request could not be understood. | The request URL cannot be parsed. Sent as plain text, since the server cannot tell whether it was an API request |
| `invalid_json` | 400 | The request body must be a JSON object. | The body is not JSON, or is JSON but not an object |
| `invalid_input` | 400 | Check the fields and try again. | A field is missing, the wrong type, too short or long, or not one of the allowed values |
| `invalid_email` | 400 | Enter a valid email address. | An email without the `name@domain.tld` form |
| `weak_password` | 400 | Use a password with at least 10 characters. | A new password shorter than 10 or longer than 128 characters |
| `must_accept` | 400 | Please tick the confirmation box. | `acceptDemo` (register) or `confirm` (kyc) is not `true` |
| `invalid_amount` | 400 | Enter an amount from 1.00 to 1,000,000.00, with up to 2 decimals. | An amount outside that range or format |
| `bad_credentials` | 401 | Email or password is incorrect. | Login failed (unknown emails get the same answer) |
| `unauthorized` | 401 | Please log in. | A client or admin endpoint without a valid session |
| `forbidden` | 403 | You are not allowed to do that. | A non-GET request without the two headers above, or a client calling an admin endpoint |
| `kyc_required` | 403 | Verification must be approved first. | A funding request before verification is approved |
| `wrong_password` | 403 | Your current password is incorrect. | Changing the password with the wrong `current` |
| `not_found` | 404 | Not found. | An unknown `/api` path, someone else's account, or a missing ticket |
| `method_not_allowed` | 405 | This method is not allowed here. | A known path with the wrong method; the `Allow` header lists the right one |
| `email_taken` | 409 | That email is already registered. | Registering an email that exists (any letter case) |
| `kyc_locked` | 409 | Verification was already requested or approved. | Requesting verification while pending or verified |
| `account_limit` | 409 | You can hold up to 5 accounts. | Opening a sixth account |
| `insufficient_funds` | 409 | The amount is higher than the available balance. | A withdrawal above balance minus pending withdrawals, or approving one the balance no longer covers |
| `already_processed` | 409 | This item was already processed. | Deciding a verification or transaction that is not pending (or does not exist) |
| `too_large` | 413 | The request body is too large. | A body over 16 KiB; the connection is closed |
| `too_many_requests` | 429 | Too many attempts. Please wait and try again. | Over a rate limit in the endpoint table |
| `server_error` | 500 | Something went wrong. Please try again. | Anything unexpected; details go to the log only |

### Behaviour worth knowing

- **Logs:** one JSON object per line on stdout (errors on stderr). There is one `request` line per request.
  Successful health checks are skipped, and requests the client abandons are marked `"aborted": true`. An unexpected
  error writes a single `unhandled_error` line. Query strings are never logged.
- **Timeouts:** request headers must arrive within 10 seconds and the whole request within 30, otherwise `408`.
- **Shutdown:** on SIGTERM or SIGINT the server stops accepting connections, lets requests in flight finish with
  `Connection: close`, closes the database and exits. A second signal exits at once. After 10 seconds, any remaining
  connections are cut.
- **CSRF check comes first:** for non-GET requests, the header check runs before routing. So a wrong method gets 405
  only when the headers are present; HEAD or OPTIONS on an `/api` path gets 403.
- **Security headers on every response:** a `'self'`-only Content-Security-Policy, `X-Frame-Options: DENY`, `nosniff`,
  `Referrer-Policy: same-origin` and `noindex`. API responses are never cached.

## Design

Design tokens (colours, fonts, radii) are CSS variables at the top of `public/css/base.css`.
- Colours: navy ink (`--ink`), warm paper (`--paper`, `--paper2`) and one marigold accent (`--accent`); the demo notice uses `--notice`.
- Type: a book serif for headings, the system sans for text, and a monospace for prices, account numbers and amounts (`.num`).
  All are system fonts, so nothing is downloaded and the Content-Security-Policy stays `'self'`.
- Layout: hairline rules and plain columns rather than boxed cards; square-ish corners (4–6px).
The logo mark is an inline SVG (three rising bars), repeated in `public/favicon.svg`.
Keep the demo bar on every page; `npm test` checks that it is there.

## Structure

    server.js            HTTP server: security headers, CSRF check, body reader, static files, logs, timeouts, shutdown
    src/http/            routes, router and access checks, rate limiter, error codes -> HTTP statuses
    src/services/        business rules and SQL: accounts, transactions (the ledger), kyc, tickets, admin, users, leads
    src/validate.js      input validators
    src/errors.js        error codes and their English messages
    src/proxy.js         TRUST_PROXY and the client IP for rate limits
    src/auth.js          password hashing (scrypt) and sessions
    src/db.js            SQLite schema
    src/seed.js          demo admin and client
    src/types.js         shared JSDoc types (nothing runs)
    public/              website and portal: plain HTML, CSS and JavaScript
    test/                HTTP, unit, shutdown and docs tests; shared setup in test/helpers.js
    docs/coverage.md     coverage per file and why each uncovered line is uncovered
    Dockerfile, .dockerignore, render.yaml, .github/workflows/ci.yml

## Design decisions and assumptions

- **Derive the balance, never store it.** A balance is approved deposits minus approved withdrawals. `held` is
  pending withdrawals, so two withdrawal requests cannot spend the same money. Amounts are parsed from strings and
  stored as integer cents, never floats.
- **Only an admin's decision moves money.** Clients can only create pending transactions. An admin decides each one
  once, and approving a withdrawal checks the balance again.
- **No real data.** Verification is a confirmation box plus an admin review. The site never asks for documents,
  card or bank details, and the users table has no column for them.
- **CSRF by design, without tokens.** Session cookies are `HttpOnly` and `SameSite=Strict`, and every non-GET request
  must be JSON with a custom header that a cross-site form cannot send.
- **No runtime dependencies.** Node's built-in `http`, `sqlite`, `crypto` and `test` cover everything, so there is
  nothing to patch or audit at run time. The price is Node 22.13 or newer, and `node:sqlite` is still marked
  experimental (its warning is hidden at start).
- **JavaScript with checked types.** `// @ts-check` and JSDoc give strict type checking without a build step.
- **Layers.** `server.js` handles HTTP, `src/http/` routes and maps error codes to statuses, and `src/services/`
  holds the rules and SQL with no knowledge of HTTP.
- **Rate limits live in memory, per visitor.** They reset on restart and assume one server process. Behind a proxy,
  `TRUST_PROXY` says how many entries of `X-Forwarded-For` to trust. Setting it too low is the safe mistake.
- **Hosting assumptions.** On Render, requests pass through Cloudflare and then Render's own proxies. Render does not
  document how, so `TRUST_PROXY` was tested on the live service, with and without a forged `X-Forwarded-For`:
  - 1 and 2 logged Render-internal `10.x` addresses, the same for every visitor.
  - 3 logged a Cloudflare address (`172.71.x`) in the first test and the visitor's real IP in every later one.
    A forged header was blocked every time (7 of 7).
  - 4 logged the real visitor, but a forged `X-Forwarded-For: 1.2.3.4` came through as `1.2.3.4`.

  So `TRUST_PROXY=3`. The path in front of the app is undocumented and changed during testing: on a longer path, limits
  are counted per Cloudflare server instead of per visitor (still safe). If it ever got shorter, 3 could let a forged
  address through, as 4 did. `X-Forwarded-For` alone cannot identify visitors reliably on Render (see Future
  improvements).
- **No persistent disk.** Render's free plan has none, so the demo database resets on every restart, and the seed
  runs at every start.
- **Portal language.** The portal is English only. Error messages follow the visitor's site language, so a
  Spanish-speaking visitor may see Spanish errors on English screens.

## Deploy

`render.yaml` deploys the Docker image as a free Render web service:
- The build runs `npm run check`, so a failing check fails the deploy.
- Render checks `/api/health`.
- Every variable the image reads is set explicitly (`NODE_ENV`, `PORT`, `DB_FILE`, `TRUST_PROXY`), because Render
  keeps variables from earlier versions of the file.
- The demo passwords appear only in the service's logs. Do not publish the admin password.

Static hosting alone cannot run the app, because it needs a long-running Node server. For a database that survives
restarts, use a host with a persistent disk and point `DB_FILE` at it.

## Future improvements

- **Admin powers:** stop admins from using client endpoints. Today an admin could open an account, request a
  deposit and approve it.
- **Persistence:** a persistent disk (or a hosted database), so the demo keeps its data across restarts.
- **Translation:** translate the portal, or keep its error messages English until it is translated.
- **Rate limits per visitor on Render:** read Cloudflare's `CF-Connecting-IP` header, behind a setting, and check on the
  live service that a forged value cannot get through. Move the limits to a shared store if the app ever runs as more
  than one process.
- **Account basics:** email verification, password reset and two-factor authentication.
- **Records:** an audit log of admin decisions, and database backups.
- **Browser tests:** for `public/js/` (portal and site), which today are only checked by lint.
- **Before real clients:** a real service would also need licensing and legal review, KYC/AML and payment
  providers, a trading platform integration and an independent security review. Also check that the "Trade4Ca$h"
  name does not conflict with existing trademarks before using it publicly.

## AI usage

This project was built with Claude Code, step by step:
- **The prompts:** each step's prompt, plus short notes from the two independent reviews, is in
  [PROMPTS.md](PROMPTS.md).
- **The rules:** [CLAUDE.md](CLAUDE.md) holds the rules the assistant had to follow, for example the ledger and
  approval rules, the CSRF and cookie rules, and `npm run check` before every change.
- **How the work was checked:** every step was verified by running the tests and probing the running server with
  curl. Twice, a separate reviewer agent that had not seen the work ran the tests, probed the server and reported
  findings. Each finding was reproduced before it was fixed.

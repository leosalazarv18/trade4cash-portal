# Trade4Ca$h: broker website and client portal (demo)

A demonstration project. It is not a licensed broker, handles no real money and executes no trades.

## Run locally
Requires Node.js 22.13 or newer. There are no packages to install.

    npm run seed    # creates admin@trade4cash.test and client@trade4cash.test, prints their passwords
    npm start       # http://localhost:3000
    npm test

## Pages
- `/` public website (English and Spanish)
- `/portal` client portal and admin back office (English only)
- `/legal` demo and risk notices (English only; Spanish visitors see a note saying so)

## Features
- Client: register, log in, open accounts, request verification, request simulated funding, support tickets, change password
- Admin: approve or reject verification and funding, reply to tickets, view clients and website enquiries

## Structure
    server.js        HTTP server, security headers, static files
    src/api.js       API routes and business rules
    src/auth.js      password hashing and sessions
    src/db.js        SQLite schema (data/trade4cash.db)
    public/          website and portal (plain HTML, CSS, JavaScript)
    public/js/i18n.js  website text in English and Spanish
    public/css/base.css  design tokens (colours, radii) and shared components
    test/            API tests and page/static-file/security-header tests

## Design
Design tokens (colours, fonts, radii) are CSS variables at the top of `public/css/base.css`.
- Colours: navy ink (`--ink`), warm paper (`--paper`, `--paper2`) and one marigold accent (`--accent`); the demo notice uses `--notice`.
- Type: a book serif for headings, the system sans for text, and a monospace for prices, account numbers and amounts (`.num`).
  All are system fonts, so nothing is downloaded and the Content-Security-Policy stays `'self'`.
- Layout: hairline rules and plain columns rather than boxed cards; square-ish corners (4–6px).
The logo mark is an inline SVG (three rising bars), repeated in `public/favicon.svg`.
Keep the demo bar on every page; `npm test` checks that it is there.

## Link it from your portfolio
It needs a Node server, so static hosting alone (such as GitHub Pages) cannot run it.
Deploy it to a Node host with a persistent disk, then link to that URL.
Set `NODE_ENV=production` (secure cookies; requires HTTPS), `DB_FILE` (path on the persistent disk) and `PORT` if the host requires it.
Run `npm run seed` on the host to create the admin. Do not publish the admin password.
Rate limits use the connection IP and live in memory. Behind a proxy, all visitors may share one limit.

## Not ready for real clients
A real service would also need licensing and legal review, KYC/AML and payment providers,
a trading platform integration, email verification, password reset, two-factor authentication,
audit logs, backups and an independent security review.
Also check that the "Trade4Ca$h" name does not conflict with existing trademarks before using it publicly.

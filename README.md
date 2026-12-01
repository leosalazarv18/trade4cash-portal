# B2Latam: broker website and client portal (demo)

A demonstration project. It is not a licensed broker, handles no real money and executes no trades.

## Run locally
Requires Node.js 22.13 or newer. There are no packages to install.

    npm run seed    # creates admin@b2latam.test and client@b2latam.test, prints their passwords
    npm start       # http://localhost:3000
    npm test

## Pages
- `/` public website (English and Spanish)
- `/portal` client portal and admin back office (English only)
- `/legal` demo and risk notices (English only)

## Features
- Client: register, log in, open accounts, request verification, request simulated funding, support tickets, change password
- Admin: approve or reject verification and funding, reply to tickets, view clients and website enquiries

## Structure
    server.js        HTTP server, security headers, static files
    src/api.js       API routes and business rules
    src/auth.js      password hashing and sessions
    src/db.js        SQLite schema (data/b2latam.db)
    public/          website and portal (plain HTML, CSS, JavaScript)
    public/js/i18n.js  website text in English and Spanish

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
Also check that the "B2Latam" name does not conflict with existing trademarks (it resembles the B2Broker / B2Prime names).

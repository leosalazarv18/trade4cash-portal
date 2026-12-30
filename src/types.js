// @ts-check
// Shared JSDoc types. Nothing here runs: other files refer to these with import('./types').X.

/** @typedef {import('node:sqlite').DatabaseSync} Db */
/** @typedef {'not_started' | 'pending' | 'verified' | 'rejected'} Kyc */
/** @typedef {{ id: number, name: string, email: string, country: string, role: 'client' | 'admin', kyc: Kyc }} User */
/** @typedef {{ balance: number, held: number }} Balance */
/** @typedef {{ id: number, account_id: number, kind: 'deposit' | 'withdrawal', cents: number, status: 'pending' | 'approved' | 'rejected', created_at: string }} Transaction */
/** @typedef {{ id: number, user_id: number, type: 'standard' | 'raw', platform: 'web' | 'desktop', leverage: number, created_at: string }} Account */
/** @typedef {{ id: number, user_id: number, subject: string, message: string, reply: string | null, created_at: string }} Ticket */
/** @typedef {{ id: number, name: string, email: string, message: string, created_at: string }} Lead */

/** A request body: a JSON object whose fields are not trusted until a service validates them. */
/** @typedef {Record<string, unknown>} Body */
/** Anything with request headers: an http.IncomingMessage, or a plain object in tests. */
/** @typedef {{ headers: { cookie?: string } }} HasCookies */

/**
 * What every API handler receives.
 * @typedef {object} RouteContext
 * @property {import('node:http').IncomingMessage} req
 * @property {string} path
 * @property {Body} body
 * @property {string} ip
 * @property {(cookie: string) => void} setCookie
 * @property {string[]} params  Capture groups of the route's pattern.
 */

/** @typedef {'public' | 'client' | 'admin'} Access */

module.exports = {};

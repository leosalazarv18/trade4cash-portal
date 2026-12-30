// @ts-check
// Route table with access checks. access: 'public' (anyone), 'client' (any signed-in user), 'admin'.
// A known path with the wrong method is 405 with Allow; an unknown path is 404.
const auth = require('../auth');
const { httpFail } = require('./errors');

/** @typedef {import('../types').User} User */
/** @typedef {import('../types').Access} Access */
/** @typedef {import('../types').RouteContext} RouteContext */
/** @typedef {Omit<RouteContext, 'params'>} RequestContext */
/** @typedef {(ctx: RouteContext & { user: User | null }) => unknown} AnyHandler */
/** @typedef {{ method: string, pattern: RegExp, access: Access, handler: AnyHandler }} Route */

/** @param {import('../types').Db} db */
function createRouter(db) {
  /** @type {Route[]} */
  const routes = [];
  /**
   * Public handlers may get no user; client and admin handlers always get one (the router checks first).
   * @template {Access} A
   * @param {string} method
   * @param {RegExp} pattern
   * @param {A} access
   * @param {(ctx: RouteContext & { user: A extends 'public' ? User | null : User }) => unknown} handler
   */
  const route = (method, pattern, access, handler) => routes.push({ method, pattern, access, handler: /** @type {AnyHandler} */ (handler) });

  /**
   * @param {RequestContext} ctx
   * @returns {Promise<unknown>}
   */
  async function handle(ctx) {
    const allowed = new Set();
    for (const r of routes) {
      const m = r.pattern.exec(ctx.path);
      if (!m) continue;
      if (r.method !== ctx.req.method) { allowed.add(r.method); continue; }
      const user = auth.currentUser(db, ctx.req);
      if (r.access !== 'public' && !user) httpFail(401, 'unauthorized');
      if (r.access === 'admin' && user?.role !== 'admin') httpFail(403, 'forbidden');
      return r.handler({ ...ctx, user, params: m.slice(1) });
    }
    if (allowed.size) httpFail(405, 'method_not_allowed', { Allow: [...allowed].join(', ') });
    httpFail(404, 'not_found');
  }

  return { route, handle };
}

module.exports = { createRouter };

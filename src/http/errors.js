// @ts-check
const { AppError } = require('../errors');

// The one place where error codes become HTTP statuses.
/** @type {Record<string, number>} */
const STATUS = {
  bad_request: 400, invalid_json: 400, invalid_input: 400, invalid_email: 400, weak_password: 400, must_accept: 400, invalid_amount: 400,
  bad_credentials: 401, unauthorized: 401,
  forbidden: 403, kyc_required: 403, wrong_password: 403,
  not_found: 404,
  method_not_allowed: 405,
  email_taken: 409, kyc_locked: 409, account_limit: 409, insufficient_funds: 409, already_processed: 409,
  too_large: 413,
  too_many_requests: 429,
  server_error: 500,
};

class HttpError extends AppError {
  /**
   * @param {number} status
   * @param {string} code
   * @param {Record<string, string>} [headers]
   */
  constructor(status, code, headers = {}) {
    super(code);
    this.status = status;
    this.headers = headers;
  }
}

/**
 * @param {number} status
 * @param {string} code
 * @param {Record<string, string>} [headers]
 * @returns {never}
 */
function httpFail(status, code, headers) { throw new HttpError(status, code, headers); }

// HttpError as is; AppError with a known code gets its status; anything else is unexpected (null).
/**
 * @param {unknown} e
 * @returns {HttpError | null}
 */
function toHttpError(e) {
  if (e instanceof HttpError) return e;
  if (e instanceof AppError && STATUS[e.code]) return new HttpError(STATUS[e.code], e.code);
  return null;
}

module.exports = { STATUS, HttpError, httpFail, toHttpError };

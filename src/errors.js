// @ts-check
// Every API error code with the English text sent in { error: { code, message } }.
// public/js/portal.js translates codes itself. HTTP statuses live in src/http/errors.js.
/** @type {Record<string, string>} */
const MESSAGES = {
  bad_request: 'The request could not be understood.', // sent as plain text only: an unparsable URL has no known path
  invalid_json: 'The request body must be a JSON object.',
  too_large: 'The request body is too large.',
  forbidden: 'You are not allowed to do that.',
  unauthorized: 'Please log in.',
  not_found: 'Not found.',
  method_not_allowed: 'This method is not allowed here.',
  invalid_input: 'Check the fields and try again.',
  invalid_email: 'Enter a valid email address.',
  weak_password: 'Use a password with at least 10 characters.',
  must_accept: 'Please tick the confirmation box.',
  email_taken: 'That email is already registered.',
  bad_credentials: 'Email or password is incorrect.',
  too_many_requests: 'Too many attempts. Please wait and try again.',
  kyc_locked: 'Verification was already requested or approved.',
  kyc_required: 'Verification must be approved first.',
  account_limit: 'You can hold up to 5 accounts.',
  invalid_amount: 'Enter an amount from 1.00 to 1,000,000.00, with up to 2 decimals.',
  insufficient_funds: 'The amount is higher than the available balance.',
  wrong_password: 'Your current password is incorrect.',
  already_processed: 'This item was already processed.',
  server_error: 'Something went wrong. Please try again.',
};

// Thrown by validation and services: a code only, no HTTP knowledge.
class AppError extends Error {
  /** @param {string} code */
  constructor(code) {
    super(MESSAGES[code] || code);
    this.code = code;
  }
}

/**
 * @param {string} code
 * @returns {never}
 */
function fail(code) { throw new AppError(code); }
/** @param {string} code */
const errorBody = (code) => ({ error: { code, message: MESSAGES[code] || code } });

module.exports = { MESSAGES, AppError, fail, errorBody };

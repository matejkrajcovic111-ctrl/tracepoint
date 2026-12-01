// Request helpers shared by app.js and the routers in server/routes/.

export class HttpError extends Error {
  /** `code` is a machine-readable reason the browser can act on (e.g. 'project-in-bin'). */
  constructor(status, message, code = undefined) { super(message); this.status = status; this.code = code; }
}

export const fail = (status, message, code) => { throw new HttpError(status, message, code); };

export function text(v, { field, max = 200, required = true } = {}) {
  if (v === undefined || v === null) v = '';
  if (typeof v !== 'string') fail(400, `${field} must be text.`);
  v = v.trim();
  if (required && !v) fail(400, `${field} is required.`);
  if (v.length > max) fail(400, `${field} is too long (max ${max}).`);
  return v;
}

export const needUser = (req) => req.user || fail(401, 'Sign in first.');
export const needMaster = (req) => (needUser(req).role === 'master' ? req.user : fail(403, 'Only the master account can do this.'));
export const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);

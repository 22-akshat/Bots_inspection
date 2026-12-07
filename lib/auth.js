import crypto from 'node:crypto';

function sha256(s) {
  return crypto.createHash('sha256').update(String(s)).digest();
}

/**
 * Require a valid ADMIN_TOKEN from process.env on mutating endpoints.
 * Checks Authorization: Bearer <token> or x-admin-token: <token>.
 */
export function requireAuth(req) {
  const expected = String(process.env.ADMIN_TOKEN || '').trim();
  if (!expected) {
    const err = new Error('Server ADMIN_TOKEN environment variable is not configured.');
    err.status = 503;
    throw err;
  }

  const authHeader = req.headers.get('authorization') || '';
  const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
  const headerTok = (req.headers.get('x-admin-token') || '').trim();
  const provided = bearer || headerTok;

  if (!provided || !crypto.timingSafeEqual(sha256(provided), sha256(expected))) {
    const err = new Error('Unauthorized: valid admin token required.');
    err.status = 401;
    throw err;
  }
}

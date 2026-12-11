import crypto from 'node:crypto';

const MAX_ATTEMPTS = 5;
const LOCK_MS = 60_000;

function getFailureStore() {
  if (!globalThis.__adminPinFailures) {
    globalThis.__adminPinFailures = new Map();
  }
  return globalThis.__adminPinFailures;
}

export function getConfiguredAdminPin() {
  return String(process.env.ADMIN_PIN || '').trim();
}

export function isAdminPinEnabled() {
  return Boolean(getConfiguredAdminPin());
}

function getClientKey(req) {
  const xff = req?.headers?.get?.('x-forwarded-for') || '';
  const xri = req?.headers?.get?.('x-real-ip') || '';
  const raw = xff.split(',')[0].trim() || xri.trim();
  return raw || 'local';
}

function constantTimeMatch(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

/**
 * Verify `x-admin-pin` against `process.env.ADMIN_PIN` with 5-attempt / 1-minute lockout.
 * When `ADMIN_PIN` is unset, falls back to unprotected behaviour (`protected: false`).
 */
export function verifyAdminPin(req, bodyPin = null) {
  const expected = getConfiguredAdminPin();
  if (!expected) {
    return { ok: true, protected: false };
  }

  const store = getFailureStore();
  const key = getClientKey(req);
  const now = Date.now();
  const entry = store.get(key) || { count: 0, lockedUntil: 0 };

  if (entry.lockedUntil > now) {
    const retryAfterSec = Math.max(1, Math.ceil((entry.lockedUntil - now) / 1000));
    const err = new Error(`Too many wrong PIN attempts. Try again in ${retryAfterSec}s.`);
    err.status = 429;
    err.code = 'PIN_LOCKED';
    err.retryAfterSec = retryAfterSec;
    throw err;
  }

  const headerPin = req?.headers?.get?.('x-admin-pin') || '';
  const provided = String(headerPin || bodyPin || '').trim();
  if (!provided) {
    const err = new Error('Admin PIN is required.');
    err.status = 401;
    err.code = 'PIN_REQUIRED';
    throw err;
  }

  if (!constantTimeMatch(provided, expected)) {
    const nextCount = entry.count + 1;
    if (nextCount >= MAX_ATTEMPTS) {
      store.set(key, { count: 0, lockedUntil: now + LOCK_MS });
      const err = new Error('Wrong PIN. Locked for 1 minute after 5 failed attempts.');
      err.status = 429;
      err.code = 'PIN_LOCKED';
      err.retryAfterSec = Math.ceil(LOCK_MS / 1000);
      throw err;
    }
    const attemptsRemaining = MAX_ATTEMPTS - nextCount;
    store.set(key, { count: nextCount, lockedUntil: 0 });
    const err = new Error(`Wrong PIN. ${attemptsRemaining} attempt${attemptsRemaining === 1 ? '' : 's'} left before 1-minute lock.`);
    err.status = 403;
    err.code = 'PIN_INVALID';
    err.attemptsRemaining = attemptsRemaining;
    throw err;
  }

  store.delete(key);
  return { ok: true, protected: true };
}

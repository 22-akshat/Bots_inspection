import { NextResponse } from 'next/server';

// Wraps a route handler so errors become a JSON message instead of an HTML error page.
export function handle(fn, defaultStatus = 400) {
  return async (req, ctx) => {
    try {
      return NextResponse.json(await fn(req, ctx));
    } catch (e) {
      const status = e && Number.isInteger(e.status) ? e.status : defaultStatus;
      if (status >= 500) console.error(e);
      const body = { error: e && e.message ? e.message : 'Something went wrong.' };
      if (e && e.code) body.code = e.code;
      if (e && e.retryAfterSec !== undefined) body.retryAfterSec = e.retryAfterSec;
      if (e && e.attemptsRemaining !== undefined) body.attemptsRemaining = e.attemptsRemaining;
      return NextResponse.json(body, { status });
    }
  };
}

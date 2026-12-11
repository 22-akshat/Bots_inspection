import { NextResponse } from 'next/server';

// Wraps a route handler so errors become a JSON message instead of an HTML error page.
export function handle(fn, defaultStatus = 400) {
  return async (req, ctx) => {
    try {
      return NextResponse.json(await fn(req, ctx));
    } catch (e) {
      const status = e && Number.isInteger(e.status) ? e.status : defaultStatus;
      if (status >= 500) console.error(e);
      return NextResponse.json({ error: e && e.message ? e.message : 'Something went wrong.' }, { status });
    }
  };
}

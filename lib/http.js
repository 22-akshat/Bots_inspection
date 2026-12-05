import { NextResponse } from 'next/server';

// Wraps a route handler so errors become a JSON message instead of an HTML error page.
export function handle(fn, status = 400) {
  return async (req, ctx) => {
    try {
      return NextResponse.json(await fn(req, ctx));
    } catch (e) {
      console.error(e);
      return NextResponse.json({ error: e && e.message ? e.message : 'Something went wrong.' }, { status });
    }
  };
}

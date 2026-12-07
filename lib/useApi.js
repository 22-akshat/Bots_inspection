'use client';
import { useCallback, useEffect, useState } from 'react';

export const ADMIN_TOKEN_LS_KEY = 'bfc_admin_token';

export function getStoredAdminToken() {
  if (typeof window === 'undefined') return '';
  try { return localStorage.getItem(ADMIN_TOKEN_LS_KEY) || ''; } catch { return ''; }
}

export function setStoredAdminToken(tok) {
  if (typeof window === 'undefined') return;
  try {
    if (tok) localStorage.setItem(ADMIN_TOKEN_LS_KEY, tok.trim());
    else localStorage.removeItem(ADMIN_TOKEN_LS_KEY);
  } catch {}
}

// Tiny fetch hook. Pass null as url to skip the request.
export function useApi(url) {
  const [state, setState] = useState({ data: null, error: null, loading: !!url });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!url) { setState({ data: null, error: null, loading: false }); return undefined; }
    let live = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    fetch(url, { cache: 'no-store' })
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || 'Request failed (' + r.status + ')');
        return j;
      })
      .then((data) => live && setState({ data, error: null, loading: false }))
      .catch((error) => live && setState({ data: null, error: error.message, loading: false }));
    return () => { live = false; };
  }, [url, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { ...state, reload };
}

export async function sendJson(url, method, body, tokenOverride = '') {
  const tok = tokenOverride || getStoredAdminToken();
  const headers = { 'content-type': 'application/json' };
  if (tok) headers['x-admin-token'] = tok;
  const r = await fetch(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const err = new Error(j.error || 'Request failed (' + r.status + ')');
    err.status = r.status;
    throw err;
  }
  return j;
}

export function fmtDate(iso) {
  try { return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }); } catch { return String(iso); }
}

'use client';
import { useEffect, useRef, useState } from 'react';

export default function AdminPinModal({
  open,
  title = 'Enter Admin PIN',
  description = 'This action requires ADMIN_PIN.',
  confirmLabel = 'Confirm',
  confirmDanger = false,
  onCancel,
  onSubmit,
}) {
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [lockSec, setLockSec] = useState(0);
  const inputRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    setPin('');
    setErr('');
    setBusy(false);
    const t = setTimeout(() => inputRef.current && inputRef.current.focus(), 20);
    return () => clearTimeout(t);
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape' && !busy) onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onCancel]);

  useEffect(() => {
    if (lockSec <= 0) return undefined;
    const timer = setInterval(() => {
      setLockSec((s) => (s > 1 ? s - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [lockSec]);

  if (!open) return null;

  async function handleSubmit(e) {
    e.preventDefault();
    if (busy || lockSec > 0) return;
    const trimmed = pin.trim();
    if (!trimmed) {
      setErr('Please enter your Admin PIN.');
      return;
    }
    setBusy(true);
    setErr('');
    try {
      await onSubmit(trimmed);
    } catch (error) {
      if (error && error.code === 'PIN_LOCKED') {
        const sec = Number(error.retryAfterSec) || 60;
        setLockSec(sec);
        setErr(`Too many wrong PIN attempts. Try again in ${sec}s.`);
      } else {
        setErr(error?.message || 'Verification failed.');
      }
      setPin('');
      setTimeout(() => inputRef.current && inputRef.current.focus(), 20);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="v2-backdrop" style={{ zIndex: 60 }} onClick={() => { if (!busy) onCancel(); }} />
      <div className="pin-modal v2-card" role="dialog" aria-modal="true" aria-labelledby="admin-pin-title">
        <div className="v2-card-head">
          <strong id="admin-pin-title">{title}</strong>
          <button type="button" className="small" disabled={busy} onClick={onCancel} aria-label="Close">✕</button>
        </div>
        <form onSubmit={handleSubmit} className="pin-modal-body">
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>{description}</p>
          <input
            ref={inputRef}
            type="password"
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            placeholder="Enter ADMIN_PIN"
            autoComplete="current-password"
            disabled={busy || lockSec > 0}
            aria-label="Admin PIN"
          />
          {err ? (
            <div className="msg err" style={{ display: 'block', margin: 0 }} role="alert">
              {lockSec > 0 ? `Locked for ${lockSec}s due to 5 wrong PIN attempts.` : err}
            </div>
          ) : null}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
            <button type="button" disabled={busy} onClick={onCancel}>Cancel</button>
            <button
              type="submit"
              className={confirmDanger ? 'danger' : 'primary'}
              disabled={busy || lockSec > 0 || !pin.trim()}
            >
              {busy ? 'Verifying…' : lockSec > 0 ? `Locked (${lockSec}s)` : confirmLabel}
            </button>
          </div>
        </form>
      </div>
    </>
  );
}

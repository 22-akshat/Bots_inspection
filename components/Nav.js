'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import BrandLogo from './BrandLogo';
import { useBaselines } from './BaselineContext';

const LINKS = [
  ['/', 'Dashboard'],
  ['/import', 'Import'],
  ['/history', 'History & compare'],
  ['/analysis', 'Analysis'],
  ['/settings', 'Settings'],
];

const THEME_KEY = 'bfc_theme_v2';

export default function Nav() {
  const path = usePathname() || '/';
  const [theme, setTheme] = useState('light');
  const [tokenOpen, setTokenOpen] = useState(false);
  const [tokenDraft, setTokenDraft] = useState('');
  const { store, selectedId, setSelectedId, adminToken, setAdminToken } = useBaselines();

  useEffect(() => {
    const saved = localStorage.getItem(THEME_KEY) || 'light';
    setTheme(saved);
    document.documentElement.setAttribute('data-theme', saved);
  }, []);

  function toggleTheme() {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    localStorage.setItem(THEME_KEY, next);
    document.documentElement.setAttribute('data-theme', next);
  }

  return (
    <header className="v2-topbar">
      <Link href="/" className="v2-brand">
        <BrandLogo />
        <div>
          <div className="v2-brand-title">Bot Fleet Check</div>
          <div className="v2-brand-sub">Baseline Compliance &amp; Telemetry</div>
        </div>
      </Link>

      <nav className="v2-nav" aria-label="Main">
        {LINKS.map(([href, label]) => (
          <Link key={href} href={href} className={path === href || (href !== '/' && path.startsWith(href)) ? 'on' : ''}>
            {label}
          </Link>
        ))}
      </nav>

      <div className="v2-topbar-right">
        <label className="v2-baseline-pick" title="Baseline used for comparisons on every page">
          <span className="muted" style={{ fontSize: 11.5, fontWeight: 600 }}>Baseline</span>
          <select
            value={selectedId}
            onChange={(e) => setSelectedId(e.target.value)}
            aria-label="Active baseline selector"
            style={{ maxWidth: 210 }}
          >
            {store.items.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}{b.id === store.activeId ? ' (Active)' : ''}
              </option>
            ))}
          </select>
        </label>

        <button
          type="button"
          className={`small${adminToken ? ' token-ok' : ''}`}
          onClick={() => { setTokenDraft(adminToken); setTokenOpen((v) => !v); }}
          title="Set ADMIN_TOKEN for Import, Delete, and Settings edits"
        >
          {adminToken ? 'Token set' : 'Unlock'}
        </button>

        <button type="button" className="small" onClick={toggleTheme} aria-label="Toggle light or dark theme">
          {theme === 'dark' ? 'Light' : 'Dark'}
        </button>
      </div>

      {tokenOpen ? (
        <div className="v2-token-bar">
          <span className="muted" style={{ fontSize: 12 }}>Admin token (required for Import, Delete, Settings/Baselines):</span>
          <input
            type="password"
            value={tokenDraft}
            onChange={(e) => setTokenDraft(e.target.value)}
            placeholder="Paste ADMIN_TOKEN..."
            style={{ minWidth: 210 }}
            aria-label="Admin token"
          />
          <button
            type="button"
            className="primary small"
            onClick={() => { setAdminToken(tokenDraft); setTokenOpen(false); }}
          >
            Save token
          </button>
          {adminToken ? (
            <button
              type="button"
              className="small"
              onClick={() => { setAdminToken(''); setTokenDraft(''); setTokenOpen(false); }}
            >
              Clear
            </button>
          ) : null}
          <button type="button" className="small" onClick={() => setTokenOpen(false)}>Close</button>
        </div>
      ) : null}
    </header>
  );
}

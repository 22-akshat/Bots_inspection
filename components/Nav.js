'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import BrandLogo from './BrandLogo';
import { useBaselines } from './BaselineContext';

const LINKS = [
  ['/', 'Dashboard'],
  ['/bots', 'Bots'],
  ['/import', 'Import'],
  ['/history', 'History & compare'],
  ['/analysis', 'Analysis'],
  ['/settings', 'Settings'],
];

const THEME_KEY = 'bfc_theme_v2';

export default function Nav() {
  const path = usePathname() || '/';
  const [theme, setTheme] = useState('light');
  const { store, selectedId, setSelectedId } = useBaselines();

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
          <div className="v2-brand-sub">Fleet Health &amp; Baseline Check</div>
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
        <label className="v2-baseline-pick" title="Baseline used for comparisons">
          <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>Baseline</span>
          <select
            value={selectedId}
            onChange={(e) => setSelectedId(e.target.value)}
            aria-label="Active baseline selector"
            style={{ maxWidth: 190 }}
          >
            {store.items.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}{b.id === store.activeId ? ' (Active)' : ''}
              </option>
            ))}
          </select>
        </label>

        <button type="button" className="small" onClick={toggleTheme} aria-label="Toggle light or dark theme">
          {theme === 'dark' ? 'Light' : 'Dark'}
        </button>
      </div>
    </header>
  );
}

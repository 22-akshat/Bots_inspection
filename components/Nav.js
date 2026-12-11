'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import BrandLogo from './BrandLogo';
import { useBaselines } from './BaselineContext';

const THEME_KEY = 'bfc_theme_v2';

function NavIcon({ name }) {
  const props = {
    className: 'sidebar-icon',
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: '1.85',
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': 'true',
  };
  switch (name) {
    case 'dashboard':
      return (
        <svg {...props}>
          <rect x="3" y="3" width="7" height="9" rx="2" />
          <rect x="14" y="3" width="7" height="5" rx="2" />
          <rect x="14" y="12" width="7" height="9" rx="2" />
          <rect x="3" y="16" width="7" height="5" rx="2" />
        </svg>
      );
    case 'import':
      return (
        <svg {...props}>
          <path d="M12 3v12" />
          <path d="m7 10 5 5 5-5" />
          <path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
        </svg>
      );
    case 'history':
      return (
        <svg {...props}>
          <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
          <path d="M3 3v5h5" />
          <path d="M12 7v5l3 2" />
        </svg>
      );
    case 'analysis':
      return (
        <svg {...props}>
          <path d="M4 20V10" />
          <path d="M10 20V4" />
          <path d="M16 20v-7" />
          <path d="M22 20H2" />
        </svg>
      );
    case 'settings':
      return (
        <svg {...props}>
          <path d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
        </svg>
      );
    case 'moon':
      return (
        <svg {...props}>
          <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
        </svg>
      );
    case 'sun':
      return (
        <svg {...props}>
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
        </svg>
      );
    case 'menu':
      return (
        <svg {...props}>
          <path d="M4 6h16M4 12h16M4 18h16" />
        </svg>
      );
    case 'close':
      return (
        <svg {...props}>
          <path d="M18 6 6 18M6 6l12 12" />
        </svg>
      );
    default:
      return null;
  }
}

const LINKS = [
  ['/', 'Dashboard', 'dashboard'],
  ['/import', 'Import', 'import'],
  ['/history', 'History & compare', 'history'],
  ['/analysis', 'Analysis', 'analysis'],
  ['/settings', 'Settings', 'settings'],
];

export default function Nav() {
  const path = usePathname() || '/';
  const [theme, setTheme] = useState('light');
  const [mobileOpen, setMobileOpen] = useState(false);
  const { store, selectedId, setSelectedId } = useBaselines();

  useEffect(() => {
    const saved = localStorage.getItem(THEME_KEY) || 'light';
    setTheme(saved);
    document.documentElement.setAttribute('data-theme', saved);
  }, []);

  useEffect(() => {
    setMobileOpen(false);
  }, [path]);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e) => {
      if (e.key === 'Escape') setMobileOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileOpen]);

  function toggleTheme() {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    localStorage.setItem(THEME_KEY, next);
    document.documentElement.setAttribute('data-theme', next);
  }

  return (
    <>
      <header className="mobile-topbar">
        <div className="mobile-topbar-left">
          <button
            type="button"
            className="mobile-menu-btn"
            onClick={() => setMobileOpen(true)}
            aria-label="Open navigation menu"
            aria-expanded={mobileOpen}
          >
            <NavIcon name="menu" />
          </button>
          <Link href="/" className="sidebar-brand">
            <BrandLogo size={26} />
            <div>
              <div className="sidebar-brand-title">Bot Fleet Check</div>
            </div>
          </Link>
        </div>

        <button
          type="button"
          className="small mobile-theme-btn"
          onClick={toggleTheme}
          aria-label="Toggle light or dark theme"
        >
          {theme === 'dark' ? 'Light' : 'Dark'}
        </button>
      </header>

      {mobileOpen ? (
        <div
          className="sidebar-backdrop"
          aria-hidden="true"
          onClick={() => setMobileOpen(false)}
        />
      ) : null}

      <aside className={`sidebar${mobileOpen ? ' open' : ''}`} aria-label="Sidebar navigation">
        <div className="sidebar-top">
          <div className="sidebar-brand-row">
            <Link href="/" className="sidebar-brand">
              <BrandLogo size={32} />
              <div>
                <div className="sidebar-brand-title">Bot Fleet Check</div>
                <div className="sidebar-brand-sub">Fleet Health &amp; Baseline</div>
              </div>
            </Link>
            <button
              type="button"
              className="sidebar-close-btn"
              onClick={() => setMobileOpen(false)}
              aria-label="Close navigation menu"
            >
              <NavIcon name="close" />
            </button>
          </div>

          <div>
            <div className="sidebar-section-label">Menu</div>
            <nav className="sidebar-nav" aria-label="Main">
              {LINKS.map(([href, label, icon]) => {
                const isActive = path === href || (href !== '/' && path.startsWith(href));
                return (
                  <Link
                    key={href}
                    href={href}
                    className={`sidebar-link${isActive ? ' on' : ''}`}
                    onClick={() => setMobileOpen(false)}
                  >
                    <NavIcon name={icon} />
                    <span>{label}</span>
                  </Link>
                );
              })}
            </nav>
          </div>
        </div>

        <div className="sidebar-footer">
          <label className="sidebar-field" title="Baseline used for comparisons">
            <span className="sidebar-field-label">Baseline</span>
            <select
              className="sidebar-select"
              value={selectedId}
              onChange={(e) => setSelectedId(e.target.value)}
              aria-label="Active baseline selector"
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
            className="sidebar-theme-btn"
            onClick={toggleTheme}
            aria-label="Toggle light or dark theme"
          >
            <span className="sidebar-theme-left">
              <NavIcon name={theme === 'dark' ? 'sun' : 'moon'} />
              <span>{theme === 'dark' ? 'Light mode' : 'Dark mode'}</span>
            </span>
            <span className={`theme-pill-track${theme === 'dark' ? ' is-dark' : ''}`} aria-hidden="true">
              <span className="theme-pill-knob" />
            </span>
          </button>
        </div>
      </aside>
    </>
  );
}

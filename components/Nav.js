'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import BrandLogo from './BrandLogo';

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
          <div className="v2-brand-sub">Fleet Health &amp; Baseline Monitor</div>
        </div>
      </Link>
      <nav className="v2-nav" aria-label="Main">
        {LINKS.map(([href, label]) => (
          <Link key={href} href={href} className={path === href || (href !== '/' && path.startsWith(href)) ? 'on' : ''}>
            {label}
          </Link>
        ))}
      </nav>
      <button type="button" className="small" onClick={toggleTheme}>
        {theme === 'dark' ? 'Light' : 'Dark'}
      </button>
    </header>
  );
}

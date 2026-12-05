'use client';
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

export default function Nav() {
  const path = usePathname() || '/';
  return (
    <nav className="nav" aria-label="Main">
      <Link href="/" className="brand">
        <BrandLogo />
        <span>Bot Fleet Check</span>
      </Link>
      {LINKS.map(([href, label]) => (
        <Link key={href} href={href} className={path === href || (href !== '/' && path.startsWith(href)) ? 'on' : ''}>
          {label}
        </Link>
      ))}
    </nav>
  );
}

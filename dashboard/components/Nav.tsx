'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const LIVE = [
  { href: '/', label: 'Overview' },
  { href: '/funnel', label: 'Funnel' },
  { href: '/frustration', label: 'Frustration' },
  { href: '/alerts', label: 'Alerts' },
];

// Need live GA4 queries (service account) before they can be built.
const SOON = ['Collections & products', 'Checkout', 'Traffic', 'Watch list'];

export default function Nav() {
  const path = usePathname();
  return (
    <nav className="nav" aria-label="Dashboard pages">
      {LIVE.map((item) => (
        <Link key={item.href} href={item.href} aria-current={path === item.href ? 'page' : undefined}>
          {item.label}
        </Link>
      ))}
      <div className="nav-section">Needs GA4 access</div>
      {SOON.map((label) => (
        <span key={label} className="nav-soon">
          {label} <span className="soon">soon</span>
        </span>
      ))}
    </nav>
  );
}

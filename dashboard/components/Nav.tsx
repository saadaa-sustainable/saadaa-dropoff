'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const SECTIONS = [
  {
    title: null,
    items: [
      { href: '/', label: 'Overview' },
      { href: '/funnel', label: 'Funnel' },
      { href: '/collections', label: 'Collections & products' },
      { href: '/search', label: 'Search' },
      { href: '/cart', label: 'Cart' },
      { href: '/checkout', label: 'Checkout' },
      { href: '/traffic', label: 'Traffic' },
    ],
  },
  {
    title: 'Why people drop',
    items: [
      { href: '/frustration', label: 'Frustration' },
      { href: '/alerts', label: 'Alerts' },
      { href: '/watch', label: 'Watch list' },
      { href: '/campaigns', label: 'Campaigns' },
    ],
  },
];

export default function Nav() {
  const path = usePathname();
  return (
    <nav className="nav" aria-label="Dashboard pages">
      {SECTIONS.map((s) => (
        <div key={s.title ?? 'main'} style={{ display: 'contents' }}>
          {s.title && <div className="nav-section">{s.title}</div>}
          {s.items.map((item) => (
            <Link key={item.href} href={item.href} aria-current={path === item.href ? 'page' : undefined}>
              {item.label}
            </Link>
          ))}
        </div>
      ))}
    </nav>
  );
}

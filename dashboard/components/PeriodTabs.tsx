import Link from 'next/link';
import type { Period, Run } from '@/lib/data';

const LABELS: Record<Period, string> = { window: 'This 3-hour window', '24h': 'Last 24 hours', '7d': 'Last 7 days' };

/** What the "before" figures mean for each period. */
export const periodCmp = (period: Period, cmp: string) =>
  period === 'window' ? cmp : period === '24h' ? 'previous 24 h' : 'a day earlier';

/** Period switch for pages that can total several runs, ending at the selected window. */
export default function PeriodTabs({ path, run, period }: { path: string; run: Run; period: Period }) {
  return (
    <nav className="tabs" aria-label="Period">
      {(Object.keys(LABELS) as Period[]).map((p) => (
        <Link key={p} className="tab" href={`${path}?period=${p}&run=${run.id}`} aria-current={p === period ? 'page' : undefined}>
          {LABELS[p]}
        </Link>
      ))}
    </nav>
  );
}

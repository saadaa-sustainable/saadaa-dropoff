import type { TrafficRow } from '@/lib/data';
import { int, rate } from '@/lib/format';

const THRESHOLD = 0.2;

/**
 * Warns when GA4 could not attribute a large share of purchases to any source:
 * per-source conversion is then understated for every real source.
 */
export default function NotSetBanner({ rows }: { rows: TrafficRow[] }) {
  const total = rows.reduce((a, r) => a + r.purchase, 0);
  const notSet = rows.find((r) => r.value === '(not set)');
  if (!notSet || !total || notSet.purchase / total < THRESHOLD) return null;
  const yTotal = rows.reduce((a, r) => a + (r.y?.purchase ?? 0), 0);
  const yShare = notSet.y && yTotal ? notSet.y.purchase / yTotal : null;
  return (
    <div className="banner attention">
      <span>
        <strong>{rate(notSet.purchase / total, 0)} of purchases have no traffic source</strong> ({int(notSet.purchase)} of {int(total)}
        {yShare !== null && `; yesterday ${rate(yShare, 0)}`}). GA4 recorded these sessions without where they came from, so
        conversion for every source below is understated. Check for a split between the store and checkout sessions
        (cross-domain or referral settings for GoKwik) or a recent tracking change.
      </span>
    </div>
  );
}

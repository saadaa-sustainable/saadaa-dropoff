import Link from 'next/link';
import { campaignShift, cmpLabel, getCampaigns, type Campaign, type Run } from '@/lib/data';
import { day } from '@/lib/format';

const span = (c: Campaign) => {
  // ends_at is exclusive: a sale ending at midnight ran through the day before.
  const last = new Date(new Date(c.endsAt).getTime() - 1).toISOString();
  return `${c.name}, ${day(c.startsAt)}–${day(last)}`;
};
const names = (cs: Campaign[]) => cs.map(span).join(' and ');

/**
 * Shown when this window and the one it is compared with fall in different sale
 * periods, so a sale-driven swing is not read as a site problem.
 */
export default async function CampaignBanner({ run }: { run: Run }) {
  const shift = campaignShift(run, await getCampaigns());
  if (!shift) return null;
  const cmp = cmpLabel(run) === 'yesterday' ? "yesterday's same 3 hours" : 'the usual for this slot (yesterday and last week)';
  let text: string;
  if (shift.now.length && !shift.before.length) {
    text = `This window is during ${names(shift.now)}; ${cmp} was not. Rises against ${cmpLabel(run)} come from the sale.`;
  } else if (!shift.now.length) {
    text = `${cmp[0].toUpperCase() + cmp.slice(1)} included ${names(shift.before)}; this window does not. Drops against ${cmpLabel(run)} are expected after a sale and are not a site problem on their own.`;
  } else {
    text = `This window is during ${names(shift.now)}, but ${cmp} was not in the same campaign. Compare with care.`;
  }
  return (
    <div className="banner attention">
      <span>
        <strong>Sale period changed.</strong> {text} <Link href="/campaigns">Campaign dates</Link>
      </span>
    </div>
  );
}

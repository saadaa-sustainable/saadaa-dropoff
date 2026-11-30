import Link from 'next/link';
import {
  campaignAt, cmpLabel, getCampaigns, getFunnel, getPageStats, getRun, getRuns, getStepTrend, nonOverlapping, type Run,
} from '@/lib/data';
import { change, day, int, rate, time, windowLabel } from '@/lib/format';
import { Card, DataStateBadge, Empty, FlagBadge, StatTile } from '@/components/ui';
import FunnelBars from '@/components/FunnelBars';
import TrendChart, { type TrendPoint } from '@/components/TrendChart';
import CampaignBanner from '@/components/CampaignBanner';

export default async function OverviewPage() {
  const run = await getRun();
  if (!run) {
    return <Card title="No data yet"><Empty>The bot has not stored a run yet. Run testRun in Apps Script.</Empty></Card>;
  }
  const [funnel, allRuns, pages, campaigns] = await Promise.all([
    getFunnel(run), getRuns(7), getPageStats(run, true), getCampaigns(),
  ]);
  const runs = nonOverlapping(allRuns);
  const atcTrend = await getStepTrend(runs.map((r) => r.id), 2);

  const cmp = cmpLabel(run);
  const all = funnel.filter((s) => s.device === 'all devices');
  const step = (i: number) => all.find((s) => s.stepIndex === i);
  const rateTile = (label: string, i: number) => {
    const s = step(i);
    return (
      <StatTile
        label={label}
        value={rate(s?.rate)}
        foot={<>{cmp} {rate(s?.cmpRate)} · {change(s?.change)} {s?.flag && <FlagBadge flag={s.flag} />}</>}
      />
    );
  };
  const sessionsChange = run.sessions !== null && run.cmpSessions ? (run.sessions - run.cmpSessions) / run.cmpSessions : null;
  // Conversion from the funnel itself (sessions with a purchase ÷ sessions with a visit),
  // so it has a yesterday figure and needs no order or revenue numbers.
  const visits = step(0);
  const bought = step(all.length - 1);
  const conv = visits?.sessions ? (bought?.sessions ?? 0) / visits.sessions : null;
  const convCmp = visits?.cmpSessions ? (bought?.cmpSessions ?? 0) / visits.cmpSessions : null;
  const convChange = conv !== null && convCmp ? (conv - convCmp) / convCmp : null;

  const point = (value: (r: Run) => number | null) => (r: Run): TrendPoint => ({
    label: `${day(r.windowStart)} ${time(r.windowStart)}`,
    window: windowLabel(r.windowStart, r.windowEnd),
    value: value(r),
    isTest: r.isTest,
    campaign: campaignAt(campaigns, r.windowStart, r.windowEnd),
  });
  const flagged = pages.filter((p) => p.flag).slice(0, 6);

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">Overview</h1>
          <div className="page-subtitle">
            Latest 3-hour window: {windowLabel(run.windowStart, run.windowEnd)}, compared with
            {cmp === 'yesterday' ? ' the same 3 hours yesterday' : ' the usual for this slot'}
            {run.isTest && ' · manual test run'}
          </div>
        </div>
        <DataStateBadge state={run.dataState} />
      </div>

      <CampaignBanner run={run} />

      {cmp === 'usual' && (
        <div className="banner info">
          This window was stored before the yesterday comparison existed, so it is compared with the
          average of yesterday and last week. New runs compare with yesterday.
        </div>
      )}
      {run.dataState === 'incomplete' && (
        <div className="banner attention">
          <strong>GA4 had not finished this window.</strong> Numbers are low and nothing is flagged.
        </div>
      )}

      <div className="tiles">
        <StatTile
          label="Sessions"
          value={int(run.sessions)}
          foot={run.cmpSessions !== null ? `${cmp} ${int(run.cmpSessions)} · ${change(sessionsChange)}` : `${cmp}: –`}
        />
        {rateTile('Product view rate', 1)}
        {rateTile('Add-to-cart rate', 2)}
        {rateTile('Checkout rate', 3)}
        <StatTile
          label="Conversion rate"
          value={rate(conv, 2)}
          foot={`${cmp} ${rate(convCmp, 2)} · ${change(convChange)}`}
        />
      </div>

      <div className="grid-2">
        <Card title="Funnel, all devices" sub={`Sessions reaching each step; rate from the previous step vs ${cmp}`}
          action={<Link href="/funnel">By device →</Link>}>
          {all.length ? <FunnelBars steps={all} cmpLabel={cmp} /> : <Empty>No funnel rows for this run.</Empty>}
        </Card>

        <Card title={`Product pages that changed vs ${cmp}`} sub="Add-to-cart rate moved past the threshold, biggest effect on carts first"
          action={<Link href="/funnel">All pages →</Link>} flush>
          {flagged.length ? (
            <div className="table-wrap">
              <table className="data">
                <thead><tr><th>Page</th><th className="num">Add to cart</th><th className="num">Change</th><th>Status</th></tr></thead>
                <tbody>
                  {flagged.map((p) => (
                    <tr key={p.path + p.device}>
                      <td><span className="cell-path">{p.path}</span><div className="muted">{p.device} · {int(p.views)} sessions</div></td>
                      <td className="num">{rate(p.rate)}<div className="muted">{cmp} {rate(p.cmpRate)}</div></td>
                      <td className="num">{change(p.change)}</td>
                      <td><FlagBadge flag={p.flag} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <Empty>No product page moved past the threshold in this window.</Empty>}
        </Card>
      </div>

      <div className="grid-2">
        <Card title="Sessions per 3-hour window" sub="Last 7 days, GA4">
          {runs.length > 1 ? <TrendChart points={runs.map(point((r) => r.sessions))} format="int" name="Sessions" />
            : <Empty>The trend fills in as the bot stores runs every 3 hours.</Empty>}
        </Card>
        <Card title="Add-to-cart rate per 3-hour window" sub="Last 7 days, add to cart ÷ product views, all devices">
          {runs.length > 1 ? <TrendChart points={runs.map(point((r) => atcTrend.get(r.id) ?? null))} format="rate" name="Add-to-cart rate" />
            : <Empty>The trend fills in as the bot stores runs every 3 hours.</Empty>}
        </Card>
      </div>
    </div>
  );
}

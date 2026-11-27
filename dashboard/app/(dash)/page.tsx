import Link from 'next/link';
import { getAlerts, getFunnel, getRun, getRuns, nonOverlapping, type Run } from '@/lib/data';
import { change, day, inr, int, rate, time, windowLabel } from '@/lib/format';
import { Card, DataStateBadge, Empty, FlagBadge, StatTile } from '@/components/ui';
import FunnelBars from '@/components/FunnelBars';
import TrendChart, { type TrendPoint } from '@/components/TrendChart';

export default async function OverviewPage() {
  const run = await getRun();
  if (!run) {
    return <Card title="No data yet"><Empty>The bot has not stored a run yet. Run testRun in Apps Script.</Empty></Card>;
  }
  const [funnel, allRuns, alerts] = await Promise.all([getFunnel(run.id), getRuns(7), getAlerts(2, 6)]);
  const runs = nonOverlapping(allRuns);
  const all = funnel.filter((s) => s.device === 'all devices');
  const conv = run.sessions && run.transactions !== null ? run.transactions / run.sessions : null;
  const aov = run.transactions && run.revenue !== null ? run.revenue / run.transactions : null;
  const visitsChange = run.baselinePageViewSessions
    ? (run.pageViewSessions - run.baselinePageViewSessions) / run.baselinePageViewSessions : null;

  const point = (value: (r: Run) => number | null) => (r: Run): TrendPoint => ({
    label: `${day(r.windowStart)} ${time(r.windowStart)}`,
    window: windowLabel(r.windowStart, r.windowEnd),
    value: value(r),
    isTest: r.isTest,
  });
  const sessionsTrend = runs.map(point((r) => r.sessions));
  const revenueTrend = runs.map(point((r) => r.revenue));

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">Overview</h1>
          <div className="page-subtitle">
            Latest 3-hour window: {windowLabel(run.windowStart, run.windowEnd)} · collected {day(run.loggedAt)} {time(run.loggedAt)}
            {run.isTest && ' (manual test run)'}
          </div>
        </div>
        <DataStateBadge state={run.dataState} />
      </div>

      {run.dataState === 'incomplete' && (
        <div className="banner attention">
          <strong>GA4 had not finished this window.</strong> Numbers are low and nothing was flagged.
        </div>
      )}

      <div className="tiles">
        <StatTile label="Sessions" value={int(run.sessions)}
          foot={visitsChange === null ? 'no baseline' : `${change(visitsChange)} visits vs usual`} />
        <StatTile label="Orders" value={int(run.transactions)} foot="GA4 transactions" />
        <StatTile label="Revenue" value={inr(run.revenue)} foot="GA4 purchase revenue" />
        <StatTile label="Conversion rate" value={rate(conv, 2)} foot="orders ÷ sessions" />
        <StatTile label="Average order value" value={inr(aov)} />
      </div>

      <div className="grid-2">
        <Card title="Funnel, all devices" sub="Sessions reaching each step; rate is from the previous step vs the usual for this slot"
          action={<Link href="/funnel">By device →</Link>}>
          {all.length ? <FunnelBars steps={all} /> : <Empty>No funnel rows for this run.</Empty>}
        </Card>

        <Card title="Recent alerts" sub="Steps and product pages the bot flagged in the last 2 days"
          action={<Link href="/alerts">All alerts →</Link>} flush>
          {alerts.length ? (
            <div className="table-wrap">
              <table className="data">
                <thead><tr><th>Window</th><th>What</th><th className="num">Change</th><th>Status</th></tr></thead>
                <tbody>
                  {alerts.map((a, i) => (
                    <tr key={i}>
                      <td className="secondary">{day(a.windowStart)} {time(a.windowStart)}</td>
                      <td>
                        {a.kind === 'page' ? <span className="cell-path">{a.path}</span> : <span className="strong">{a.step}</span>}
                        <div className="muted">{a.device}{a.kind === 'page' ? ' · add to cart' : ''}</div>
                      </td>
                      <td className="num">{change(a.change)}</td>
                      <td><FlagBadge flag={a.direction} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <Empty>No flags in the last 2 days.</Empty>}
        </Card>
      </div>

      <div className="grid-2">
        <Card title="Sessions per 3-hour window" sub="Last 7 days, GA4">
          {runs.length > 1 ? <TrendChart points={sessionsTrend} format="int" name="Sessions" />
            : <Empty>The trend fills in as the bot stores runs every 3 hours.</Empty>}
        </Card>
        <Card title="Revenue per 3-hour window" sub="Last 7 days, GA4 purchase revenue">
          {runs.length > 1 ? <TrendChart points={revenueTrend} format="inr" name="Revenue" />
            : <Empty>The trend fills in as the bot stores runs every 3 hours.</Empty>}
        </Card>
      </div>
    </div>
  );
}

import { cmpLabel, getRemovals, getRun, getRuns, isPeriod, runsFor, type Period, type RemovalRow } from '@/lib/data';
import { change, int, rate, ratio, relChange, windowLabel } from '@/lib/format';
import { Card, Empty, StatTile } from '@/components/ui';
import RunPicker from '@/components/RunPicker';
import CampaignBanner from '@/components/CampaignBanner';
import PeriodTabs, { periodCmp } from '@/components/PeriodTabs';

const DEVICE_ORDER = ['all devices', 'mobile', 'desktop', 'tablet'];
const MIN_REMOVALS = 10;

const removalRate = (r: RemovalRow) => ratio(r.removeSessions, r.addSessions);
const yRemovalRate = (r: RemovalRow) => ratio(r.yRemoveSessions, r.yAddSessions);

export default async function CartPage({ searchParams }: { searchParams: Promise<{ run?: string; period?: string }> }) {
  const sp = await searchParams;
  const period: Period = isPeriod(sp.period) ? sp.period : 'window';
  const [run, recent] = await Promise.all([getRun(Number(sp.run) || undefined), getRuns(7)]);
  if (!run) return <Card title="Cart"><Empty>No run found.</Empty></Card>;
  const runs = await runsFor(run, period);
  const { device, page } = await getRemovals(runs.map((r) => r.id));
  const cmp = periodCmp(period, cmpLabel(run));

  const devices = DEVICE_ORDER.map((d) => device.find((r) => r.value === d)).filter((r): r is RemovalRow => !!r);
  const pages = page.filter((r) => r.removeSessions >= MIN_REMOVALS).slice(0, 100);
  const span = period === 'window'
    ? windowLabel(run.windowStart, run.windowEnd)
    : `${runs.length} windows up to ${windowLabel(run.windowStart, run.windowEnd)}`;

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">Cart</h1>
          <div className="page-subtitle">{span}: how many shoppers who added to cart also removed something, vs {cmp}</div>
        </div>
        <RunPicker action="/cart" run={run} runs={recent} hidden={{ period }} />
      </div>

      <CampaignBanner run={run} />
      <PeriodTabs path="/cart" run={run} period={period} />

      {devices.length ? (
        <div className="tiles">
          {devices.map((d) => {
            const now = removalRate(d);
            const before = yRemovalRate(d);
            return (
              <StatTile
                key={d.value}
                label={`Removal rate, ${d.value}`}
                value={rate(now)}
                foot={`${int(d.removeSessions)} of ${int(d.addSessions)} · ${cmp} ${rate(before)} · ${change(relChange(now, before))}`}
              />
            );
          })}
        </div>
      ) : (
        <Card title="Removals"><Empty>No removal data stored for this period. The bot collects it from 30 Nov 2026 onwards.</Empty></Card>
      )}

      <Card
        title="Where removals happen"
        sub={`Pages with ${MIN_REMOVALS}+ sessions that removed something there. GA4 cannot say which product was removed, only the page the shopper was on.`}
        flush
      >
        {pages.length ? (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Page</th>
                  <th className="num">Sessions that removed</th>
                  <th className="num">Sessions that added here</th>
                </tr>
              </thead>
              <tbody>
                {pages.map((r) => (
                  <tr key={r.value}>
                    <td className="cell-path">{r.value}</td>
                    <td className="num">
                      {int(r.removeSessions)}
                      {r.yRemoveSessions !== null && <div className="muted">{cmp} {int(r.yRemoveSessions)} · {change(relChange(r.removeSessions, r.yRemoveSessions))}</div>}
                    </td>
                    <td className="num">
                      {int(r.addSessions)}
                      {r.yAddSessions !== null && <div className="muted">{cmp} {int(r.yAddSessions)}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty>No page had {MIN_REMOVALS}+ sessions with a removal in this period.</Empty>}
      </Card>
      <p className="muted" style={{ margin: 0 }}>
        Removal rate is sessions with a remove from cart ÷ sessions with an add to cart. Buy 2 Get 1 progress (carts
        reaching 2 and 3 units) will appear here once the theme snippet is live.
      </p>
    </div>
  );
}

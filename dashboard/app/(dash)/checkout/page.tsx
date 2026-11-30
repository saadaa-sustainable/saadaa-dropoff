import {
  campaignAt, cmpLabel, getCampaigns, getFunnel, getRun, getRuns, getStepSessions, getTraffic, nonOverlapping, type FunnelStep,
} from '@/lib/data';
import { change, day, int, rate, ratio, relChange, time, windowLabel } from '@/lib/format';
import { Card, Empty, FlagBadge } from '@/components/ui';
import RunPicker from '@/components/RunPicker';
import TrendChart from '@/components/TrendChart';
import NotSetBanner from '@/components/NotSetBanner';
import CampaignBanner from '@/components/CampaignBanner';

const CHECKOUT_STEPS = [3, 4, 5, 6]; // Checkout started, Shipping, Payment, Purchase
const DEVICE_ORDER = ['all devices', 'mobile', 'desktop', 'tablet'];
const rank = (d: string) => (DEVICE_ORDER.includes(d) ? DEVICE_ORDER.indexOf(d) : DEVICE_ORDER.length);
const MIN_CHECKOUTS = 20;

export default async function CheckoutPage({ searchParams }: { searchParams: Promise<{ run?: string }> }) {
  const sp = await searchParams;
  const [run, recent] = await Promise.all([getRun(Number(sp.run) || undefined), getRuns(7)]);
  if (!run) return <Card title="Checkout"><Empty>No run found.</Empty></Card>;
  const cmp = cmpLabel(run);
  const runs = nonOverlapping(recent);
  const [steps, sources, trend, campaigns] = await Promise.all([
    getFunnel(run), getTraffic(run.id, 'source_medium'), getStepSessions(runs.map((r) => r.id)), getCampaigns(),
  ]);

  const devices = [...new Set(steps.map((s) => s.device))].sort((a, b) => rank(a) - rank(b));
  const step = (d: string, i: number): FunnelStep | undefined => steps.find((s) => s.device === d && s.stepIndex === i);
  const labels = CHECKOUT_STEPS.map((i) => step('all devices', i)?.label ?? '');

  const bySource = sources
    .filter((r) => r.checkout >= MIN_CHECKOUTS)
    .map((r) => ({ ...r, now: ratio(r.purchase, r.checkout), before: r.y ? ratio(r.y.purchase, r.y.checkout) : null }))
    .sort((a, b) => b.checkout - a.checkout)
    .slice(0, 30);

  const points = runs.map((r) => {
    const m = trend.get(r.id);
    return {
      label: `${day(r.windowStart)} ${time(r.windowStart)}`,
      window: windowLabel(r.windowStart, r.windowEnd),
      value: m ? ratio(m.get(6) ?? null, m.get(3) ?? null) : null,
      isTest: r.isTest,
      campaign: campaignAt(campaigns, r.windowStart, r.windowEnd),
    };
  });

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">Checkout</h1>
          <div className="page-subtitle">
            GoKwik checkout steps for {windowLabel(run.windowStart, run.windowEnd)}, vs the same 3 hours {cmp}
          </div>
        </div>
        <RunPicker action="/checkout" run={run} runs={recent} />
      </div>

      <CampaignBanner run={run} />

      <Card title="Checkout steps by device" sub={`Sessions at each step and the share that continued from the step before, vs ${cmp}`} flush>
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Device</th>
                {labels.map((l) => <th key={l} className="num">{l}</th>)}
                <th className="num">Checkout → purchase</th>
              </tr>
            </thead>
            <tbody>
              {devices.map((d) => {
                const started = step(d, 3);
                const bought = step(d, 6);
                const now = ratio(bought?.sessions, started?.sessions);
                const before = ratio(bought?.cmpSessions, started?.cmpSessions);
                return (
                  <tr key={d}>
                    <td className="strong">{d}</td>
                    {CHECKOUT_STEPS.map((i) => {
                      const s = step(d, i);
                      if (!s) return <td key={i} className="num muted">–</td>;
                      return (
                        <td key={i} className="num">
                          {int(s.sessions)}
                          <div className="muted">
                            {i === 3 ? `${cmp} ${int(s.cmpSessions)}` : <>{rate(s.rate)} vs {rate(s.cmpRate)} {s.flag && <FlagBadge flag={s.flag} />}</>}
                          </div>
                        </td>
                      );
                    })}
                    <td className="num">
                      <span className="strong">{rate(now)}</span>
                      <div className="muted">{cmp} {rate(before)} · {change(relChange(now, before))}</div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <NotSetBanner rows={sources} />

      <div className="grid-2">
        <Card title="Checkout → purchase by traffic source" sub={`Sources with ${MIN_CHECKOUTS}+ checkouts in this window`} flush>
          {bySource.length ? (
            <div className="table-wrap">
              <table className="data">
                <thead><tr><th>Source / medium</th><th className="num">Checkouts</th><th className="num">Completed</th></tr></thead>
                <tbody>
                  {bySource.map((r) => (
                    <tr key={r.value}>
                      <td className="strong">{r.value}</td>
                      <td className="num">{int(r.checkout)}</td>
                      <td className="num">
                        {rate(r.now)}
                        {r.before !== null && <div className="muted">{cmp} {rate(r.before)} · {change(relChange(r.now, r.before))}</div>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <Empty>No traffic breakdown stored for this window yet.</Empty>}
        </Card>
        <Card title="Checkout → purchase per 3-hour window" sub="Last 7 days, all devices">
          {points.length > 1 ? <TrendChart points={points} format="rate" name="Checkout → purchase" />
            : <Empty>The trend fills in as the bot stores runs every 3 hours.</Empty>}
        </Card>
      </div>
      <p className="muted" style={{ margin: 0 }}>
        Payment method and COD vs prepaid need the Shopify Admin API, which is not connected yet.
      </p>
    </div>
  );
}

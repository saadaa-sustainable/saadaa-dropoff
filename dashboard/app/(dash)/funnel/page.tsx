import Link from 'next/link';
import { cmpLabel, getFunnel, getPageStats, getRun, getRuns, type FunnelStep } from '@/lib/data';
import { change, int, rate, windowLabel } from '@/lib/format';
import { Card, DataStateBadge, Empty, FlagBadge } from '@/components/ui';
import FunnelBars from '@/components/FunnelBars';
import CampaignBanner from '@/components/CampaignBanner';

const DEVICE_ORDER = ['all devices', 'mobile', 'desktop', 'tablet'];
const rank = (d: string) => (DEVICE_ORDER.includes(d) ? DEVICE_ORDER.indexOf(d) : DEVICE_ORDER.length);

export default async function FunnelPage({
  searchParams,
}: {
  searchParams: Promise<{ run?: string; device?: string }>;
}) {
  const sp = await searchParams;
  const runId = Number(sp.run) || undefined;
  const [run, recent] = await Promise.all([getRun(runId), getRuns(7)]);
  if (!run) return <Card title="Funnel"><Empty>No run found.</Empty></Card>;

  const [steps, pages] = await Promise.all([getFunnel(run), getPageStats(run, true)]);
  const cmp = cmpLabel(run);
  const Cmp = cmp[0].toUpperCase() + cmp.slice(1);
  const devices = [...new Set(steps.map((s) => s.device))]
    .sort((a, b) => rank(a) - rank(b));
  const device = sp.device && devices.includes(sp.device) ? sp.device : 'all devices';
  const byDevice = (d: string) => steps.filter((s) => s.device === d);
  const labels = byDevice('all devices').map((s) => s.label);
  const cell = (d: string, label: string): FunnelStep | undefined => byDevice(d).find((s) => s.label === label);
  const href = (q: Record<string, string>) => '/funnel?' + new URLSearchParams({ run: String(run.id), device, ...q });

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">Funnel</h1>
          <div className="page-subtitle">
            {windowLabel(run.windowStart, run.windowEnd)}, compared with
            {cmp === 'yesterday' ? ' the same 3 hours yesterday' : ' the usual for this slot (stored before the yesterday comparison existed)'}
          </div>
        </div>
        <form className="filters" action="/funnel">
          <input type="hidden" name="device" value={device} />
          <label className="secondary" htmlFor="run">Window</label>
          <select id="run" name="run" defaultValue={run.id}>
            {[...recent].reverse().map((r) => (
              <option key={r.id} value={r.id}>
                {windowLabel(r.windowStart, r.windowEnd)}{r.isTest ? ' (test)' : ''}
              </option>
            ))}
          </select>
          <button className="button" type="submit">Show</button>
          <DataStateBadge state={run.dataState} />
        </form>
      </div>

      <CampaignBanner run={run} />

      <nav className="tabs" aria-label="Device">
        {devices.map((d) => (
          <Link key={d} className="tab" href={href({ device: d })} aria-current={d === device ? 'page' : undefined}>
            {d === 'all devices' ? 'All devices' : d[0].toUpperCase() + d.slice(1)}
          </Link>
        ))}
      </nav>

      <Card title={`Sessions per step, ${device}`} sub={`Hover a step for ${cmp}'s numbers`}>
        {byDevice(device).length ? <FunnelBars steps={byDevice(device)} cmpLabel={cmp} /> : <Empty>No data for this device.</Empty>}
      </Card>

      <Card title="Step conversion by device" sub={`Share of the previous step that continued, vs ${cmp}; change is relative`} flush>
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Step</th>
                {devices.map((d) => <th key={d} className="num">{d}</th>)}
              </tr>
            </thead>
            <tbody>
              {labels.map((label, i) => (
                <tr key={label}>
                  <td className="strong">{label}</td>
                  {devices.map((d) => {
                    const s = cell(d, label);
                    if (!s) return <td key={d} className="num muted">–</td>;
                    return (
                      <td key={d} className="num">
                        {i === 0 ? int(s.sessions) : (
                          <>
                            <div>{rate(s.rate)} <span className="muted">vs {rate(s.cmpRate)}</span></div>
                            <div className="muted">
                              {change(s.change)} {s.flag && <FlagBadge flag={s.flag} />}
                            </div>
                          </>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="Product pages that changed in this window" sub={`Add-to-cart rate per page and device vs ${cmp}; watched pages always listed`} flush>
        {pages.length ? (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Page</th><th>Device</th><th className="num">Sessions</th><th className="num">Add to cart</th>
                  <th className="num">{Cmp}</th><th className="num">Change</th><th className="num">Carts ±</th><th>Status</th>
                </tr>
              </thead>
              <tbody>
                {pages.map((p) => (
                  <tr key={p.path + p.device}>
                    <td className="cell-path">{p.path}{p.isWatched && <span className="badge info" style={{ marginLeft: 6 }}>Watched</span>}</td>
                    <td>{p.device}</td>
                    <td className="num">{int(p.views)} <span className="muted">/ {int(p.cmpViews)}</span></td>
                    <td className="num">{rate(p.rate)}</td>
                    <td className="num">{rate(p.cmpRate)}</td>
                    <td className="num">{change(p.change)}</td>
                    <td className="num">{int(p.impact)}</td>
                    <td><FlagBadge flag={p.flag} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty>No product page moved past the threshold in this window.</Empty>}
      </Card>
    </div>
  );
}

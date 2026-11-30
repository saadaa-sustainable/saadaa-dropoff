import Link from 'next/link';
import { campaignsIn, getAlerts, getCampaigns } from '@/lib/data';
import { change, int, rate, windowLabel } from '@/lib/format';
import { Card, Empty, FlagBadge } from '@/components/ui';

const RANGES = [1, 7, 30];

export default async function AlertsPage({ searchParams }: { searchParams: Promise<{ days?: string; kind?: string }> }) {
  const sp = await searchParams;
  const days = RANGES.includes(Number(sp.days)) ? Number(sp.days) : 7;
  const kind = sp.kind === 'funnel' || sp.kind === 'page' ? sp.kind : 'all';
  const [allAlerts, campaigns] = await Promise.all([getAlerts(days, 1000), getCampaigns()]);
  const alerts = allAlerts.filter((a) => kind === 'all' || a.kind === kind);
  // Slack's usual = yesterday's and last week's slot; a sale in one of the three windows
  // but not the others moves the numbers on its own.
  const ids = (s: string, e: string, h: number) => campaignsIn(campaigns, s, e, h).map((c) => c.id).sort().join(',');
  const saleShift = (s: string, e: string) => new Set([0, 24, 168].map((h) => ids(s, e, h))).size > 1;
  const q = (o: Record<string, string>) => '/alerts?' + new URLSearchParams({ days: String(days), kind, ...o });

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">Alerts</h1>
          <div className="page-subtitle">
            Every flag the Slack bot posted. Slack compares with the average of the same slot yesterday and last week,
            so these can differ from the dashboard's yesterday-only comparison.
          </div>
        </div>
      </div>

      <div className="filters">
        <nav className="tabs" aria-label="Period">
          {RANGES.map((d) => (
            <Link key={d} className="tab" href={q({ days: String(d) })} aria-current={d === days ? 'page' : undefined}>
              {d === 1 ? 'Last 24 hours' : `Last ${d} days`}
            </Link>
          ))}
        </nav>
        <nav className="tabs" aria-label="Type">
          {(['all', 'funnel', 'page'] as const).map((k) => (
            <Link key={k} className="tab" href={q({ kind: k })} aria-current={k === kind ? 'page' : undefined}>
              {k === 'all' ? 'All' : k === 'funnel' ? 'Funnel steps' : 'Product pages'}
            </Link>
          ))}
        </nav>
      </div>

      <Card title={`${int(alerts.length)} alerts`} flush>
        {alerts.length ? (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Window</th><th>Type</th><th>What</th><th>Device</th>
                  <th className="num">Rate</th><th className="num">Usual (Slack)</th><th className="num">Change</th>
                  <th className="num">Sessions</th><th>Status</th>
                </tr>
              </thead>
              <tbody>
                {alerts.map((a, i) => (
                  <tr key={i}>
                    <td className="secondary">
                      <Link href={`/funnel?run=${a.runId}`}>{windowLabel(a.windowStart, a.windowEnd)}</Link>
                    </td>
                    <td>{a.kind === 'page' ? 'Product page' : 'Funnel step'}</td>
                    <td>{a.kind === 'page' ? <span className="cell-path">{a.path}</span> : <span className="strong">{a.step}</span>}</td>
                    <td>{a.device}</td>
                    <td className="num">{rate(a.rate)}</td>
                    <td className="num">{rate(a.baselineRate)}</td>
                    <td className="num">{change(a.change)}</td>
                    <td className="num">{int(a.volume)}</td>
                    <td>
                      <FlagBadge flag={a.direction} />
                      {saleShift(a.windowStart, a.windowEnd) && <div className="muted">Sale period differs</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty>No alerts in this period.</Empty>}
      </Card>
    </div>
  );
}

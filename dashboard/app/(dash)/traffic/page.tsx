import Link from 'next/link';
import { cmpLabel, getRun, getRuns, getTraffic, TRAFFIC_DIMENSIONS, type TrafficDimension } from '@/lib/data';
import { change, int, rate, ratio, relChange, windowLabel } from '@/lib/format';
import { Card, Empty } from '@/components/ui';
import RunPicker from '@/components/RunPicker';
import NotSetBanner from '@/components/NotSetBanner';
import CampaignBanner from '@/components/CampaignBanner';

const LABELS: Record<TrafficDimension, string> = {
  source_medium: 'Source / medium',
  campaign: 'Campaign',
  landing_template: 'Landing page type',
  landing_page: 'Landing page',
  visitor_type: 'New vs returning',
  region: 'State',
};

/** Rate with yesterday underneath. */
function RateCell({ now, before, digits = 1 }: { now: number | null; before: number | null; digits?: number }) {
  return (
    <>
      {rate(now, digits)}
      {before !== null && <div className="muted">{rate(before, digits)} · {change(relChange(now, before))}</div>}
    </>
  );
}

export default async function TrafficPage({ searchParams }: { searchParams: Promise<{ run?: string; dim?: string }> }) {
  const sp = await searchParams;
  const dim: TrafficDimension = (TRAFFIC_DIMENSIONS as readonly string[]).includes(sp.dim ?? '') ? (sp.dim as TrafficDimension) : 'source_medium';
  const [run, recent] = await Promise.all([getRun(Number(sp.run) || undefined), getRuns(7)]);
  if (!run) return <Card title="Traffic"><Empty>No run found.</Empty></Card>;
  const allRows = await getTraffic(run.id, dim);
  const rows = allRows.slice(0, 100);
  const cmp = cmpLabel(run);

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">Traffic</h1>
          <div className="page-subtitle">
            {windowLabel(run.windowStart, run.windowEnd)}: where sessions came from and how far they got, vs the same 3 hours {cmp}
          </div>
        </div>
        <RunPicker action="/traffic" run={run} runs={recent} hidden={{ dim }} />
      </div>

      <CampaignBanner run={run} />

      {(dim === 'source_medium' || dim === 'campaign') && <NotSetBanner rows={allRows} />}

      <nav className="tabs" aria-label="Breakdown">
        {TRAFFIC_DIMENSIONS.map((d) => (
          <Link key={d} className="tab" href={`/traffic?dim=${d}&run=${run.id}`} aria-current={d === dim ? 'page' : undefined}>
            {LABELS[d]}
          </Link>
        ))}
      </nav>

      <Card
        title={`By ${LABELS[dim].toLowerCase()}`}
        sub="Rates are shares of sessions; the line underneath is yesterday's same 3 hours and the relative change"
        flush
      >
        {rows.length ? (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>{LABELS[dim]}</th>
                  <th className="num">Sessions</th>
                  <th className="num">Add-to-cart rate</th>
                  <th className="num">Checkout rate</th>
                  <th className="num">Conversion rate</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.value}>
                    <td className={dim === 'landing_page' ? 'cell-path' : 'strong'}>{r.value}</td>
                    <td className="num">
                      {int(r.sessions)}
                      {r.y && <div className="muted">{int(r.y.sessions)} · {change(relChange(r.sessions, r.y.sessions))}</div>}
                    </td>
                    <td className="num"><RateCell now={ratio(r.addToCart, r.sessions)} before={r.y ? ratio(r.y.addToCart, r.y.sessions) : null} /></td>
                    <td className="num"><RateCell now={ratio(r.checkout, r.sessions)} before={r.y ? ratio(r.y.checkout, r.y.sessions) : null} /></td>
                    <td className="num"><RateCell now={ratio(r.purchase, r.sessions)} before={r.y ? ratio(r.y.purchase, r.y.sessions) : null} digits={2} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>
            No {LABELS[dim].toLowerCase()} breakdown stored for this window.
            {dim === 'landing_template' || dim === 'visitor_type' ? ' The bot collects it from 30 Nov 2026 onwards.' : ' Runs collect it from 28 Nov 2026 onwards.'}
          </Empty>
        )}
      </Card>
      <p className="muted" style={{ margin: 0 }}>
        Sessions here are sessions with a page view; add to cart, checkout and conversion are sessions that reached that step.
      </p>
    </div>
  );
}

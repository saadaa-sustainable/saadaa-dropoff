import { cmpLabel, getCollections, getPageStats, getRun, getRuns } from '@/lib/data';
import { change, int, rate, ratio, relChange, windowLabel } from '@/lib/format';
import { Card, Empty, FlagBadge } from '@/components/ui';
import RunPicker from '@/components/RunPicker';
import CampaignBanner from '@/components/CampaignBanner';

export default async function CollectionsPage({ searchParams }: { searchParams: Promise<{ run?: string }> }) {
  const sp = await searchParams;
  const [run, recent] = await Promise.all([getRun(Number(sp.run) || undefined), getRuns(7)]);
  if (!run) return <Card title="Collections & products"><Empty>No run found.</Empty></Card>;
  const cmp = cmpLabel(run);
  const [collections, pages] = await Promise.all([getCollections(run.id), getPageStats(run, false)]);
  const products = [...pages].sort((a, b) => b.views - a.views).slice(0, 100);

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">Collections & products</h1>
          <div className="page-subtitle">
            {windowLabel(run.windowStart, run.windowEnd)}, vs the same 3 hours {cmp}
          </div>
        </div>
        <RunPicker action="/collections" run={run} runs={recent} />
      </div>

      <CampaignBanner run={run} />

      <Card
        title="Collections"
        sub="Sessions that viewed each collection, the share that opened a product from it, and the products they opened"
        flush
      >
        {collections.length ? (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Collection</th>
                  <th className="num">Sessions</th>
                  <th className="num">Opened a product</th>
                  <th>Most opened products</th>
                </tr>
              </thead>
              <tbody>
                {collections.slice(0, 60).map((c) => {
                  const now = ratio(c.productClicks, c.views);
                  const before = ratio(c.yProductClicks, c.yViews);
                  return (
                    <tr key={c.collection}>
                      <td className="cell-path">{c.collection}</td>
                      <td className="num">
                        {int(c.views)}
                        {c.yViews !== null && <div className="muted">{int(c.yViews)} · {change(relChange(c.views, c.yViews))}</div>}
                      </td>
                      <td className="num">
                        {rate(now)}
                        {before !== null && <div className="muted">{rate(before)} · {change(relChange(now, before))}</div>}
                      </td>
                      <td>
                        {c.topProducts.slice(0, 3).map((p) => (
                          <div key={p.product}>
                            <span className="cell-path">{p.product.replace('/products/', '')}</span>{' '}
                            <span className="muted">{int(p.clicks)}</span>
                          </div>
                        ))}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <Empty>No collection data stored for this window. Runs collect it from 28 Nov 2026 onwards.</Empty>}
      </Card>

      <Card title="Product pages" sub={`Busiest product pages by device: add-to-cart rate vs ${cmp}`} flush>
        {products.length ? (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Product page</th><th>Device</th><th className="num">Sessions</th>
                  <th className="num">Add-to-cart rate</th><th className="num">Change</th><th>Status</th>
                </tr>
              </thead>
              <tbody>
                {products.map((p) => (
                  <tr key={p.path + p.device}>
                    <td className="cell-path">{p.path}</td>
                    <td>{p.device}</td>
                    <td className="num">{int(p.views)} <span className="muted">/ {int(p.cmpViews)}</span></td>
                    <td className="num">{rate(p.rate)} <span className="muted">vs {rate(p.cmpRate)}</span></td>
                    <td className="num">{change(p.change)}</td>
                    <td><FlagBadge flag={p.flag} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty>No product pages stored for this window.</Empty>}
      </Card>
    </div>
  );
}

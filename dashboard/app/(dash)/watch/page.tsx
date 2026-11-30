import Link from 'next/link';
import { campaignAt, getCampaigns, getWatchHistory, getWatchItems, type WatchPoint } from '@/lib/data';
import { change, day, int, rate, ratio, relChange, time, windowLabel } from '@/lib/format';
import { Card, Empty } from '@/components/ui';
import TrendChart from '@/components/TrendChart';
import { addWatch, removeWatch } from './actions';

const DAYS = 30;

/** Totals before and after the change date (IST calendar day). */
function split(points: WatchPoint[], changedOn: string | null) {
  if (!changedOn) return null;
  const cut = new Date(changedOn + 'T00:00:00+05:30').getTime();
  const sum = (ps: WatchPoint[]) => ({
    views: ps.reduce((a, p) => a + p.views, 0),
    atc: ps.reduce((a, p) => a + p.addToCart, 0),
    windows: ps.length,
  });
  return {
    before: sum(points.filter((p) => new Date(p.windowStart).getTime() < cut)),
    after: sum(points.filter((p) => new Date(p.windowStart).getTime() >= cut)),
  };
}

export default async function WatchPage({ searchParams }: { searchParams: Promise<{ path?: string; error?: string }> }) {
  const sp = await searchParams;
  const [items, campaigns] = await Promise.all([getWatchItems(), getCampaigns()]);
  const histories = await Promise.all(items.map((i) => getWatchHistory(i.path, DAYS)));
  const selected = items.find((i) => i.path === sp.path) ?? items[0];
  const selectedHistory = selected ? histories[items.indexOf(selected)] : [];

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">Watch list</h1>
          <div className="page-subtitle">
            Pages you changed recently. The bot reports them every run, in Slack and here, so you can see before and after.
          </div>
        </div>
      </div>

      {sp.error && <div className="banner critical">{sp.error}</div>}

      <Card title="Add a page">
        <form action={addWatch} className="filters">
          <input name="path" required placeholder="/products/men-khaki-cotton-pant or a saadaa.in link"
            aria-label="Page path" className="button" style={{ flex: '2 1 280px', fontWeight: 400, cursor: 'text' }} />
          <label className="secondary" htmlFor="changed_on">Changed on</label>
          <input id="changed_on" name="changed_on" type="date" className="button" style={{ fontWeight: 400 }} />
          <input name="note" placeholder="What changed (optional)" aria-label="Note" maxLength={300}
            className="button" style={{ flex: '2 1 220px', fontWeight: 400, cursor: 'text' }} />
          <button className="button primary" type="submit">Add</button>
        </form>
        <p className="muted" style={{ margin: '8px 0 0' }}>
          A path also matches pages under it: /collections/kurtas covers its filtered views too.
        </p>
      </Card>

      <Card title={`${items.length} watched page${items.length === 1 ? '' : 's'}`}
        sub={`Last ${DAYS} days of stored 3-hour windows; add-to-cart rate is add to cart ÷ page sessions`} flush>
        {items.length ? (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Page</th><th>Changed on</th>
                  <th className="num">Add to cart before</th><th className="num">After</th><th className="num">Change</th>
                  <th className="num">Sessions per window, before → after</th><th></th>
                </tr>
              </thead>
              <tbody>
                {items.map((item, i) => {
                  const s = split(histories[i], item.changedOn);
                  const before = s ? ratio(s.before.atc, s.before.views) : null;
                  const after = s ? ratio(s.after.atc, s.after.views) : null;
                  return (
                    <tr key={item.id}>
                      <td>
                        <Link className="cell-path" href={`/watch?path=${encodeURIComponent(item.path)}`}>{item.path}</Link>
                        {item.note && <div className="muted">{item.note}</div>}
                        <div className="muted">{histories[i].length} windows with data{item.addedBy ? ` · added by ${item.addedBy}` : ''}</div>
                      </td>
                      <td>{item.changedOn ? day(item.changedOn + 'T12:00:00+05:30') : <span className="muted">not set</span>}</td>
                      <td className="num">{rate(before)}</td>
                      <td className="num">{rate(after)}</td>
                      <td className="num">{change(relChange(after, before))}</td>
                      <td className="num">
                        {s ? `${int(ratio(s.before.views, s.before.windows))} → ${int(ratio(s.after.views, s.after.windows))}` : '–'}
                      </td>
                      <td>
                        <form action={removeWatch}>
                          <input type="hidden" name="id" value={item.id} />
                          <button className="button" type="submit">Remove</button>
                        </form>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <Empty>Nothing watched yet. Add a page you changed recently.</Empty>}
      </Card>

      {selected && (
        <Card title={`Add-to-cart rate: ${selected.path}`} sub="Each point is one 3-hour window, all devices">
          {selectedHistory.length > 1 ? (
            <TrendChart
              points={selectedHistory.map((p) => ({
                label: `${day(p.windowStart)} ${time(p.windowStart)}`,
                window: windowLabel(p.windowStart, p.windowEnd),
                value: ratio(p.addToCart, p.views),
                isTest: p.isTest,
                campaign: campaignAt(campaigns, p.windowStart, p.windowEnd),
              }))}
              format="rate"
              name="Add-to-cart rate"
            />
          ) : <Empty>Not enough stored windows for this page yet.</Empty>}
        </Card>
      )}
    </div>
  );
}

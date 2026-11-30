import { cmpLabel, getRun, getRuns, getSearches, isPeriod, runsFor, type Period } from '@/lib/data';
import { change, int, rate, ratio, relChange, windowLabel } from '@/lib/format';
import { Card, Empty, StatTile } from '@/components/ui';
import RunPicker from '@/components/RunPicker';
import CampaignBanner from '@/components/CampaignBanner';
import PeriodTabs, { periodCmp } from '@/components/PeriodTabs';

const MIN_DEAD_END = 5;

export default async function SearchPage({ searchParams }: { searchParams: Promise<{ run?: string; period?: string }> }) {
  const sp = await searchParams;
  const period: Period = isPeriod(sp.period) ? sp.period : '24h';
  const [run, recent] = await Promise.all([getRun(Number(sp.run) || undefined), getRuns(7)]);
  if (!run) return <Card title="Search"><Empty>No run found.</Empty></Card>;
  const runs = await runsFor(run, period);
  const terms = await getSearches(runs.map((r) => r.id));
  const cmp = periodCmp(period, cmpLabel(run));

  const sum = (f: (t: (typeof terms)[number]) => number) => terms.reduce((a, t) => a + f(t), 0);
  const tot = { searches: sum((t) => t.searches), opens: sum((t) => t.productClicks), atc: sum((t) => t.addToCart) };
  const yTot = {
    searches: sum((t) => t.y?.searches ?? 0), opens: sum((t) => t.y?.productClicks ?? 0), atc: sum((t) => t.y?.addToCart ?? 0),
  };
  const hasY = terms.some((t) => t.y);
  const conv = ratio(tot.atc, tot.opens);
  const yConv = hasY ? ratio(yTot.atc, yTot.opens) : null;
  // Searched often, but nobody opened a product from the results: likely no or poor matches.
  const deadEnds = terms.filter((t) => t.searches >= MIN_DEAD_END && t.productClicks === 0).slice(0, 30);
  const span = period === 'window'
    ? windowLabel(run.windowStart, run.windowEnd)
    : `${runs.length} windows up to ${windowLabel(run.windowStart, run.windowEnd)}`;

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">Search</h1>
          <div className="page-subtitle">{span}: what shoppers search for and whether the results lead to a cart, vs {cmp}</div>
        </div>
        <RunPicker action="/search" run={run} runs={recent} hidden={{ period }} />
      </div>

      <CampaignBanner run={run} />
      <PeriodTabs path="/search" run={run} period={period} />

      {terms.length ? (
        <>
          <div className="tiles">
            <StatTile label="Searches" value={int(tot.searches)}
              foot={hasY ? `${cmp} ${int(yTot.searches)} · ${change(relChange(tot.searches, yTot.searches))}` : `${cmp}: –`} />
            <StatTile label="Product opens from search" value={int(tot.opens)}
              foot={hasY ? `${cmp} ${int(yTot.opens)} · ${change(relChange(tot.opens, yTot.opens))}` : `${cmp}: –`} />
            <StatTile label="Add to cart from search" value={int(tot.atc)}
              foot={hasY ? `${cmp} ${int(yTot.atc)} · ${change(relChange(tot.atc, yTot.atc))}` : `${cmp}: –`} />
            <StatTile label="Opens that added to cart" value={rate(conv)}
              foot={`${cmp} ${rate(yConv)} · ${change(relChange(conv, yConv))}`} />
          </div>

          <div className="grid-2">
            <Card title="Search terms" sub="Busiest first. Opens: sessions that opened a product from the results." flush>
              <div className="table-wrap">
                <table className="data">
                  <thead>
                    <tr><th>Term</th><th className="num">Searches</th><th className="num">Opens</th><th className="num">Added to cart</th></tr>
                  </thead>
                  <tbody>
                    {terms.slice(0, 100).map((t) => (
                      <tr key={t.term}>
                        <td className="strong">{t.term}</td>
                        <td className="num">
                          {int(t.searches)}
                          {t.y && <div className="muted">{int(t.y.searches)}</div>}
                        </td>
                        <td className="num">
                          {int(t.productClicks)}
                          {t.y && <div className="muted">{int(t.y.productClicks)}</div>}
                        </td>
                        <td className="num">
                          {int(t.addToCart)}
                          {t.y && <div className="muted">{int(t.y.addToCart)}</div>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>

            <Card
              title="Searches that led nowhere"
              sub={`Searched ${MIN_DEAD_END}+ times, no product opened from the results. Check what the results page shows for these.`}
              flush
            >
              {deadEnds.length ? (
                <div className="table-wrap">
                  <table className="data">
                    <thead><tr><th>Term</th><th className="num">Searches</th></tr></thead>
                    <tbody>
                      {deadEnds.map((t) => (
                        <tr key={t.term}>
                          <td className="strong">{t.term}</td>
                          <td className="num">{int(t.searches)}{t.y && <div className="muted">{cmp} {int(t.y.searches)}</div>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : <Empty>Every term searched {MIN_DEAD_END}+ times led to at least one product being opened.</Empty>}
            </Card>
          </div>
        </>
      ) : (
        <Card title="Search"><Empty>No search data stored for this period. The bot collects it from 30 Nov 2026 onwards.</Empty></Card>
      )}

      <p className="muted" style={{ margin: 0 }}>
        The line under each number is {cmp}. Searches come from GA4&apos;s search event; opens and add to cart come from
        product pages reached from search results (predictive search or the results page), so a term can have more
        opens than searches. A session that opened two results counts twice.
      </p>
    </div>
  );
}

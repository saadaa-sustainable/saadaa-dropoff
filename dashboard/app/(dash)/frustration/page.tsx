import Link from 'next/link';
import { CLARITY_SETS, getClarity, type ClaritySegment, type ClaritySet } from '@/lib/data';
import { day, int, pct, seconds, time } from '@/lib/format';
import { Card, Empty } from '@/components/ui';

const SET_LABELS: Record<ClaritySet, string> = {
  pages: 'By page',
  traffic: 'By traffic source',
  tech: 'By browser & OS',
  campaign: 'By campaign',
};
const MIN_SAMPLE = 100;

function segmentName(s: ClaritySegment, set: ClaritySet) {
  const parts =
    set === 'pages' ? [s.page]
      : set === 'traffic' ? [s.source, s.medium]
        : set === 'tech' ? [s.browser, s.os]
          : [s.channel, s.campaign];
  return parts.filter(Boolean).join(' · ') || s.key;
}

export default async function FrustrationPage({ searchParams }: { searchParams: Promise<{ set?: string }> }) {
  const sp = await searchParams;
  const set: ClaritySet = (CLARITY_SETS as readonly string[]).includes(sp.set ?? '') ? (sp.set as ClaritySet) : 'tech';
  const data = await getClarity(set);
  const clarityUrl = process.env.CLARITY_PROJECT_URL;

  const rows = (data?.segments ?? [])
    .filter((s) => (s.sampleSessions ?? 0) >= MIN_SAMPLE)
    .sort((a, b) => (b.score ?? 0) * b.sessions - (a.score ?? 0) * a.sessions)
    .slice(0, 60);
  const meta = data?.run.clarityMeta;

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">Frustration</h1>
          <div className="page-subtitle">
            Microsoft Clarity, rolling last 24 hours. Each 3-hour run fetches one breakdown in rotation.
          </div>
        </div>
        {clarityUrl && <a className="button" href={clarityUrl} target="_blank" rel="noreferrer">Open recordings in Clarity ↗</a>}
      </div>

      <nav className="tabs" aria-label="Breakdown">
        {CLARITY_SETS.map((s) => (
          <Link key={s} className="tab" href={`/frustration?set=${s}`} aria-current={s === set ? 'page' : undefined}>
            {SET_LABELS[s]}
          </Link>
        ))}
      </nav>

      {!data ? (
        <Card><Empty>No run has fetched this breakdown yet. It comes round twice a day.</Empty></Card>
      ) : (
        <>
          {meta?.truncated ? (
            <div className="banner attention">
              <span>
                <strong>Partial data.</strong> Clarity returned its 1,000-row maximum, covering {int(meta.sessions_covered ?? null)} sessions.
                {set === 'pages' && ' Ad links split every page into many one-session rows, so page figures cover a small share of traffic.'}
              </span>
            </div>
          ) : (
            <div className="banner info">
              <span>Covers all {int(meta?.sessions_covered ?? null)} sessions Clarity recorded in the 24 hours before {day(data.run.loggedAt)} {time(data.run.loggedAt)}.</span>
            </div>
          )}

          <Card
            title={SET_LABELS[set]}
            sub={`Share of sessions with each signal. Segments need ${MIN_SAMPLE}+ sessions behind the percentages; biggest problems first (frustration score × sessions).`}
            flush
          >
            {rows.length ? (
              <div className="table-wrap">
                <table className="data">
                  <thead>
                    <tr>
                      <th>Segment</th><th>Device</th><th className="num">Sessions</th>
                      <th className="num">Script errors</th><th className="num">Quick backs</th>
                      <th className="num">Dead clicks</th><th className="num">Rage clicks</th>
                      <th className="num">Error clicks</th><th className="num">Scroll depth</th><th className="num">Active time</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((s) => (
                      <tr key={s.key}>
                        <td className={set === 'pages' ? 'cell-path' : 'strong'}>{segmentName(s, set)}</td>
                        <td>{s.device}</td>
                        <td className="num">{int(s.sessions)}</td>
                        <td className="num">{pct(s.script)}</td>
                        <td className="num">{pct(s.quickback)}</td>
                        <td className="num">{pct(s.dead)}</td>
                        <td className="num">{pct(s.rage)}</td>
                        <td className="num">{pct(s.errorClick)}</td>
                        <td className="num">{pct(s.scrollDepth, 0)}</td>
                        <td className="num">{seconds(s.activeTime)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <Empty>No segment had {MIN_SAMPLE}+ sessions behind its percentages.</Empty>}
          </Card>
          <p className="muted" style={{ margin: 0 }}>
            Script errors count every JavaScript error, including ones from scripts that Facebook and Instagram
            add inside their in-app browsers. Check the error messages in Clarity before treating a high rate as a site bug.
          </p>
        </>
      )}
    </div>
  );
}

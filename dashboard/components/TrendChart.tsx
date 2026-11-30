'use client';

import { CartesianGrid, Line, LineChart, ReferenceArea, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { inr, int, rate } from '@/lib/format';

/** campaign: name of the sale running in that window, shaded on the chart. */
export type TrendPoint = { label: string; window: string; value: number | null; isTest: boolean; campaign?: string | null };
type Format = 'int' | 'inr' | 'rate';

const fmt = (f: Format, v: number | null) => (f === 'inr' ? inr(v) : f === 'rate' ? rate(v, 2) : int(v));
const compact = (f: Format, v: number) =>
  f === 'rate' ? (v * 100).toFixed(1) + '%'
    : v >= 100000 ? (v / 100000).toFixed(1) + 'L'
      : v >= 1000 ? (v / 1000).toFixed(0) + 'k' : String(v);

/** Consecutive points in the same campaign, as [first label, last label, name]. */
function campaignSpans(points: TrendPoint[]) {
  const spans: { x1: string; x2: string; name: string }[] = [];
  points.forEach((p, i) => {
    if (!p.campaign) return;
    const last = spans[spans.length - 1];
    if (last && last.name === p.campaign && points[i - 1]?.campaign === p.campaign) last.x2 = p.label;
    else spans.push({ x1: p.label, x2: p.label, name: p.campaign });
  });
  return spans;
}

/** Single series per chart (never a second y-axis); the card title names the measure. */
export default function TrendChart({ points, format, name }: { points: TrendPoint[]; format: Format; name: string }) {
  return (
    <div className="chart-box">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={points} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
          {campaignSpans(points).map((s) => (
            <ReferenceArea key={s.x1} x1={s.x1} x2={s.x2} fill="var(--campaign-bg)" fillOpacity={1} ifOverflow="extendDomain"
              label={{ value: s.name, position: 'insideTopLeft', fill: 'var(--text-secondary)', fontSize: 11 }} />
          ))}
          <CartesianGrid vertical={false} stroke="var(--grid)" strokeWidth={1} />
          <XAxis
            dataKey="label" tickLine={false} axisLine={{ stroke: 'var(--border-strong)' }}
            tick={{ fill: 'var(--axis)', fontSize: 11 }} minTickGap={24}
          />
          <YAxis
            width={48} tickLine={false} axisLine={false} tick={{ fill: 'var(--axis)', fontSize: 11 }}
            tickFormatter={(v: number) => compact(format, v)}
          />
          <Tooltip
            cursor={{ stroke: 'var(--axis)', strokeDasharray: '3 3' }}
            content={({ active, payload }) => {
              const p = active && payload?.[0]?.payload as TrendPoint | undefined;
              if (!p) return null;
              return (
                <div className="tooltip" style={{ position: 'static' }}>
                  <div className="tooltip-title">{p.window}</div>
                  <div className="tooltip-row"><span>{name}</span><span>{fmt(format, p.value)}</span></div>
                  {p.campaign && <div className="muted">During {p.campaign}</div>}
                  {p.isTest && <div className="muted">Manual test run</div>}
                </div>
              );
            }}
          />
          <Line
            type="monotone" dataKey="value" stroke="var(--series-1)" strokeWidth={2}
            dot={{ r: 4, fill: 'var(--series-1)', stroke: 'var(--surface)', strokeWidth: 2 }}
            activeDot={{ r: 5, stroke: 'var(--surface)', strokeWidth: 2 }}
            connectNulls isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

'use client';

import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { inr, int, rate } from '@/lib/format';

export type TrendPoint = { label: string; window: string; value: number | null; isTest: boolean };
type Format = 'int' | 'inr' | 'rate';

const fmt = (f: Format, v: number | null) => (f === 'inr' ? inr(v) : f === 'rate' ? rate(v, 2) : int(v));
const compact = (f: Format, v: number) =>
  f === 'rate' ? (v * 100).toFixed(1) + '%'
    : v >= 100000 ? (v / 100000).toFixed(1) + 'L'
      : v >= 1000 ? (v / 1000).toFixed(0) + 'k' : String(v);

/** Single series per chart (never a second y-axis); the card title names the measure. */
export default function TrendChart({ points, format, name }: { points: TrendPoint[]; format: Format; name: string }) {
  return (
    <div className="chart-box">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={points} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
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

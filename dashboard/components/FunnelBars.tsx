'use client';

import { useState } from 'react';
import { change, int, rate } from '@/lib/format';

export type FunnelBarStep = {
  label: string;
  sessions: number;
  rate: number | null;
  cmpSessions: number | null;
  cmpRate: number | null;
  change: number | null;
  flag: '' | 'up' | 'down';
};

/** One series (sessions per step), so one hue and no legend; the title names it. */
export default function FunnelBars({ steps, cmpLabel }: { steps: FunnelBarStep[]; cmpLabel: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...steps.map((s) => s.sessions));
  const Cmp = cmpLabel[0].toUpperCase() + cmpLabel.slice(1);

  return (
    <div className="funnel" role="list" onMouseLeave={() => setHover(null)}>
      {steps.map((s, i) => {
        const width = (s.sessions / max) * 100;
        const inside = width > 78;
        return (
          <div
            key={s.label}
            className="funnel-row"
            role="listitem"
            tabIndex={0}
            onMouseEnter={() => setHover(i)}
            onFocus={() => setHover(i)}
            onBlur={() => setHover(null)}
            aria-label={`${s.label}: ${int(s.sessions)} sessions${i ? `, ${rate(s.rate)} of previous step, ${cmpLabel} ${rate(s.cmpRate)}` : ''}`}
          >
            <div className="funnel-label">{s.label}</div>
            <div className="funnel-track">
              <div className="funnel-bar" style={{ width: `${width}%` }} />
              <span
                className="funnel-count"
                style={inside ? { right: `${100 - width}%`, paddingRight: 6, color: '#fff' } : { left: `calc(${width}% + 6px)` }}
              >
                {int(s.sessions)}
              </span>
            </div>
            <div className="funnel-rate">
              {i === 0 ? (
                <span className="muted">{cmpLabel} {int(s.cmpSessions)}</span>
              ) : (
                <>
                  <b>{rate(s.rate)}</b> vs {rate(s.cmpRate)}
                  {s.flag === 'down' && <span className="badge critical" style={{ marginLeft: 6 }}>▼</span>}
                  {s.flag === 'up' && <span className="badge good" style={{ marginLeft: 6 }}>▲</span>}
                </>
              )}
            </div>
            {hover === i && (
              <div className="tooltip" style={i < steps.length / 2 ? { left: 132, top: 30 } : { left: 132, bottom: 30 }}>
                <div className="tooltip-title">{s.label}</div>
                <div className="tooltip-row"><span>Sessions</span><span>{int(s.sessions)}</span></div>
                <div className="tooltip-row"><span>{Cmp} sessions</span><span>{int(s.cmpSessions)}</span></div>
                {i > 0 && (
                  <>
                    <div className="tooltip-row"><span>From previous step</span><span>{rate(s.rate)}</span></div>
                    <div className="tooltip-row"><span>{Cmp}</span><span>{rate(s.cmpRate)}</span></div>
                    <div className="tooltip-row"><span>Change</span><span>{change(s.change)}</span></div>
                  </>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

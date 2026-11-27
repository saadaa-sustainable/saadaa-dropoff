import type { Flag } from '@/lib/data';

export function Card({
  title, sub, action, flush, children,
}: {
  title?: string; sub?: React.ReactNode; action?: React.ReactNode; flush?: boolean; children: React.ReactNode;
}) {
  return (
    <section className="card">
      {(title || action) && (
        <div className="card-header">
          <div>
            {title && <h2 className="card-title">{title}</h2>}
            {sub && <div className="card-sub">{sub}</div>}
          </div>
          {action}
        </div>
      )}
      <div className={flush ? 'card-body flush' : 'card-body'}>{children}</div>
    </section>
  );
}

export function StatTile({ label, value, foot }: { label: string; value: string; foot?: React.ReactNode }) {
  return (
    <div className="card tile">
      <div className="tile-label">{label}</div>
      <div className="tile-value">{value}</div>
      {foot && <div className="tile-foot">{foot}</div>}
    </div>
  );
}

/** Status always carries an icon and a word, never colour alone. */
export function FlagBadge({ flag }: { flag: Flag }) {
  if (flag === 'down') return <span className="badge critical" title="Worse than usual">▼ Down</span>;
  if (flag === 'up') return <span className="badge good" title="Better than usual">▲ Up</span>;
  return null;
}

export function DataStateBadge({ state }: { state: 'ok' | 'incomplete' | 'no_data' }) {
  if (state === 'ok') return <span className="badge good">✓ Complete</span>;
  if (state === 'incomplete') return <span className="badge attention">◔ GA4 still processing</span>;
  return <span className="badge critical">✕ No GA4 data</span>;
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="empty">{children}</div>;
}

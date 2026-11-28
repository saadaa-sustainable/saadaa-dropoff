import type { Run } from '@/lib/data';
import { windowLabel } from '@/lib/format';
import { DataStateBadge } from './ui';

/** Window selector for pages that show one stored 3-hour run. Plain GET form, no client JS. */
export default function RunPicker({
  action, run, runs, hidden = {},
}: {
  action: string; run: Run; runs: Run[]; hidden?: Record<string, string>;
}) {
  return (
    <form className="filters" action={action}>
      {Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <label className="secondary" htmlFor="run">Window</label>
      <select id="run" name="run" defaultValue={run.id}>
        {[...runs].reverse().map((r) => (
          <option key={r.id} value={r.id}>
            {windowLabel(r.windowStart, r.windowEnd)}{r.isTest ? ' (test)' : ''}
          </option>
        ))}
      </select>
      <button className="button" type="submit">Show</button>
      <DataStateBadge state={run.dataState} />
    </form>
  );
}

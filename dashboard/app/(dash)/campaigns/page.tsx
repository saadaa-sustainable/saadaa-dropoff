import { getCampaigns } from '@/lib/data';
import { day, time } from '@/lib/format';
import { Card, Empty } from '@/components/ui';
import { addCampaign, removeCampaign, updateCampaignTimes } from './actions';

/** UTC ISO -> "2026-11-27T00:00" in IST, for a datetime-local input. */
const istInput = (iso: string) => new Date(new Date(iso).getTime() + 330 * 60000).toISOString().slice(0, 16);
const when = (iso: string) => `${day(iso)}, ${time(iso)}`;

const inputStyle = { fontWeight: 400, cursor: 'text' } as const;

export default async function CampaignsPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const sp = await searchParams;
  const campaigns = await getCampaigns();
  const now = Date.now();

  return (
    <div className="stack">
      <div className="page-header">
        <div>
          <h1 className="page-title">Campaigns</h1>
          <div className="page-subtitle">
            Sale periods. When a window and the one it is compared with fall on different sides of a sale, the
            dashboard says so, charts shade the sale, and the Slack report adds a note.
          </div>
        </div>
      </div>

      {sp.error && <div className="banner critical">{sp.error}</div>}

      <Card title="Add a campaign" sub="Times are IST. The end is the moment the sale stopped, e.g. 30 Nov 00:00 for a sale that ran through 29 Nov.">
        <form action={addCampaign} className="filters">
          <input name="name" required maxLength={80} placeholder="e.g. Christmas sale: flat 30% off" aria-label="Campaign name"
            className="button" style={{ ...inputStyle, flex: '2 1 240px' }} />
          <label className="secondary" htmlFor="starts_at">Starts</label>
          <input id="starts_at" name="starts_at" type="datetime-local" required className="button" style={inputStyle} />
          <label className="secondary" htmlFor="ends_at">Ends</label>
          <input id="ends_at" name="ends_at" type="datetime-local" required className="button" style={inputStyle} />
          <input name="note" maxLength={300} placeholder="Note (optional)" aria-label="Note"
            className="button" style={{ ...inputStyle, flex: '2 1 200px' }} />
          <button className="button primary" type="submit">Add</button>
        </form>
      </Card>

      <Card title={`${campaigns.length} campaign${campaigns.length === 1 ? '' : 's'}`} sub="Newest first. Change the times inline and press Save." flush>
        {campaigns.length ? (
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>Campaign</th><th>Runs</th><th>Correct the times (IST)</th><th></th></tr></thead>
              <tbody>
                {campaigns.map((c) => {
                  const live = new Date(c.startsAt).getTime() <= now && now < new Date(c.endsAt).getTime();
                  return (
                    <tr key={c.id}>
                      <td>
                        <span className="strong">{c.name}</span>{live && <span className="muted"> · running now</span>}
                        {c.note && <div className="muted">{c.note}</div>}
                        {c.addedBy && c.addedBy !== 'seed' && <div className="muted">added by {c.addedBy}</div>}
                      </td>
                      <td className="secondary">{when(c.startsAt)} → {when(c.endsAt)} IST</td>
                      <td>
                        <form action={updateCampaignTimes} className="filters" style={{ flexWrap: 'nowrap' }}>
                          <input type="hidden" name="id" value={c.id} />
                          <input name="starts_at" type="datetime-local" required defaultValue={istInput(c.startsAt)}
                            aria-label={`${c.name} start`} className="button" style={inputStyle} />
                          <input name="ends_at" type="datetime-local" required defaultValue={istInput(c.endsAt)}
                            aria-label={`${c.name} end`} className="button" style={inputStyle} />
                          <button className="button" type="submit">Save</button>
                        </form>
                      </td>
                      <td>
                        <form action={removeCampaign}>
                          <input type="hidden" name="id" value={c.id} />
                          <button className="button" type="submit">Remove</button>
                        </form>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <Empty>No campaigns yet.</Empty>}
      </Card>
    </div>
  );
}

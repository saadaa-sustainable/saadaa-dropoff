'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { db } from '@/lib/db';
import { requireViewer } from '@/lib/viewer';

const fail = (msg: string): never => redirect('/campaigns?error=' + encodeURIComponent(msg));

/** "2026-11-27T00:00" from a datetime-local input, read as IST. */
function istTime(v: FormDataEntryValue | null, what: string): string {
  const s = String(v ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s)) fail(`Enter a valid ${what} date and time.`);
  const d = new Date(s + ':00+05:30');
  if (Number.isNaN(d.getTime())) fail(`Enter a valid ${what} date and time.`);
  return d.toISOString();
}

function times(form: FormData) {
  const startsAt = istTime(form.get('starts_at'), 'start');
  const endsAt = istTime(form.get('ends_at'), 'end');
  if (endsAt <= startsAt) fail('The end must be after the start.');
  return { starts_at: startsAt, ends_at: endsAt };
}

/** Pages re-read campaigns on every request; these are the ones that show them. */
function refresh() {
  for (const p of ['/campaigns', '/', '/funnel', '/traffic', '/checkout', '/collections', '/search', '/cart', '/alerts', '/watch']) revalidatePath(p);
}

export async function addCampaign(form: FormData) {
  const viewer = await requireViewer();
  const name = String(form.get('name') ?? '').trim().slice(0, 80);
  if (!name) fail('Give the campaign a name.');
  const note = String(form.get('note') ?? '').trim().slice(0, 300) || null;
  const { error } = await db().from('campaigns').insert({ name, note, ...times(form), added_by: viewer.email });
  if (error) fail('Could not add the campaign: ' + error.message);
  refresh();
  redirect('/campaigns');
}

export async function updateCampaignTimes(form: FormData) {
  await requireViewer();
  const id = Number(form.get('id'));
  if (!Number.isInteger(id) || id <= 0) fail('Could not update that campaign.');
  const { error } = await db().from('campaigns').update(times(form)).eq('id', id);
  if (error) fail('Could not update the campaign: ' + error.message);
  refresh();
  redirect('/campaigns');
}

export async function removeCampaign(form: FormData) {
  await requireViewer();
  const id = Number(form.get('id'));
  if (!Number.isInteger(id) || id <= 0) fail('Could not remove that campaign.');
  const { error } = await db().from('campaigns').delete().eq('id', id);
  if (error) fail('Could not remove the campaign: ' + error.message);
  refresh();
  redirect('/campaigns');
}

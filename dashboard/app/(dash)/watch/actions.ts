'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { db } from '@/lib/db';
import { requireViewer } from '@/lib/viewer';

const fail = (msg: string): never => redirect('/watch?error=' + encodeURIComponent(msg));

/** Adds a page to the watch list. The bot picks it up on its next run. */
export async function addWatch(form: FormData) {
  const viewer = await requireViewer();
  let path = String(form.get('path') ?? '').trim();
  // Accept a full saadaa.in link and keep only the path.
  path = path.replace(/^https?:\/\/(www\.)?saadaa\.in/i, '').split('?')[0].split('#')[0];
  if (!path.startsWith('/') || path.length < 2 || path.length > 200) {
    fail('Enter a page path such as /products/men-khaki-cotton-pant or a saadaa.in link.');
  }
  const note = String(form.get('note') ?? '').trim().slice(0, 300) || null;
  const changedOn = String(form.get('changed_on') ?? '').trim();
  if (changedOn && !/^\d{4}-\d{2}-\d{2}$/.test(changedOn)) fail('The change date is not a valid date.');

  const { error } = await db().from('watch_items').insert({
    path: path.toLowerCase(),
    note,
    changed_on: changedOn || null,
    added_by: viewer.email,
  });
  if (error) fail(error.code === '23505' ? 'That page is already on the watch list.' : 'Could not add the page: ' + error.message);
  revalidatePath('/watch');
  redirect('/watch?path=' + encodeURIComponent(path.toLowerCase()));
}

export async function removeWatch(form: FormData) {
  await requireViewer();
  const id = Number(form.get('id'));
  if (!Number.isInteger(id) || id <= 0) fail('Could not remove that page.');
  const { error } = await db().from('watch_items').delete().eq('id', id);
  if (error) fail('Could not remove the page: ' + error.message);
  revalidatePath('/watch');
  redirect('/watch');
}

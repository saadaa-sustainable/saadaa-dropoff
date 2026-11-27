import 'server-only';
import { redirect } from 'next/navigation';
import { connection } from 'next/server';
import { auth, authConfigured, isAllowedEmail } from '@/auth';

export type Viewer = { email: string; name: string | null; devBypass: boolean };

/**
 * Every data read calls this first. Fails closed: in production without Google
 * sign-in configured nothing is served, because the data includes revenue.
 */
export async function requireViewer(): Promise<Viewer> {
  // Opt out of build-time prerendering: a static page would skip this check and
  // serve data frozen at build time to anyone.
  await connection();
  if (!authConfigured) {
    if (process.env.NODE_ENV === 'production') redirect('/signin?error=NotConfigured');
    return { email: 'local development', name: null, devBypass: true };
  }
  const session = await auth();
  const email = session?.user?.email;
  if (!isAllowedEmail(email)) redirect('/signin');
  return { email: email as string, name: session?.user?.name ?? null, devBypass: false };
}

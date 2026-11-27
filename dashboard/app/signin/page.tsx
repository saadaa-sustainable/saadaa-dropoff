import { redirect } from 'next/navigation';
import { auth, authConfigured, allowedDomain, isAllowedEmail, signIn } from '@/auth';

const MESSAGES: Record<string, string> = {
  AccessDenied: `Only @${allowedDomain} Google accounts can open this dashboard.`,
  NotConfigured: 'Google sign-in is not set up for this deployment yet, so the dashboard is locked.',
};

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; callbackUrl?: string }>;
}) {
  const { error, callbackUrl } = await searchParams;
  if (authConfigured) {
    const session = await auth();
    if (isAllowedEmail(session?.user?.email)) redirect('/');
  }
  const message = error ? MESSAGES[error] ?? 'Sign-in failed. Try again.' : null;
  const target = callbackUrl && callbackUrl.startsWith('/') ? callbackUrl : '/';

  return (
    <main className="signin">
      <div className="card">
        <div className="brand-mark" style={{ margin: '0 auto', background: '#1a1a1a', color: '#fff' }}>S</div>
        <h1>Drop-off Dashboard</h1>
        <p>Sign in with your @{allowedDomain} Google account.</p>
        {message && <div className="banner critical" style={{ marginBottom: 16, textAlign: 'left' }}>{message}</div>}
        {authConfigured ? (
          <form
            action={async () => {
              'use server';
              await signIn('google', { redirectTo: target });
            }}
          >
            <button className="button primary" type="submit" style={{ width: '100%', justifyContent: 'center' }}>
              Continue with Google
            </button>
          </form>
        ) : (
          <p className="muted" style={{ margin: 0 }}>
            Set AUTH_SECRET, AUTH_GOOGLE_ID and AUTH_GOOGLE_SECRET to enable sign-in.
          </p>
        )}
      </div>
    </main>
  );
}

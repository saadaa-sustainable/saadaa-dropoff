import { signOut } from '@/auth';
import { requireViewer } from '@/lib/viewer';
import Nav from '@/components/Nav';

export default async function DashLayout({ children }: { children: React.ReactNode }) {
  const viewer = await requireViewer();
  return (
    <>
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">S</div>
          <span>SAADAA · Drop-off</span>
        </div>
        <div className="topbar-spacer" />
        <div className="topbar-user">
          <span>{viewer.devBypass ? 'Local development: sign-in off' : viewer.email}</span>
          {!viewer.devBypass && (
            <form
              action={async () => {
                'use server';
                await signOut({ redirectTo: '/signin' });
              }}
            >
              <button type="submit">Sign out</button>
            </form>
          )}
        </div>
      </header>
      <div className="frame">
        <aside className="sidebar">
          <Nav />
        </aside>
        <main className="main">{children}</main>
      </div>
    </>
  );
}

import { useEffect, useMemo, useState } from 'react';
import { History } from './History';
import { Overview } from './Overview';
import { Review } from './Review';
import { SignIn } from './SignIn';
import { Link, usePath } from './ui';
import { DemoWorkspace, DEMO_SOURCE, getSession, LiveWorkspace, signOut, type Session } from './workspace';

const TITLES: Record<string, string> = { overview: 'Overview', history: 'History', invoice: 'Invoice review' };

/** `npm run build:demo` leaves out the private workspace, which has no database or key on that deployment. */
const DEMO_ONLY = import.meta.env.MODE === 'demo';

export function App() {
  const path = usePath();
  const live = !DEMO_ONLY && (path === '/workspace' || path.startsWith('/workspace/'));
  const base = live ? '/workspace' : '';
  const [, section = '', id] = (live ? path.slice('/workspace'.length) : path).split('/');
  const page = section === '' ? 'overview' : section === 'history' ? 'history' : section === 'invoice' && id ? 'invoice' : 'missing';

  const demo = useMemo(() => new DemoWorkspace(), []);
  const liveWorkspace = useMemo(() => new LiveWorkspace(), []);
  const [session, setSession] = useState<Session | null>(null);
  const [offline, setOffline] = useState(false);
  const refresh = () =>
    getSession().then(
      (s) => { setSession(s); setOffline(false); },
      () => setOffline(true),
    );
  useEffect(() => {
    if (live) void refresh();
  }, [live]);
  useEffect(() => {
    document.title = `${TITLES[page] ?? 'Not found'} · ${live ? 'Private workspace · ' : ''}Invoice Intelligence`;
  }, [page, live]);

  const workspace = live ? liveWorkspace : demo;
  const signedIn = !live || session?.authenticated === true;
  const nav = (href: string, label: string, current: boolean) => (
    <Link href={href} aria-current={current ? 'page' : undefined}>
      {label}
    </Link>
  );

  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <header>
        <div className="wrap bar">
          <Link className="brand" href={base || '/'}>
            <img src="/assets/mark.svg" alt="" width="34" height="34" />
            Invoice Intelligence
          </Link>
          {signedIn && (
            <nav aria-label="Main">
              {nav(base || '/', 'Overview', page === 'overview')}
              {nav(`${base}/history`, 'History', page === 'history')}
            </nav>
          )}
          <div className="bar-end">
            {live ? (
              <>
                {signedIn && (
                  <button className="link" onClick={() => void signOut().finally(refresh)}>Sign out</button>
                )}
                <Link className="link" href="/">Demonstration</Link>
              </>
            ) : !DEMO_ONLY && (
              <Link className="link" href="/workspace">Owner sign-in</Link>
            )}
          </div>
        </div>
      </header>
      <p className={`mode ${live ? 'live' : 'demo'}`}>
        <span className="wrap">
          {live ? (
            <><strong>Private workspace.</strong> Invoices here are stored in the owner’s database.</>
          ) : (
            <>
              <strong>Demonstration mode.</strong> All invoices are synthetic.{' '}
              {DEMO_SOURCE ? `AI results were recorded from ${DEMO_SOURCE.split(':')[1]} and are replayed.` : 'AI extraction is replaced by prepared results.'}{' '}
              Checks and duplicate screening run live in your browser, and nothing you do is sent anywhere.
            </>
          )}
        </span>
      </p>
      <main id="main" className="wrap" tabIndex={-1}>
        {live && offline ? (
          <div className="empty"><h1>The server could not be reached</h1><button className="btn" onClick={() => void refresh()}>Try again</button></div>
        ) : live && !session ? (
          <p className="empty">Loading…</p>
        ) : !signedIn ? (
          <SignIn available={session!.available} onDone={refresh} />
        ) : page === 'overview' ? (
          <Overview key={base} workspace={workspace} base={base} session={live ? session : null} />
        ) : page === 'history' ? (
          <History key={base} workspace={workspace} base={base} />
        ) : page === 'invoice' ? (
          <Review key={path} workspace={workspace} base={base} id={id!} />
        ) : (
          <div className="empty"><h1>Page not found</h1><Link className="btn" href="/">Go to the demonstration</Link></div>
        )}
      </main>
      <footer>
        <div className="wrap">
          <span>Built by <a href="https://michaelsharan.com">Michael Hosein-Sharan</a></span>
          <span>AI reads. Rules check. People approve.</span>
        </div>
      </footer>
    </>
  );
}

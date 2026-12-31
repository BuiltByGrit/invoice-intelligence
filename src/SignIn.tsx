import { useState } from 'react';
import { Link } from './ui';
import { signIn } from './workspace';

export function SignIn({ available, onDone }: { available: boolean; onDone: () => Promise<void> }) {
  const [key, setKey] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (!available) {
    return (
      <div className="empty">
        <h1>The private workspace is not open</h1>
        <p>This deployment runs the public demonstration only.</p>
        <Link className="btn" href="/">Go to the demonstration</Link>
      </div>
    );
  }
  return (
    <form
      className="sign-in"
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        setError('');
        signIn(key).then(onDone, (x: Error) => setError(x.message)).finally(() => setBusy(false));
      }}
    >
      <h1>Owner sign-in</h1>
      <p>Live AI processing is limited to the owner.</p>
      <label>
        Access key
        <input type="password" autoComplete="current-password" required value={key} onChange={(e) => setKey(e.target.value)} />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
    </form>
  );
}

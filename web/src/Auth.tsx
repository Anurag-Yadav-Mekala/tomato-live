import { useState } from 'react';
import type { FormEvent } from 'react';
import { api } from './api';
import { Map } from './Map';
import type { Point, Session } from './types';
import { ErrorText, useAction } from './ui';

export function Auth({ onSignIn }: { onSignIn: (s: Session) => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [role, setRole] = useState<'customer' | 'restaurant' | 'rider'>('customer');
  const [location, setLocation] = useState<Point>();
  const { busy, error, run } = useAction();
  const needsAddress = mode === 'register' && role !== 'rider';

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    void run(async () => {
      if (mode === 'login') {
        onSignIn(await api('POST', '/auth/login', { email: form.email, password: form.password }));
        return;
      }
      if (needsAddress && !location) throw new Error('Click the map to set the address');
      onSignIn(
        await api('POST', '/auth/register', {
          role, name: form.name, email: form.email, password: form.password,
          ...(needsAddress && { address: form.address, location }),
        }),
      );
    });
  };

  return (
    <main className="narrow">
      <h1>🍅 Tomato Live</h1>
      <div className="tabs">
        <button type="button" aria-pressed={mode === 'login'} onClick={() => setMode('login')}>Sign in</button>
        <button type="button" aria-pressed={mode === 'register'} onClick={() => setMode('register')}>Create account</button>
      </div>
      <form className="card stack" onSubmit={submit}>
        {mode === 'register' && (
          <>
            <label>
              I am a
              <select value={role} onChange={(e) => setRole(e.target.value as typeof role)}>
                <option value="customer">Customer</option>
                <option value="restaurant">Restaurant</option>
                <option value="rider">Rider</option>
              </select>
            </label>
            <label>Name<input name="name" required maxLength={120} autoComplete="name" /></label>
          </>
        )}
        <label>Email<input name="email" type="email" required autoComplete="email" /></label>
        <label>
          Password
          <input name="password" type="password" required minLength={mode === 'register' ? 8 : 1}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
        </label>
        {needsAddress && (
          <>
            <label>Address<input name="address" required maxLength={255} autoComplete="street-address" /></label>
            <p className="hint">{location ? 'Location set. Click again to move it.' : 'Click the map to set the exact location.'}</p>
            <Map onPick={setLocation} markers={location ? [{ id: 'me', at: location, icon: '📍', label: 'Your location' }] : []} />
          </>
        )}
        <ErrorText>{error}</ErrorText>
        <button className="primary" disabled={busy}>{mode === 'login' ? 'Sign in' : 'Create account'}</button>
      </form>
    </main>
  );
}

import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Admin } from './Admin';
import { Auth } from './Auth';
import { Customer } from './Customer';
import { Restaurant } from './Restaurant';
import { Rider } from './Rider';
import { loadSession, saveSession } from './api';
import type { Session } from './types';
import './styles.css';

function App() {
  const [session, setSession] = useState(loadSession);
  const change = (s: Session | null) => {
    saveSession(s);
    setSession(s);
  };
  if (!session) return <Auth onSignIn={change} />;
  const { user } = session;
  return (
    <>
      <header>
        <strong>🍅 Tomato Live</strong>
        <span className="muted">{user.name} · {user.role}</span>
        <button onClick={() => change(null)}>Sign out</button>
      </header>
      <main>
        {user.role === 'customer' && <Customer />}
        {user.role === 'restaurant' && <Restaurant user={user} />}
        {user.role === 'rider' && <Rider user={user} />}
        {user.role === 'admin' && <Admin />}
      </main>
    </>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);

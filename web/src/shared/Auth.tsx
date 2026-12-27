import { Bike, ChartNoAxesCombined, ChefHat, Clock3, Eye, EyeOff, Layers, ListOrdered, MapPinned, Radar, Store, Timer } from 'lucide-react';
import { useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { ApiError, api, portals, saveSession } from './api';
import { Brand } from './Brand';
import { LocationPicker } from './Map';
import { Link, navigate } from './router';
import type { Point, Role, Session } from './types';
import { ErrorText, Field, Submit, useAction } from './ui';

const roleName: Record<Role, string> = { customer: 'customer', restaurant: 'restaurant', rider: 'rider', admin: 'admin' };

const pages: Record<Role, { brand?: string; headline: string; text: string; signIn: string; signUp?: string; art: ReactNode }> = {
  customer: {
    headline: 'Good food, on its way',
    text: 'Order from kitchens nearby and watch your rider on the map until they reach your door.',
    signIn: 'Sign in to order', signUp: 'Create your account',
    art: <div className="auth-photos">{['dosa', 'margherita', 'butter-chicken'].map((p) => <img key={p} src={`/food/${p}.jpg`} alt="" />)}</div>,
  },
  restaurant: {
    brand: 'Partner', headline: 'Run your kitchen from one screen',
    text: 'New orders arrive the moment they are paid. Riders are found when the food is ready.',
    signIn: 'Sign in to your restaurant', signUp: 'Register your restaurant',
    art: <Points items={[[ListOrdered, 'A live board for every order'], [Clock3, 'Preparation timers'], [Store, 'Your menu, prices and opening hours']]} />,
  },
  rider: {
    brand: 'Rider', headline: 'Ride when it suits you',
    text: 'Go online, accept an offer within 30 seconds and follow your stops on the map.',
    signIn: 'Sign in to ride', signUp: 'Join as a rider',
    art: <Points items={[[Bike, 'Offers from restaurants near you'], [Layers, 'Shared trips when two orders fit'], [MapPinned, 'Your next stop, always on the map']]} />,
  },
  admin: {
    brand: 'Operations', headline: 'Everything that is moving, in one place',
    text: 'For the operations team. Accounts are created by the server, so there is no registration here.',
    signIn: 'Operations sign-in',
    art: <Points items={[[Radar, 'Live orders, riders and restaurants'], [Timer, 'Dispatch and delay reports'], [ChartNoAxesCombined, 'System performance']]} />,
  },
};

function Points({ items }: { items: [typeof ChefHat, string][] }) {
  return <ul className="auth-steps">{items.map(([Icon, text]) => <li key={text}><span><Icon /></span>{text}</li>)}</ul>;
}

function Password({ autoComplete }: { autoComplete: string }) {
  const [shown, setShown] = useState(false);
  return (
    <Field label="Password" hint={autoComplete === 'new-password' ? 'At least 8 characters' : undefined}>
      {(id) => (
        <span className="password">
          <input id={id} name="password" type={shown ? 'text' : 'password'} required minLength={autoComplete === 'new-password' ? 8 : 1} autoComplete={autoComplete} />
          <button type="button" className="icon-btn" aria-label={shown ? 'Hide password' : 'Show password'} onClick={() => setShown(!shown)}>{shown ? <EyeOff /> : <Eye />}</button>
        </span>
      )}
    </Field>
  );
}

/** Where to go after signing in: the page that asked for it, or the role's home. */
function finish(role: Role, session: Session) {
  const next = new URLSearchParams(location.search).get('next');
  saveSession(session, role);
  // Only our own pages: "//other.site" would leave the site.
  navigate(next && /^\/(?!\/)/.test(next) ? next : portals[role].home, true);
}

export function AuthPage({ role, mode }: { role: Role; mode: 'login' | 'register' }) {
  const page = pages[role];
  const portal = portals[role];
  const others = (Object.keys(portals) as Role[]).filter((r) => r !== role);
  return (
    <div className="auth">
      <aside className={`auth-side ${role}`}>
        <Brand to={role === 'customer' ? '/' : portal.login} name={page.brand} />
        <div className="stack"><h1>{page.headline}</h1><p>{page.text}</p></div>
        {page.art}
      </aside>
      <main className="auth-main">
        <div className="auth-form">
          <h2>{mode === 'login' ? page.signIn : page.signUp}</h2>
          {mode === 'login' ? <Login role={role} /> : <Register role={role} />}
          {portal.register && (
            <p className="muted">
              {mode === 'login' ? 'New here? ' : 'Already have an account? '}
              <Link to={(mode === 'login' ? portal.register : portal.login) + location.search}>{mode === 'login' ? page.signUp : 'Sign in'}</Link>
            </p>
          )}
          <nav className="auth-other" aria-label="Other sign-in pages">
            {others.map((r) => <Link key={r} to={portals[r].login}>{{ customer: 'Order food', restaurant: 'Restaurant partners', rider: 'Riders', admin: 'Operations' }[r]}</Link>)}
          </nav>
        </div>
      </main>
    </div>
  );
}

function Login({ role }: { role: Role }) {
  const { busy, error, run } = useAction();
  const [other, setOther] = useState<Role>();
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = Object.fromEntries(new FormData(e.currentTarget));
    setOther(undefined);
    void run(async () => {
      try {
        finish(role, await api<Session>('POST', '/auth/login', { ...form, role }));
      } catch (err) {
        if (err instanceof ApiError && err.code === 'WRONG_ROLE') setOther((err.details as { role: Role }).role);
        else throw err;
      }
    });
  };
  return (
    <form className="stack" onSubmit={submit}>
      <Field label="Email" name="email" type="email" required autoComplete="email" autoFocus />
      <Password autoComplete="current-password" />
      <ErrorText>{error}</ErrorText>
      {other && (
        <p className="notice" role="alert">
          <span>This is {other === 'admin' ? 'an' : 'a'} {roleName[other]} account. <Link to={portals[other].login}>Go to the {roleName[other]} sign-in page</Link></span>
        </p>
      )}
      <Submit busy={busy} className="wide">Sign in</Submit>
    </form>
  );
}

function Register({ role }: { role: Role }) {
  const { busy, error, run } = useAction();
  const [place, setPlace] = useState<Point>();
  const [vehicle, setVehicle] = useState('scooter');
  const [problem, setProblem] = useState<string>();
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const { cuisines, prep_minutes, ...form } = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    if (role !== 'rider' && !place) return setProblem('Click the map to show where you are');
    setProblem(undefined);
    void run(async () => {
      const body = {
        ...form, role, ...(place && { location: place }),
        ...(role === 'restaurant' && {
          cuisines: (cuisines ?? '').split(',').map((c) => c.trim()).filter(Boolean), prep_minutes: Number(prep_minutes),
        }),
      };
      finish(role, await api<Session>('POST', '/auth/register', body));
    });
  };
  return (
    <form className="stack" onSubmit={submit}>
      {role === 'restaurant' ? (
        <div className="two">
          <Field label="Restaurant name" name="name" required maxLength={120} />
          <Field label="Owner's name" name="owner_name" required maxLength={120} autoComplete="name" />
        </div>
      ) : <Field label="Full name" name="name" required maxLength={120} autoComplete="name" />}
      <div className="two">
        <Field label="Phone number" name="phone" type="tel" required placeholder="+91 98765 43210" pattern="\+?[0-9][0-9 \-]{7,17}" title="A phone number, such as +91 98765 43210" autoComplete="tel" />
        <Field label="Email" name="email" type="email" required autoComplete="email" />
      </div>
      <Password autoComplete="new-password" />
      {role === 'rider' && (
        <div className="two">
          <Field label="Vehicle">
            {(id) => (
              <select id={id} name="vehicle_type" value={vehicle} onChange={(e) => setVehicle(e.target.value)}>
                <option value="scooter">Scooter</option><option value="motorcycle">Motorcycle</option><option value="bicycle">Bicycle</option>
              </select>
            )}
          </Field>
          {vehicle !== 'bicycle' && <Field label="Vehicle number" name="vehicle_number" required placeholder="KA 01 AB 1234" minLength={4} maxLength={19} />}
        </div>
      )}
      {role === 'restaurant' && (
        <div className="two">
          <Field label="Cuisines" name="cuisines" required placeholder="South Indian, Breakfast" hint="Up to 5, separated by commas" />
          <Field label="Usual cooking time (minutes)" name="prep_minutes" type="number" required min={1} max={120} defaultValue={15} />
        </div>
      )}
      {role !== 'rider' && (
        <>
          <Field label={role === 'customer' ? 'Delivery address' : 'Restaurant address'} name="address" required maxLength={255} autoComplete="street-address" />
          <LocationPicker value={place} onChange={setPlace} />
        </>
      )}
      <ErrorText>{problem ?? error}</ErrorText>
      <Submit busy={busy} className="wide">Create account</Submit>
    </form>
  );
}

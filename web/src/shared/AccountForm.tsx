import type { FormEvent } from 'react';
import { api, loadSession, saveSession } from './api';
import type { User } from './types';
import { ErrorText, Field, Submit, toast, useAction } from './ui';

/** Name and phone number, for customers and riders. The email is the sign-in name, so it stays. */
export function AccountForm({ user }: { user: User }) {
  const { busy, error, run } = useAction();
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const { name, phone } = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    void run(async () => {
      const changed = await api<User>('PATCH', '/auth/me', { name, ...(phone && { phone }) });
      const session = loadSession();
      if (session) saveSession({ ...session, user: changed });
      toast('Your details are saved', 'good');
    });
  };
  return (
    <form className="card stack" onSubmit={submit}>
      <h2>Your details</h2>
      <div className="two">
        <Field label="Full name" name="name" required maxLength={120} defaultValue={user.name} autoComplete="name" />
        <Field label="Phone number" name="phone" type="tel" defaultValue={user.phone ?? ''} pattern="\+?[0-9][0-9 \-]{7,17}" title="A phone number, such as +91 98765 43210" autoComplete="tel" />
      </div>
      <p className="muted">You sign in with {user.email}.</p>
      <ErrorText>{error}</ErrorText>
      <div><Submit busy={busy}>Save details</Submit></div>
    </form>
  );
}

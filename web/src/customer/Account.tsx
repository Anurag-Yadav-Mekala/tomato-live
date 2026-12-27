import { LogOut, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { api, saveSession } from '../shared/api';
import { AccountForm } from '../shared/AccountForm';
import type { User } from '../shared/types';
import { ConfirmButton, Empty, Skeleton } from '../shared/ui';
import { AddAddress, useAddresses } from './addresses';

export function AccountPage({ user }: { user: User }) {
  const { list, reload } = useAddresses();
  const [adding, setAdding] = useState(false);
  return (
    <div className="narrow">
      <h1>Your account</h1>
      <AccountForm user={user} />
      <section className="card stack">
        <div className="row"><h2>Saved addresses</h2><button className="btn small" onClick={() => setAdding(true)}><Plus />Add</button></div>
        {!list && <Skeleton rows={1} height={60} />}
        {list?.length === 0 && <Empty title="No saved addresses">Add one to order.</Empty>}
        {list?.map((a) => (
          <div key={a.id} className="row">
            <span><strong>{a.label}</strong><br /><span className="muted">{a.address}</span></span>
            <ConfirmButton className="icon-btn" label={`Remove ${a.label}`} title={`Remove ${a.label}?`} text={a.address} action="Remove address"
              onConfirm={async () => { await api('DELETE', `/addresses/${a.id}`); await reload(); }}><Trash2 /></ConfirmButton>
          </div>
        ))}
      </section>
      <button className="btn" onClick={() => saveSession(null)}><LogOut />Sign out</button>
      {adding && <AddAddress onClose={() => setAdding(false)} />}
    </div>
  );
}

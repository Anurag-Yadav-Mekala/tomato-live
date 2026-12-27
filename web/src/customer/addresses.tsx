import { Check, ChevronDown, MapPin, Plus } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { api } from '../shared/api';
import { LocationPicker } from '../shared/Map';
import type { Address, Point, User } from '../shared/types';
import { ErrorText, Field, Modal, Submit, useAction } from '../shared/ui';

type Addresses = {
  list: Address[] | undefined;
  chosen: Address | undefined;
  choose: (id: string) => void;
  reload: () => Promise<void>;
};
const Context = createContext<Addresses>({ list: undefined, chosen: undefined, choose: () => {}, reload: async () => {} });
export const useAddresses = () => useContext(Context);

export function AddressProvider({ user, children }: { user?: User; children: ReactNode }) {
  const key = `tomato-address-${user?.id}`;
  const [list, setList] = useState<Address[]>();
  const [id, setId] = useState(() => localStorage.getItem(key));
  const reload = useCallback(async () => {
    if (user) setList((await api<{ addresses: Address[] }>('GET', '/addresses')).addresses);
  }, [user]);
  useEffect(() => { reload().catch(() => setList([])); }, [reload]);
  const value = useMemo(() => ({
    list,
    chosen: list?.find((a) => a.id === id) ?? list?.[0],
    choose: (next: string) => { localStorage.setItem(key, next); setId(next); },
    reload,
  }), [list, id, key, reload]);
  return <Context value={value}>{children}</Context>;
}

export function AddAddress({ onClose }: { onClose: () => void }) {
  const { reload, choose } = useAddresses();
  const [place, setPlace] = useState<Point>();
  const [problem, setProblem] = useState<string>();
  const { busy, error, run } = useAction();
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    e.stopPropagation(); // this form can be open on top of the checkout
    if (!place) return setProblem('Click the map to show where it is');
    setProblem(undefined);
    const form = Object.fromEntries(new FormData(e.currentTarget));
    void run(async () => {
      const added = await api<Address>('POST', '/addresses', { ...form, location: place });
      await reload();
      choose(added.id);
      onClose();
    });
  };
  return (
    <Modal title="Add an address" onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <Field label="Name" name="label" required maxLength={40} placeholder="Home, Work, Mum's place" />
        <Field label="Address" name="address" required maxLength={255} autoComplete="street-address" placeholder="Flat, building, street and area" />
        <LocationPicker value={place} onChange={setPlace} />
        <ErrorText>{problem ?? error}</ErrorText>
        <Submit busy={busy} className="wide">Save address</Submit>
      </form>
    </Modal>
  );
}

/** The delivery address in the header. */
export function AddressMenu() {
  const { list, chosen, choose } = useAddresses();
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    addEventListener('mousedown', close);
    addEventListener('keydown', close);
    return () => { removeEventListener('mousedown', close); removeEventListener('keydown', close); };
  }, [open]);
  if (!list) return null;
  return (
    <div className="popover-box address-menu" ref={box}>
      <button className="address-button" aria-expanded={open} onClick={() => (chosen ? setOpen(!open) : setAdding(true))}>
        <MapPin />
        {chosen ? <span><strong>{chosen.label}</strong><small>{chosen.address}</small></span> : <span><strong>Add an address</strong></span>}
        <ChevronDown />
      </button>
      {open && (
        <div className="popover left">
          {list.map((a) => (
            <button key={a.id} onClick={() => { choose(a.id); setOpen(false); }}>
              <span className="grow"><strong>{a.label}</strong><br /><small className="muted">{a.address}</small></span>
              {a.id === chosen?.id && <Check aria-label="Chosen" />}
            </button>
          ))}
          <button onClick={() => { setOpen(false); setAdding(true); }}><Plus /><strong>Add an address</strong></button>
        </div>
      )}
      {adding && <AddAddress onClose={() => setAdding(false)} />}
    </div>
  );
}

import { Pencil, Plus, Search, SearchX, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { api } from '../shared/api';
import { PhotoPicker } from '../shared/PhotoPicker';
import type { MenuItem } from '../shared/types';
import { ConfirmButton, Empty, ErrorText, Field, Modal, Photo, Skeleton, Submit, Switch, VegMark, groupBy, rupees, toast, useAction, usePolling } from '../shared/ui';

export function MenuPage({ id }: { id: string }) {
  const path = `/restaurants/${id}/menu`;
  const { data, error, reload } = usePolling(() => api<{ items: MenuItem[] }>('GET', path), 60_000);
  const [editing, setEditing] = useState<MenuItem | 'new'>();
  const [text, setText] = useState('');
  const change = useAction();
  const sections = useMemo(
    () => groupBy((data?.items ?? []).filter((i) => i.name.toLowerCase().includes(text.trim().toLowerCase())), (i) => i.category),
    [data, text],
  );
  const soldOut = data?.items.filter((i) => !i.is_available).length ?? 0;
  return (
    <>
      <div className="toolbar">
        <div className="search"><Search /><input type="search" aria-label="Search your menu" placeholder="Search your menu" value={text} onChange={(e) => setText(e.target.value)} /></div>
        {data && <span className="muted">{data.items.length} dishes{soldOut > 0 && `, ${soldOut} sold out`}</span>}
        <button className="btn primary small add-dish" onClick={() => setEditing('new')}><Plus />Add a dish</button>
      </div>
      <ErrorText>{error ?? change.error}</ErrorText>
      {!data && !error && <Skeleton rows={5} height={70} />}
      {data?.items.length === 0 && <Empty title="Your menu is empty">Add your first dish so customers can find you.</Empty>}
      {data && data.items.length > 0 && sections.length === 0 && <Empty icon={SearchX} title="No dish matches" />}
      {sections.map(([name, items]) => (
        <section key={name} className="card menu-card">
          <h2>{name}</h2>
          {items.map((i) => (
            <div key={i.id} className={i.is_available ? 'menu-row' : 'menu-row out'}>
              <span className="menu-photo"><Photo name={i.image} /></span>
              <span className="grow"><span className="row start"><VegMark veg={i.is_veg} /><strong>{i.name}</strong></span><span className="muted">{rupees(i.price)}{!i.is_available && ' · Sold out'}</span></span>
              <Switch checked={i.is_available} disabled={change.busy} label={`${i.name} is available`}
                onChange={(is_available) => change.run(async () => { await api('PATCH', `${path}/${i.id}`, { is_available }); await reload(); })} />
              <button className="icon-btn" aria-label={`Edit ${i.name}`} onClick={() => setEditing(i)}><Pencil /></button>
              <ConfirmButton className="icon-btn" label={`Remove ${i.name}`} title={`Remove ${i.name}?`} action="Remove dish" text="It leaves your menu for good. If it is only sold out, use the switch instead."
                onConfirm={async () => { await api('DELETE', `${path}/${i.id}`); await reload(); }}><Trash2 /></ConfirmButton>
            </div>
          ))}
        </section>
      ))}
      {editing && (
        <DishForm path={path} item={editing === 'new' ? undefined : editing} categories={[...new Set(data?.items.map((i) => i.category))]}
          onClose={() => setEditing(undefined)} onSaved={async () => { setEditing(undefined); await reload(); toast('Your menu is updated', 'good'); }} />
      )}
    </>
  );
}

function DishForm({ path, item, categories, onClose, onSaved }: { path: string; item?: MenuItem; categories: string[]; onClose: () => void; onSaved: () => Promise<void> }) {
  const { busy, error, run } = useAction();
  const [image, setImage] = useState(item?.image ?? null);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    const body = {
      name: form.name, category: form.category, description: form.description?.trim() || null, image,
      price: Math.round(Number(form.price) * 100), // the server counts in paise
      is_veg: form.veg === '' ? null : form.veg === 'yes',
    };
    void run(async () => { await (item ? api('PATCH', `${path}/${item.id}`, body) : api('POST', path, body)); await onSaved(); });
  };
  return (
    <Modal wide title={item ? `Edit ${item.name}` : 'Add a dish'} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <div className="two">
          <Field label="Name" name="name" required maxLength={120} defaultValue={item?.name} />
          <Field label="Price (₹)" name="price" type="number" required min={1} max={100000} step={0.01} inputMode="decimal" defaultValue={item && item.price / 100} />
          <Field label="Section" name="category" required maxLength={60} list="categories" defaultValue={item?.category ?? categories[0] ?? ''} placeholder="Starters" />
          <Field label="Type">
            {(id) => <select id={id} name="veg" defaultValue={item?.is_veg == null ? '' : item.is_veg ? 'yes' : 'no'}><option value="">Not stated</option><option value="yes">Vegetarian</option><option value="no">Not vegetarian</option></select>}
          </Field>
        </div>
        <datalist id="categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
        <Field label="Description">{(id) => <textarea id={id} name="description" rows={2} maxLength={500} defaultValue={item?.description ?? ''} />}</Field>
        <PhotoPicker value={image} onChange={setImage} />
        <ErrorText>{error}</ErrorText>
        <div className="buttons end"><button type="button" className="btn" onClick={onClose}>Go back</button><Submit busy={busy}>{item ? 'Save dish' : 'Add dish'}</Submit></div>
      </form>
    </Modal>
  );
}

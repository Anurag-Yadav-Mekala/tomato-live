import { useState } from 'react';
import type { FormEvent } from 'react';
import { api, loadSession, saveSession } from '../shared/api';
import { LocationPicker } from '../shared/Map';
import { PhotoPicker } from '../shared/PhotoPicker';
import type { RestaurantProfile } from '../shared/types';
import { ErrorText, Field, Submit, toast, useAction } from '../shared/ui';

export function ProfilePage({ profile, onSaved }: { profile: RestaurantProfile; onSaved: () => Promise<void> }) {
  const { busy, error, run } = useAction();
  const [place, setPlace] = useState(profile.location);
  const [image, setImage] = useState(profile.image);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const { cuisines, prep_minutes, description, ...form } = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    void run(async () => {
      const saved = await api<RestaurantProfile>('PATCH', `/restaurants/${profile.id}`, {
        ...form, image, location: place, description: description?.trim() || null, prep_minutes: Number(prep_minutes),
        cuisines: (cuisines ?? '').split(',').map((c) => c.trim()).filter(Boolean),
      });
      const session = loadSession();
      if (session) saveSession({ ...session, user: { ...session.user, name: saved.name, phone: saved.phone } });
      await onSaved();
      toast('Your profile is saved', 'good');
    });
  };
  return (
    <form className="card stack profile" onSubmit={submit}>
      <div className="two">
        <Field label="Restaurant name" name="name" required maxLength={120} defaultValue={profile.name} />
        <Field label="Owner's name" name="owner_name" required maxLength={120} defaultValue={profile.owner_name ?? ''} />
        <Field label="Phone number" name="phone" type="tel" required defaultValue={profile.phone ?? ''} pattern="\+?[0-9][0-9 \-]{7,17}" title="A phone number, such as +91 98765 43210" />
        <Field label="Usual cooking time (minutes)" name="prep_minutes" type="number" required min={1} max={120} defaultValue={profile.prep_minutes} hint="Sets your timers and the time customers are promised" />
      </div>
      <Field label="Cuisines" name="cuisines" required defaultValue={profile.cuisines.join(', ')} hint="Up to 5, separated by commas" />
      <Field label="Description">{(id) => <textarea id={id} name="description" rows={2} maxLength={500} defaultValue={profile.description ?? ''} />}</Field>
      <PhotoPicker value={image} onChange={setImage} />
      <Field label="Address" name="address" required maxLength={255} defaultValue={profile.address} />
      <LocationPicker value={place} onChange={setPlace} />
      <ErrorText>{error}</ErrorText>
      <div><Submit busy={busy}>Save profile</Submit></div>
    </form>
  );
}

import { useEffect, useState } from 'react';
import { api } from './api';

/** Chooses from the photos that come with the app. */
export function PhotoPicker({ value, onChange }: { value: string | null; onChange: (name: string | null) => void }) {
  const [photos, setPhotos] = useState<string[]>([]);
  useEffect(() => { api<{ photos: string[] }>('GET', '/restaurants/photos').then((r) => setPhotos(r.photos), () => {}); }, []);
  return (
    <fieldset className="photo-picker">
      <legend>Photo</legend>
      <div>
        <button type="button" aria-pressed={value === null} onClick={() => onChange(null)}>None</button>
        {photos.map((p) => (
          <button key={p} type="button" aria-pressed={value === p} aria-label={p.replaceAll('-', ' ')} title={p.replaceAll('-', ' ')} onClick={() => onChange(p)}>
            <img src={`/food/${p}.jpg`} alt="" loading="lazy" />
          </button>
        ))}
      </div>
    </fieldset>
  );
}

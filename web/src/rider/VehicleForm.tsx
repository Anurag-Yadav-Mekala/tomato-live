import { Minus, Plus } from 'lucide-react';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { api } from '../shared/api';
import type { Rider } from '../shared/types';
import { ErrorText, Field, Submit, toast, useAction } from '../shared/ui';

export function VehicleForm({ rider, onSaved }: { rider: Rider; onSaved: () => Promise<void> }) {
  const { busy, error, run } = useAction();
  const [vehicle, setVehicle] = useState<string>(rider.vehicle_type ?? 'scooter');
  const [capacity, setCapacity] = useState(rider.capacity);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const number = new FormData(e.currentTarget).get('vehicle_number');
    void run(async () => {
      await api('PATCH', `/riders/${rider.id}`, { vehicle_type: vehicle, vehicle_number: vehicle === 'bicycle' ? null : number, capacity });
      await onSaved();
      toast('Your vehicle details are saved', 'good');
    });
  };
  return (
    <form className="card stack" onSubmit={submit}>
      <h2>Vehicle and capacity</h2>
      <div className="two">
        <Field label="Vehicle">
          {(id) => <select id={id} value={vehicle} onChange={(e) => setVehicle(e.target.value)}><option value="scooter">Scooter</option><option value="motorcycle">Motorcycle</option><option value="bicycle">Bicycle</option></select>}
        </Field>
        {vehicle !== 'bicycle' && <Field label="Vehicle number" name="vehicle_number" required minLength={4} maxLength={19} defaultValue={rider.vehicle_number ?? ''} placeholder="KA 01 AB 1234" />}
      </div>
      <div className="row">
        <span><strong>Orders at the same time</strong><br /><span className="muted">You get no offers beyond this number.</span></span>
        <span className="stepper">
          <button type="button" aria-label="Carry fewer orders" disabled={capacity <= 1} onClick={() => setCapacity(capacity - 1)}><Minus /></button>
          <output>{capacity}</output>
          <button type="button" aria-label="Carry more orders" disabled={capacity >= 5} onClick={() => setCapacity(capacity + 1)}><Plus /></button>
        </span>
      </div>
      <ErrorText>{error}</ErrorText>
      <div><Submit busy={busy}>Save</Submit></div>
    </form>
  );
}

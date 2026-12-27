import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Bike, CookingPot, House, LocateFixed, MapPin } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import type { Point } from './types';
import { toast } from './ui';

const icons = { rider: Bike, restaurant: CookingPot, home: House, pin: MapPin };
export type Marker = { id: string; at: Point; kind: keyof typeof icons; label: string; faded?: boolean };

/** An OpenStreetMap map. It fits the markers once, and again when a marker is added or removed. */
export function Map({ markers, line, centre, onPick, className = '', bottomSpace = 0, onSelect }: {
  markers: Marker[]; line?: Point[]; centre?: Point; onPick?: (p: Point) => void; className?: string;
  /** Pixels at the bottom covered by something else. */
  bottomSpace?: number;
  onSelect?: (id: string) => void;
}) {
  const element = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map>(null);
  const drawn = useRef(new globalThis.Map<string, L.Marker>());
  const path = useRef<L.Polyline>(null);
  const handlers = useRef({ onPick, onSelect });
  handlers.current = { onPick, onSelect };

  useEffect(() => {
    const instance = L.map(element.current!, { zoomControl: false }).setView(centre ?? { lat: 12.9716, lng: 77.6046 }, 14);
    L.control.zoom({ position: 'topright' }).addTo(instance);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(instance);
    instance.on('click', (e) =>
      handlers.current.onPick?.({ lat: Number(e.latlng.lat.toFixed(6)), lng: Number(e.latlng.wrap().lng.toFixed(6)) }),
    );
    // Dialogs and changing layouts give the map its size after it was created.
    const resize = new ResizeObserver(() => instance.invalidateSize());
    resize.observe(element.current!);
    map.current = instance;
    return () => {
      resize.disconnect();
      instance.remove();
      drawn.current.clear();
      path.current = null;
    };
    // The map is created once; later changes go through the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let changed = false;
    for (const [id, marker] of drawn.current) {
      if (markers.some((m) => m.id === id)) continue;
      marker.remove();
      drawn.current.delete(id);
      changed = true;
    }
    for (const m of markers) {
      let marker = drawn.current.get(m.id);
      if (marker) marker.setLatLng(m.at);
      else {
        const box = document.createElement('span');
        const Icon = icons[m.kind];
        createRoot(box).render(<Icon />);
        const icon = L.divIcon({ className: `map-marker ${m.kind}`, html: box, iconSize: [36, 36] });
        marker = L.marker(m.at, { icon, title: m.label, alt: m.label }).addTo(map.current!);
        marker.on('click', () => handlers.current.onSelect?.(m.id));
        drawn.current.set(m.id, marker);
        changed = true;
      }
      marker.getElement()?.classList.toggle('faded', Boolean(m.faded));
    }
    if (changed && markers.length > 0) {
      map.current!.fitBounds(L.latLngBounds(markers.map((m) => m.at)), {
        paddingTopLeft: [48, 56], paddingBottomRight: [48, 48 + bottomSpace], maxZoom: 15, animate: false,
      });
    }
  }, [markers, bottomSpace]);

  useEffect(() => {
    path.current?.remove();
    path.current = line && line.length > 1 ? L.polyline(line, { color: '#c8281e', weight: 4, opacity: 0.75, dashArray: '2 9' }).addTo(map.current!) : null;
  }, [line]);

  return <div ref={element} className={`map ${onPick ? 'pickable' : ''} ${className}`} />;
}

/** Chooses a point by clicking the map or from the device's own position. */
export function LocationPicker({ value, onChange }: { value?: Point; onChange: (p: Point) => void }) {
  const locate = () =>
    navigator.geolocation.getCurrentPosition(
      (p) => onChange({ lat: Number(p.coords.latitude.toFixed(6)), lng: Number(p.coords.longitude.toFixed(6)) }),
      () => toast('Your device did not share its location. Click the map instead', 'bad'),
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  return (
    <div className="location-picker">
      <Map centre={value} markers={value ? [{ id: 'pin', at: value, kind: 'pin', label: 'Chosen place' }] : []} onPick={onChange} />
      <div className="row">
        <small className={value ? 'muted' : ''}>{value ? 'Pin placed. Click the map to move it.' : 'Click the map to place the pin.'}</small>
        <button type="button" className="btn small" onClick={locate}><LocateFixed />Use my location</button>
      </div>
    </div>
  );
}

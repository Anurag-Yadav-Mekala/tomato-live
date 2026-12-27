import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useEffect, useRef } from 'react';
import type { Point } from './types';

export type Marker = { id: string; at: Point; icon: string; label: string; faded?: boolean };

/** A small OpenStreetMap map. It fits the markers once, and again when a marker is added or removed. */
export function Map({ markers, centre, onPick }: { markers: Marker[]; centre?: Point; onPick?: (p: Point) => void }) {
  const element = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map>(null);
  const drawn = useRef(new globalThis.Map<string, L.Marker>());
  const pick = useRef(onPick);
  pick.current = onPick;

  useEffect(() => {
    const start = centre ?? { lat: 12.9716, lng: 77.5946 };
    const instance = L.map(element.current!, { zoomControl: false }).setView(start, 13);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(instance);
    instance.on('click', (e) =>
      pick.current?.({ lat: Number(e.latlng.lat.toFixed(6)), lng: Number(e.latlng.wrap().lng.toFixed(6)) }),
    );
    map.current = instance;
    return () => {
      instance.remove();
      drawn.current.clear();
    };
    // The map is created once; later changes go through the effect below.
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
      const span = document.createElement('span');
      span.textContent = m.icon;
      if (m.faded) span.className = 'faded';
      const icon = L.divIcon({ className: 'map-marker', html: span, iconSize: [32, 32] });
      const existing = drawn.current.get(m.id);
      if (existing) existing.setLatLng(m.at).setIcon(icon);
      else {
        drawn.current.set(m.id, L.marker(m.at, { icon, title: m.label, alt: m.label }).addTo(map.current!));
        changed = true;
      }
    }
    if (changed && markers.length > 0) {
      map.current!.fitBounds(L.latLngBounds(markers.map((m) => m.at)), { padding: [40, 40], maxZoom: 15, animate: false });
    }
  }, [markers]);

  return <div ref={element} className={onPick ? 'map pickable' : 'map'} />;
}

import type { ReactNode } from 'react';

export const Stat = ({ label, value, note, alert }: { label: string; value: ReactNode; note?: ReactNode; alert?: boolean }) => (
  <div className={alert ? 'stat alert' : 'stat'}><span>{label}</span><strong>{value}</strong>{note && <small>{note}</small>}</div>
);

/** Horizontal bars with their numbers, longest first. */
export function BarList({ items }: { items: [label: string, value: number][] }) {
  const most = Math.max(...items.map(([, n]) => n));
  return (
    <dl className="bar-list">
      {items.map(([label, n]) => <div key={label}><dt>{label}</dt><dd>{n > 0 && <i style={{ width: `${(n / most) * 85}%` }} />}<span>{n}</span></dd></div>)}
    </dl>
  );
}

import { useState } from 'react';
import { clock } from '../shared/ui';

/** One column for each hour. Point at a column, or open the table, for the exact numbers. */
export function HourChart({ title, hours, format }: { title: string; hours: { start: string; value: number | null }[]; format: (n: number) => string }) {
  const [active, setActive] = useState<number>();
  const most = Math.max(...hours.map((h) => h.value ?? 0));
  const shown = active === undefined ? undefined : hours[active];
  const text = (h: { value: number | null }) => (h.value === null ? 'no data' : format(h.value));
  return (
    <section className="card hour-chart">
      <div className="row"><h2>{title}</h2><span className="muted" aria-live="polite">{shown ? <><strong>{text(shown)}</strong> from {clock(shown.start)}</> : most > 0 ? `Highest: ${format(most)}` : ''}</span></div>
      {most === 0 ? <p className="muted chart-empty">Nothing in the last 24 hours.</p> : (
        <div className="columns" aria-hidden onPointerLeave={() => setActive(undefined)}>
          {hours.map((h, i) => (
            <span key={h.start} className={active === i ? 'active' : undefined} onPointerEnter={() => setActive(i)}>
              {h.value ? <i style={{ height: `${Math.max(2, (h.value / most) * 100)}%` }} /> : null}
            </span>
          ))}
        </div>
      )}
      {most > 0 && <div className="row axis muted"><span>{clock(hours[0]!.start)}</span><span>{clock(hours[12]!.start)}</span><span>Now</span></div>}
      <details><summary>Show as a table</summary>
        <table><thead><tr><th>Hour from</th><th className="number">{title}</th></tr></thead>
          <tbody>{hours.map((h) => <tr key={h.start}><td>{clock(h.start)}</td><td className="number">{text(h)}</td></tr>)}</tbody></table>
      </details>
    </section>
  );
}

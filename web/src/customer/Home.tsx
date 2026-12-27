import { Clock3, Leaf, Search, SearchX, Timer, X } from 'lucide-react';
import { useDeferredValue, useMemo, useState } from 'react';
import { api } from '../shared/api';
import { Link } from '../shared/router';
import type { Restaurant } from '../shared/types';
import { Empty, ErrorText, Photo, Skeleton, plural, rupees, usePolling } from '../shared/ui';
import { useAddresses } from './addresses';

type Sort = 'fastest' | 'price' | 'name';
const FAST_MINUTES = 30;

export function Home() {
  const { chosen } = useAddresses();
  const [text, setText] = useState('');
  const q = useDeferredValue(text.trim());
  const [cuisine, setCuisine] = useState<string>();
  const [open, setOpen] = useState(false);
  const [veg, setVeg] = useState(false);
  const [fast, setFast] = useState(false);
  const [sort, setSort] = useState<Sort>('fastest');

  const query = new URLSearchParams({ ...(q && { q }), ...(chosen && { lat: String(chosen.location.lat), lng: String(chosen.location.lng) }) });
  const { data, error } = usePolling(() => api<{ restaurants: Restaurant[] }>('GET', `/restaurants?${query}`), 60_000, [query.toString()]);
  // All cuisines stay visible while a search or filter narrows the list.
  const { data: everything } = usePolling(() => api<{ restaurants: Restaurant[] }>('GET', '/restaurants'), 300_000);
  const cuisines = useMemo(() => {
    const found = new Map<string, string | null>();
    for (const r of everything?.restaurants ?? []) for (const c of r.cuisines) if (!found.get(c)) found.set(c, r.image);
    return [...found].sort(([a], [b]) => a.localeCompare(b));
  }, [everything]);

  const minutesOf = (r: Restaurant) => r.delivery_minutes ?? r.prep_minutes;
  const shown = data?.restaurants
    .filter((r) => r.item_count > 0 && (!cuisine || r.cuisines.includes(cuisine)) && (!open || r.is_open) && (!veg || r.vegetarian) && (!fast || minutesOf(r) <= FAST_MINUTES))
    .toSorted((a, b) =>
      Number(b.is_open) - Number(a.is_open) ||
      (sort === 'price' ? (a.price_from ?? Infinity) - (b.price_from ?? Infinity) : sort === 'name' ? 0 : minutesOf(a) - minutesOf(b)) ||
      a.name.localeCompare(b.name));
  const clear = () => { setText(''); setCuisine(undefined); setOpen(false); setVeg(false); setFast(false); };

  return (
    <>
      <section className="hero">
        <div className="hero-text">
          <h1>What are you hungry for?</h1>
          <div className="search">
            <Search />
            <input type="search" aria-label="Search restaurants, cuisines or dishes" placeholder="Biryani, dosa, pizza or a restaurant" value={text} maxLength={60} onChange={(e) => setText(e.target.value)} />
            {text && <button className="icon-btn" aria-label="Clear search" onClick={() => setText('')}><X /></button>}
          </div>
        </div>
        <img src="/food/south-thali.jpg" alt="" className="hero-photo" />
      </section>

      {cuisines.length > 0 && (
        <section aria-label="Cuisines" className="cuisines">
          {cuisines.map(([name, image]) => (
            <button key={name} aria-pressed={cuisine === name} onClick={() => setCuisine(cuisine === name ? undefined : name)}>
              <Photo name={image} /><span>{name}</span>
            </button>
          ))}
        </section>
      )}

      <section className="stack">
        <div className="list-head">
          <h2>{q ? `Results for “${q}”` : cuisine ?? 'Restaurants near you'}</h2>
          <div className="chips" role="group" aria-label="Filters">
            <button className="chip" aria-pressed={open} onClick={() => setOpen(!open)}><Clock3 />Open now</button>
            <button className="chip" aria-pressed={veg} onClick={() => setVeg(!veg)}><Leaf />Pure veg</button>
            <button className="chip" aria-pressed={fast} onClick={() => setFast(!fast)}><Timer />Under {FAST_MINUTES} min</button>
            <select className="chip-select" aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
              <option value="fastest">Fastest first</option><option value="price">Lowest prices first</option><option value="name">By name</option>
            </select>
          </div>
        </div>
        <ErrorText>{error}</ErrorText>
        {!shown && !error && <Skeleton rows={3} height={200} />}
        {shown?.length === 0 && (
          <Empty icon={SearchX} title="Nothing matches"><button className="link" onClick={clear}>Clear the search and filters</button></Empty>
        )}
        <div className="grid">{shown?.map((r) => <RestaurantCard key={r.id} restaurant={r} />)}</div>
      </section>
    </>
  );
}

function RestaurantCard({ restaurant: r }: { restaurant: Restaurant }) {
  return (
    <Link to={`/restaurant/${r.id}`} className={r.is_open ? 'tile' : 'tile closed'}>
      <span className="tile-photo">
        <Photo name={r.image} />
        {r.is_open ? <span className="tile-time">{r.delivery_minutes ?? r.prep_minutes} min{r.delivery_minutes === null && ' to cook'}</span> : <span className="tile-time">Closed now</span>}
      </span>
      <span className="tile-text">
        <strong>{r.name}</strong>
        <span className="muted">{r.cuisines.join(', ') || plural(r.item_count, 'dish', 'dishes')}</span>
        {r.matching_items.length > 0 ? <span className="tile-match">{r.matching_items.join(', ')}</span>
          : r.price_from !== null && <span className="muted">Dishes from {rupees(r.price_from)}</span>}
      </span>
    </Link>
  );
}

import { Link } from './router';

/** Our own mark: a tomato with a leaf, cut by a delivery route. */
export const Logo = () => (
  <svg viewBox="0 0 40 40" aria-hidden>
    <path d="M20 11c9-3 17 2 17 12 0 9-8 15-17 15S3 32 3 23C3 13 11 8 20 11Z" fill="#e0362a" />
    <path d="M20 12c-1-5 2-9 7-10 1 5-2 9-7 10Zm0 0c-3-4-8-5-12-3 2 5 7 6 12 3Z" fill="#2c9a5b" />
    <path d="M10 28c4 0 4-7 9-7s4 5 11 1" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
    <circle cx="10" cy="28" r="2.6" fill="#fff" />
  </svg>
);
export const Brand = ({ to, name }: { to: string; name?: string }) => (
  <Link to={to} className="brand"><Logo /><span>Tomato Live {name && <small>{name}</small>}</span></Link>
);

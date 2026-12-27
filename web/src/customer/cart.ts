import { useSyncExternalStore } from 'react';
import type { MenuItem, Restaurant } from '../shared/types';

export type CartLine = { id: string; name: string; price: number; quantity: number; is_veg: boolean | null };
export type Cart = { restaurant: Pick<Restaurant, 'id' | 'name' | 'image'>; lines: CartLine[] };

const KEY = 'tomato-cart';
const MAX_QUANTITY = 50;
let cart: Cart | null = read();
const listeners = new Set<() => void>();

function read(): Cart | null {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? 'null');
  } catch {
    return null;
  }
}

export function setCart(next: Cart | null) {
  cart = next && next.lines.length > 0 ? next : null;
  if (cart) localStorage.setItem(KEY, JSON.stringify(cart));
  else localStorage.removeItem(KEY);
  listeners.forEach((l) => l());
}

export const useCart = () =>
  useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => cart);

/** Adds to or takes from one item. A basket holds one restaurant's food, so another one replaces it. */
export function changeQuantity(restaurant: Cart['restaurant'], item: Pick<MenuItem, 'id' | 'name' | 'price' | 'is_veg'>, change: number) {
  const lines = cart?.restaurant.id === restaurant.id ? cart.lines : [];
  const existing = lines.find((l) => l.id === item.id);
  const quantity = Math.min(MAX_QUANTITY, (existing?.quantity ?? 0) + change);
  const line = { id: item.id, name: item.name, price: item.price, is_veg: item.is_veg, quantity };
  const next = existing ? lines.map((l) => (l.id === item.id ? line : l)) : [...lines, line];
  setCart({
    restaurant: { id: restaurant.id, name: restaurant.name, image: restaurant.image },
    lines: next.filter((l) => l.quantity > 0),
  });
}

export const cartTotal = (c: Cart) => c.lines.reduce((sum, l) => sum + l.price * l.quantity, 0);
export const cartCount = (c: Cart | null) => c?.lines.reduce((sum, l) => sum + l.quantity, 0) ?? 0;

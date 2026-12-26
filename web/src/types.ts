export type Role = 'customer' | 'restaurant' | 'rider' | 'admin';
export type Point = { lat: number; lng: number };
export type User = { id: string; role: Role; name: string; email: string | null };
export type Session = { token: string; user: User };

export type OrderStatus = 'PLACED' | 'ACCEPTED' | 'READY' | 'PICKED_UP' | 'DELIVERED' | 'CANCELLED';
export type Order = {
  id: string;
  status: OrderStatus;
  total: number;
  payment_status: 'PENDING' | 'PAID' | 'REFUNDED';
  dispatch_status: 'NONE' | 'SEARCHING' | 'OFFERED' | 'ASSIGNED';
  rider_id: string | null;
  items: { menu_item_id: string; name: string; unit_price: number; quantity: number }[];
  pickup: { name: string; address: string; location: Point };
  delivery: { address: string | null; location: Point };
  promised_at: string;
  created_at: string;
};
export type Restaurant = { id: string; name: string; address: string; location: Point; prep_minutes: number };
export type MenuItem = { id: string; name: string; description: string | null; price: number; is_available: boolean };
export type Tracking = {
  type: 'snapshot' | 'status' | 'location';
  status: OrderStatus;
  dispatch_status: Order['dispatch_status'];
  version: number;
  rider_id: string | null;
  rider_online: boolean | null;
  rider_location: Point | null;
  rider_last_seen: string | null;
  eta_seconds: number | null;
  eta_unavailable_reason: 'ORDER_FINISHED' | 'FOOD_NOT_READY' | 'FINDING_RIDER' | 'RIDER_OFFLINE' | null;
  deliveries_before_yours: number | null;
  promised_at: string;
  updated_at: string;
};
export type Rider = {
  id: string;
  name: string;
  capacity: number;
  active_orders: number;
  reserved_slots: number;
  online: boolean;
  location: Point | null;
  last_seen: string | null;
};
export type Stop = { type: 'pickup' | 'delivery'; order_id: string; location: Point; seconds: number };

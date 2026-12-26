-- The delay report reads recent orders.
ALTER TABLE orders ADD KEY ix_orders_created (created_at);

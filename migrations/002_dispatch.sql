-- Rounds are replaced by a simpler rule: riders who have not seen the order come first.
ALTER TABLE orders
  DROP COLUMN dispatch_round,
  -- When to search again after finding nobody. NULL means now.
  ADD COLUMN next_dispatch_at DATETIME(3) NULL AFTER ready_at,
  -- Searches that found no free rider. Explains delays and slows down hopeless retries.
  ADD COLUMN failed_searches INT NOT NULL DEFAULT 0 AFTER next_dispatch_at;

ALTER TABLE rider_offers
  ADD KEY ix_offers_order_rider (order_id, rider_id),
  DROP KEY ix_offers_order,
  DROP COLUMN round;

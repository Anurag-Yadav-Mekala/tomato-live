-- Two orders from one restaurant, going to nearby addresses with one rider, share a batch_id.
ALTER TABLE rider_offers ADD COLUMN batch_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL AFTER distance_m;
ALTER TABLE rider_offers ADD KEY ix_offers_created (created_at);

-- Profiles, richer menus and saved addresses. Everything here only adds, and every new column
-- has a default, so the previous version of the app still works on this schema.
ALTER TABLE users ADD COLUMN phone VARCHAR(20) NULL AFTER email;

ALTER TABLE restaurants
  ADD COLUMN owner_name  VARCHAR(120) NULL,
  ADD COLUMN description VARCHAR(500) NULL,
  -- Comma-separated, e.g. 'North Indian,Biryani'.
  ADD COLUMN cuisines    VARCHAR(255) NOT NULL DEFAULT '',
  ADD COLUMN image       VARCHAR(60) NULL,
  ADD COLUMN is_open     BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE menu_items
  ADD COLUMN category VARCHAR(60) NOT NULL DEFAULT 'Menu',
  -- NULL means the restaurant has not said.
  ADD COLUMN is_veg   BOOLEAN NULL,
  ADD COLUMN image    VARCHAR(60) NULL,
  -- Removed items stay in the table, because past orders point to them.
  ADD COLUMN is_removed BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE riders
  ADD COLUMN vehicle_type   ENUM('bicycle','scooter','motorcycle') NULL,
  ADD COLUMN vehicle_number VARCHAR(20) NULL;

ALTER TABLE orders ADD COLUMN note VARCHAR(255) NULL AFTER delivery_lng;

CREATE TABLE customer_addresses (
  id          CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  customer_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  label       VARCHAR(40) NOT NULL,
  address     VARCHAR(255) NOT NULL,
  lat         DECIMAL(9,6) NOT NULL,
  lng         DECIMAL(9,6) NOT NULL,
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY ix_addresses_customer (customer_id, created_at),
  CONSTRAINT fk_addresses_customer FOREIGN KEY (customer_id) REFERENCES customers (id)
);

INSERT INTO customer_addresses (id, customer_id, label, address, lat, lng)
SELECT UUID(), c.id, 'Home', c.address, c.lat, c.lng
FROM customers c JOIN users u ON u.id = c.id
WHERE NOT u.is_eval AND c.address IS NOT NULL AND c.lat IS NOT NULL AND c.lng IS NOT NULL;

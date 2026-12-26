-- Money is always integer paise. Times are UTC. Ids are UUID strings.

CREATE TABLE users (
  id            CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  role          ENUM('customer','restaurant','rider','admin') NOT NULL,
  name          VARCHAR(120) NOT NULL,
  email         VARCHAR(190) NULL,
  password_hash VARCHAR(100) NULL,
  is_eval       BOOLEAN NOT NULL DEFAULT FALSE,
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_users_email (email),
  -- Only evaluation actors may exist without a password, and they can never be admins.
  CONSTRAINT ck_users_credentials CHECK (is_eval OR (email IS NOT NULL AND password_hash IS NOT NULL)),
  CONSTRAINT ck_users_eval_role CHECK (NOT is_eval OR role <> 'admin')
);

-- Profile tables share the user's id, so a rider id is also that rider's user id.
CREATE TABLE customers (
  id      CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  address VARCHAR(255) NULL,
  lat     DECIMAL(9,6) NULL,
  lng     DECIMAL(9,6) NULL,
  CONSTRAINT fk_customers_user FOREIGN KEY (id) REFERENCES users (id)
);

CREATE TABLE restaurants (
  id           CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  name         VARCHAR(120) NOT NULL,
  address      VARCHAR(255) NOT NULL,
  lat          DECIMAL(9,6) NOT NULL,
  lng          DECIMAL(9,6) NOT NULL,
  prep_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 15,
  CONSTRAINT fk_restaurants_user FOREIGN KEY (id) REFERENCES users (id)
);

CREATE TABLE menu_items (
  id            CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  restaurant_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name          VARCHAR(120) NOT NULL,
  description   VARCHAR(500) NULL,
  price         INT NOT NULL,
  is_available  BOOLEAN NOT NULL DEFAULT TRUE,
  KEY ix_menu_restaurant (restaurant_id),
  CONSTRAINT fk_menu_restaurant FOREIGN KEY (restaurant_id) REFERENCES restaurants (id),
  CONSTRAINT ck_menu_price CHECK (price > 0)
);

CREATE TABLE riders (
  id             CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  capacity       INT NOT NULL DEFAULT 2,
  active_orders  INT NOT NULL DEFAULT 0,
  reserved_slots INT NOT NULL DEFAULT 0,
  CONSTRAINT fk_riders_user FOREIGN KEY (id) REFERENCES users (id),
  CONSTRAINT ck_riders_capacity CHECK (capacity > 0),
  CONSTRAINT ck_riders_active CHECK (active_orders >= 0),
  CONSTRAINT ck_riders_reserved CHECK (reserved_slots >= 0),
  CONSTRAINT ck_riders_load CHECK (active_orders + reserved_slots <= capacity)
);

CREATE TABLE orders (
  id               CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  customer_id      CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  restaurant_id    CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  rider_id         CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  status           ENUM('PLACED','ACCEPTED','READY','PICKED_UP','DELIVERED','CANCELLED') NOT NULL DEFAULT 'PLACED',
  payment_status   ENUM('PENDING','PAID','REFUNDED') NOT NULL DEFAULT 'PENDING',
  dispatch_status  ENUM('NONE','SEARCHING','OFFERED','ASSIGNED') NOT NULL DEFAULT 'NONE',
  dispatch_round   INT NOT NULL DEFAULT 1,
  total            INT NOT NULL,
  delivery_address VARCHAR(255) NULL,
  delivery_lat     DECIMAL(9,6) NOT NULL,
  delivery_lng     DECIMAL(9,6) NOT NULL,
  -- Bumped on every change, so tracking clients can drop out-of-order updates.
  version          INT NOT NULL DEFAULT 1,
  promised_at      DATETIME(3) NOT NULL,
  ready_at         DATETIME(3) NULL,
  created_at       DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at       DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  KEY ix_orders_customer (customer_id, created_at),
  KEY ix_orders_restaurant (restaurant_id, status, created_at),
  KEY ix_orders_rider (rider_id, status),
  KEY ix_orders_dispatch (status, dispatch_status, ready_at),
  CONSTRAINT fk_orders_customer FOREIGN KEY (customer_id) REFERENCES customers (id),
  CONSTRAINT fk_orders_restaurant FOREIGN KEY (restaurant_id) REFERENCES restaurants (id),
  CONSTRAINT fk_orders_rider FOREIGN KEY (rider_id) REFERENCES riders (id),
  CONSTRAINT ck_orders_total CHECK (total > 0),
  CONSTRAINT ck_orders_paid CHECK (status IN ('PLACED','CANCELLED') OR payment_status = 'PAID'),
  CONSTRAINT ck_orders_rider CHECK (status NOT IN ('PICKED_UP','DELIVERED') OR rider_id IS NOT NULL)
);

CREATE TABLE order_items (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  order_id     CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  menu_item_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  -- Name and price are copied, so later menu edits do not change past orders.
  name         VARCHAR(120) NOT NULL,
  unit_price   INT NOT NULL,
  quantity     INT NOT NULL,
  CONSTRAINT fk_items_order FOREIGN KEY (order_id) REFERENCES orders (id),
  CONSTRAINT fk_items_menu FOREIGN KEY (menu_item_id) REFERENCES menu_items (id),
  CONSTRAINT ck_items_quantity CHECK (quantity > 0)
);

CREATE TABLE order_status_history (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  order_id    CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  from_status VARCHAR(20) NULL,
  to_status   VARCHAR(20) NOT NULL,
  actor_id    CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  actor_role  VARCHAR(20) NOT NULL,
  reason      VARCHAR(255) NULL,
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY ix_history_order (order_id, id),
  CONSTRAINT fk_history_order FOREIGN KEY (order_id) REFERENCES orders (id)
);

CREATE TABLE idempotency_records (
  customer_id     CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  idempotency_key VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  request_hash    CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  order_id        CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (customer_id, idempotency_key),
  CONSTRAINT fk_idempotency_customer FOREIGN KEY (customer_id) REFERENCES customers (id)
);

-- One row per paid order. orders.payment_status holds the current state.
CREATE TABLE payments (
  order_id    CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  amount      INT NOT NULL,
  event_id    VARCHAR(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  paid_at     DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  refunded_at DATETIME(3) NULL,
  CONSTRAINT fk_payments_order FOREIGN KEY (order_id) REFERENCES orders (id)
);

-- The primary key makes a replayed provider event a no-op.
CREATE TABLE payment_events (
  id          VARCHAR(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL PRIMARY KEY,
  type        VARCHAR(60) NOT NULL,
  order_id    CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  amount      INT NOT NULL,
  received_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY ix_events_order (order_id),
  CONSTRAINT fk_events_order FOREIGN KEY (order_id) REFERENCES orders (id)
);

CREATE TABLE rider_offers (
  id            CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  order_id      CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  rider_id      CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  round         INT NOT NULL,
  status        ENUM('PENDING','ACCEPTED','REJECTED','EXPIRED','CANCELLED') NOT NULL DEFAULT 'PENDING',
  distance_m    INT NOT NULL,
  expires_at    DATETIME(3) NOT NULL,
  responded_at  DATETIME(3) NULL,
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  -- MySQL has no partial unique index. This column is NULL for finished offers, and
  -- UNIQUE ignores NULLs, so an order can have at most one pending or accepted offer.
  live_order_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin
    GENERATED ALWAYS AS (IF(status IN ('PENDING','ACCEPTED'), order_id, NULL)) VIRTUAL,
  UNIQUE KEY uq_offers_live_order (live_order_id),
  KEY ix_offers_rider (rider_id, status),
  KEY ix_offers_expiry (status, expires_at),
  KEY ix_offers_order (order_id, round),
  CONSTRAINT fk_offers_order FOREIGN KEY (order_id) REFERENCES orders (id),
  CONSTRAINT fk_offers_rider FOREIGN KEY (rider_id) REFERENCES riders (id)
);

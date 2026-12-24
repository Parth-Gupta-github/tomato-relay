CREATE EXTENSION IF NOT EXISTS cube;
CREATE EXTENSION IF NOT EXISTS earthdistance;

CREATE TYPE actor_role AS ENUM ('customer','restaurant','rider','admin');
CREATE TYPE order_status AS ENUM ('PLACED','ACCEPTED','READY','PICKED_UP','DELIVERED','CANCELLED');

CREATE TABLE actors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role actor_role NOT NULL,
  fleet uuid NOT NULL,
  lat float8 NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng float8 NOT NULL CHECK (lng BETWEEN -180 AND 180),
  capacity smallint NOT NULL DEFAULT 0 CHECK (capacity BETWEEN 0 AND 10),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((role = 'rider') = (capacity > 0))
);
CREATE INDEX actors_fleet ON actors(fleet, role);
-- One immutable row per physical slot. Pings never touch these rows.
CREATE TABLE rider_slots (
  rider_id uuid NOT NULL REFERENCES actors,
  slot smallint NOT NULL CHECK (slot > 0),
  PRIMARY KEY(rider_id, slot)
);
CREATE FUNCTION make_slots() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO rider_slots SELECT NEW.id, generate_series(1, NEW.capacity);
  RETURN NEW;
END $$;
CREATE TRIGGER on_rider AFTER INSERT ON actors FOR EACH ROW
  WHEN (NEW.role = 'rider') EXECUTE FUNCTION make_slots();

CREATE TABLE positions (
  rider_id uuid PRIMARY KEY REFERENCES actors,
  lat float8 NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng float8 NOT NULL CHECK (lng BETWEEN -180 AND 180),
  seen_at timestamptz NOT NULL DEFAULT clock_timestamp()
) WITH (fillfactor=80);
CREATE INDEX positions_geo ON positions USING gist(ll_to_earth(lat,lng));

CREATE TABLE orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES actors,
  restaurant_id uuid NOT NULL REFERENCES actors,
  rider_id uuid REFERENCES actors,
  status order_status NOT NULL DEFAULT 'PLACED',
  total numeric(12,2) NOT NULL CHECK (total > 0),
  items jsonb NOT NULL,
  delivery_lat float8 NOT NULL CHECK (delivery_lat BETWEEN -90 AND 90),
  delivery_lng float8 NOT NULL CHECK (delivery_lng BETWEEN -180 AND 180),
  idempotency_key text NOT NULL,
  request_hash text NOT NULL,
  paid_at timestamptz,
  ready_at timestamptz,
  assigned_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(customer_id,idempotency_key),
  CHECK (status IN ('PLACED','CANCELLED') OR paid_at IS NOT NULL),
  CHECK (status NOT IN ('PICKED_UP','DELIVERED') OR rider_id IS NOT NULL)
);
CREATE INDEX active_by_rider ON orders(rider_id) WHERE status IN ('READY','PICKED_UP');
CREATE INDEX pending_by_shop ON orders(restaurant_id) WHERE status='READY' AND rider_id IS NULL;

CREATE TABLE payment_events (
  event_id text PRIMARY KEY,
  order_id uuid NOT NULL UNIQUE REFERENCES orders,
  amount numeric(12,2) NOT NULL,
  received_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE dispatch_jobs (
  order_id uuid PRIMARY KEY REFERENCES orders,
  due_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  attempts integer NOT NULL DEFAULT 0
);
CREATE INDEX jobs_due ON dispatch_jobs(due_at);

CREATE TABLE offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders,
  rider_id uuid NOT NULL REFERENCES actors,
  state text NOT NULL DEFAULT 'OPEN' CHECK(state IN ('OPEN','EXPIRED','ACCEPTED','CANCELLED')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL DEFAULT clock_timestamp() + interval '30 seconds',
  distance_m integer NOT NULL,
  radius_m integer NOT NULL,
  batched boolean NOT NULL,
  UNIQUE(id,order_id,rider_id)
);
CREATE UNIQUE INDEX one_open_offer ON offers(order_id) WHERE state='OPEN';
CREATE UNIQUE INDEX one_winner ON offers(order_id) WHERE state='ACCEPTED';
CREATE INDEX rider_inbox ON offers(rider_id,expires_at) WHERE state='OPEN';
CREATE INDEX history ON offers(order_id,rider_id,expires_at);
-- Reservations live from offer creation until timeout, cancellation or delivery.
CREATE TABLE reservations (
  order_id uuid PRIMARY KEY,
  rider_id uuid NOT NULL,
  slot smallint NOT NULL,
  offer_id uuid NOT NULL UNIQUE,
  FOREIGN KEY (rider_id,slot) REFERENCES rider_slots,
  UNIQUE(rider_id,slot),
  FOREIGN KEY (offer_id,order_id,rider_id) REFERENCES offers(id,order_id,rider_id)
);
CREATE TABLE order_events (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES orders,
  kind text NOT NULL,
  status order_status NOT NULL,
  happened_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX event_history ON order_events(order_id,seq);

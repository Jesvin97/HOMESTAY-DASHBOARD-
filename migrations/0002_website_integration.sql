-- Columns added for the website integration. Run ONCE on a database that already has 0001 applied.
-- (`npm run db:migrate` does this check automatically and is safe to re-run; raw SQL below errors if a column exists.)
ALTER TABLE rooms ADD COLUMN slug TEXT;
ALTER TABLE rooms ADD COLUMN meals_price INTEGER;
ALTER TABLE rooms ADD COLUMN base_occupancy INTEGER NOT NULL DEFAULT 2;
ALTER TABLE rooms ADD COLUMN max_adults INTEGER;
ALTER TABLE rooms ADD COLUMN max_children INTEGER NOT NULL DEFAULT 0;
ALTER TABLE rooms ADD COLUMN whole_home INTEGER NOT NULL DEFAULT 0;
ALTER TABLE bookings ADD COLUMN plan TEXT NOT NULL DEFAULT 'bb';
ALTER TABLE bookings ADD COLUMN extra_adults INTEGER NOT NULL DEFAULT 0;
ALTER TABLE bookings ADD COLUMN payment_ref TEXT;
ALTER TABLE bookings ADD COLUMN hold_until TEXT;
ALTER TABLE bookings ADD COLUMN gst_number TEXT;
ALTER TABLE bookings ADD COLUMN company_name TEXT;
ALTER TABLE bookings ADD COLUMN guest_requests TEXT;
ALTER TABLE coupons ADD COLUMN min_days_ahead INTEGER NOT NULL DEFAULT 0;
ALTER TABLE services ADD COLUMN slug TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_booking_payment_ref ON bookings(payment_ref) WHERE payment_ref IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_room_slug ON rooms(slug) WHERE slug IS NOT NULL;

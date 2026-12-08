-- Per-room adult/child limits (the website enforces "up to N adults / N children") and "book N+ days ahead" coupons.
-- `npm run db:migrate` applies these automatically and safely; run by hand only on a database that lacks the columns.
ALTER TABLE rooms ADD COLUMN max_adults INTEGER;
ALTER TABLE rooms ADD COLUMN max_children INTEGER;
ALTER TABLE coupons ADD COLUMN min_days_ahead INTEGER NOT NULL DEFAULT 0;

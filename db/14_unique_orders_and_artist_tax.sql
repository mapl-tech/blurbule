-- 2026-12-15, late (the user's answers): order numbers "each needs to be unique!", and option B for artists registered
-- for GST/HST (their own GST/HST is added on top of their price for learners in Canada and passed to them with their
-- payout). Brings a database made before this up to date (one made from 1_base.sql and 2_constraints.sql now has it).
-- Safe to run again.

-- No two orders share an order number (lib/order-number.ts: the first 8 characters of the payment's id). Each payment
-- gets an id whose first 8 aren't taken (payments.newPaymentId); this makes the database refuse a second one too. Only
-- for ids made as payment ids (a random UUID): the sample admin records ('demo-…') aren't orders.
CREATE UNIQUE INDEX IF NOT EXISTS payments_order_number ON payments (lower(substr(id, 1, 8))) WHERE id ~ '^[0-9a-f]{8}-';

-- What of a registered artist's own GST/HST went back with a refund: it goes back with their share of the sale.
ALTER TABLE refunds ADD COLUMN IF NOT EXISTS artist_tax_cents bigint NOT NULL DEFAULT 0;

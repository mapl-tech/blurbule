-- GST/HST, 2026-12-15 (the user: MAPL TECH Inc., which runs Blurbule, is past the $30,000 small-supplier line, so it
-- charges GST/HST from day one; "configure checkout tax ... where the buyer's billing address and IP are in Canada").
-- Rules in lib/sales-tax.ts. Brings a database made before this up to date (one made from 1_base.sql now has it). Safe
-- to run again.

-- Where a learner lives, for sales tax: asked at checkout, kept for next time. A country (ISO code) and, in Canada, the
-- postal code and the province it's in.
ALTER TABLE users ADD COLUMN IF NOT EXISTS tax_country text COLLATE "C";
ALTER TABLE users ADD COLUMN IF NOT EXISTS tax_postal_code text COLLATE "C";
ALTER TABLE users ADD COLUMN IF NOT EXISTS tax_province text COLLATE "C";

-- A payment's GST/HST. tax_cents: what the learner paid on top, in total_cents (on Blurbule's fees, and on the price
-- when Blurbule counts as the seller); tax_base_cents what it was charged on; tax_province and tax_rate_bp (basis
-- points, 1300 = 13%) where and at what rate; buyer_country where the learner said they live. tax_artist_cents: a
-- registered artist's own GST/HST, included in their price (shown on the receipt, theirs to remit).
ALTER TABLE payments ADD COLUMN IF NOT EXISTS tax_cents bigint NOT NULL DEFAULT 0;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS tax_base_cents bigint NOT NULL DEFAULT 0;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS tax_province text COLLATE "C";
ALTER TABLE payments ADD COLUMN IF NOT EXISTS tax_rate_bp bigint;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS buyer_country text COLLATE "C";
ALTER TABLE payments ADD COLUMN IF NOT EXISTS tax_artist_cents bigint NOT NULL DEFAULT 0;
-- GST/HST on what Blurbule charges the artist on the sale (its fee and their share of the card processing), when they
-- live in Canada: taken off their share in the ledger. NULL until it's worked out (when the sale is paid if their tax
-- information is in, else before their share is sent).
ALTER TABLE payments ADD COLUMN IF NOT EXISTS expert_tax_cents bigint;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS expert_tax_province text COLLATE "C";

-- The GST/HST part of each refund: in proportion to the share of the payment refunded (lib/sales-tax.taxInRefund), all
-- that's left of it with the last of the payment. On the learner's credit note (Excise Tax Act 232) and in the tax totals.
ALTER TABLE refunds ADD COLUMN IF NOT EXISTS tax_cents bigint NOT NULL DEFAULT 0;

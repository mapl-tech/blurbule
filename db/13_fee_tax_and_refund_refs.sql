-- 2026-12-15 (the user's answers on tax and records). Brings a database made before this up to date (one made from
-- 1_base.sql now has it). Safe to run again.

-- GST/HST on an artist's cancellation or no-show fee, for an artist who lives in Canada ("GST/HST on artists' cancel
-- fees"): a 'charge' line of its own beside the fee (charge_key 'gst-charge:<the fee's key>'), and the province whose
-- rate it was charged at, for Admin › Cash flow › Tax reports.
ALTER TABLE ledger ADD COLUMN IF NOT EXISTS tax_province text COLLATE "C";

-- Stripe's id for each refund ("make sure every transaction has the order number/transaction number recorded"): the
-- refund's own number is its id; this is the one Stripe gave it (re_…). NULL for one made in test mode.
ALTER TABLE refunds ADD COLUMN IF NOT EXISTS provider_ref text COLLATE "C";

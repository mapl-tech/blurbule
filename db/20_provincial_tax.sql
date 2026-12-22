-- 2026-12-18 (test copy). Quebec's QST and the provincial sales taxes of British Columbia, Saskatchewan and Manitoba,
-- worked out from the learner's billing address like GST/HST (the user: "calculate automatically based on billing
-- address as with everyone"). Each is charged only once MAPL TECH's number for it is set (lib/sales-tax.ts).
--
-- A payment's tax_cents now holds all the sales tax Blurbule adds, the provincial part included, so totals, refunds
-- and the "before tax" amounts stay as they were. ptax_cents is the provincial part of it: what goes to Revenu Québec
-- or the province rather than the CRA. ptax_base_cents is what it was charged on, ptax_name QST, PST or RST, and
-- ptax_rate_ppm its rate in millionths (QST is 9.975%, which basis points can't hold). A refund's ptax_cents is the
-- provincial part of the tax it gave back. Safe to run again.
ALTER TABLE payments ADD COLUMN IF NOT EXISTS ptax_cents bigint NOT NULL DEFAULT 0;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS ptax_base_cents bigint NOT NULL DEFAULT 0;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS ptax_name text COLLATE "C";
ALTER TABLE payments ADD COLUMN IF NOT EXISTS ptax_rate_ppm bigint;
ALTER TABLE refunds ADD COLUMN IF NOT EXISTS ptax_cents bigint NOT NULL DEFAULT 0;

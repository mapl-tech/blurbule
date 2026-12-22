-- 2026-12-18 (test copy). An artist chooses which of their looks renew with their look spots (the user: "the cancel
-- renewal button would mean they can choose how many looks they want to renew and the renewal payment will be adjusted
-- accordingly with the extra (unpaid) look spot deleted", and "a": a look they don't renew is deleted on the renewal
-- date). renew_off_until is the end of the month of look spots a look isn't renewed after: it stays until then, and is
-- deleted when that month ends, before the renewal counts the artist's looks (lib/look-spots.ts). Null for a look that
-- renews. Safe to run again.
ALTER TABLE looks ADD COLUMN IF NOT EXISTS renew_off_until text COLLATE "C";
-- The scheduled jobs look for looks whose month has ended and are still here (lib/look-spots.ts unrenewedLeft).
CREATE INDEX IF NOT EXISTS looks_renew_off ON looks (renew_off_until) WHERE renew_off_until IS NOT NULL;

-- 2026-12-19 (test copy). What someone owes as a learner (a bank dispute our team ruled theirs) comes off what they earn
-- as an artist (the user, 2026-12-19: "take learner debts off the same person's payouts"): the ledger line that took it
-- (lib/payouts.ts payArtist). Safe to run again.
ALTER TABLE learner_charges ADD COLUMN IF NOT EXISTS paid_ledger_id text COLLATE "C";

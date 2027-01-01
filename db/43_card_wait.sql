-- 2026-12-31 (test copy). Publishing without a card (the user: "yes build it, and hide them when the card expires"): an
-- artist can publish before saving a card, and learners see them once it works (lib/card-sql.ts LISTED).
-- card_wait_since is when an artist with published looks was first seen without a card that works, so the reminders to
-- save one go 1, 3 and 7 days after it (lib/payment-issues.ts checkCardWait). Cleared once the card works again.
--
-- Additive only. Safe to run again.
ALTER TABLE expert_profiles ADD COLUMN IF NOT EXISTS card_wait_since text COLLATE "C";

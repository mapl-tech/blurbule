-- 2026-12-19 (test copy). Our team's checks of several tutorials, paid for together in one card payment (the user,
-- 2026-12-19: "clicking this should allow you select which look(s) you want to verify", then "one charge"): the checks
-- an artist asks for together share a batch, the id of the first, which is their payment's ref_id (lib/look-checks.ts
-- requestChecks). A check asked for before batches began has none: its own id is its payment's ref_id. Safe to run again.
ALTER TABLE look_checks ADD COLUMN IF NOT EXISTS batch_id text COLLATE "C";
CREATE INDEX IF NOT EXISTS look_checks_by_batch ON look_checks (batch_id) WHERE batch_id IS NOT NULL;

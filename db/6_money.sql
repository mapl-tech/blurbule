-- Money fixes (2026-12-15). Brings a database made before this up to date (one made from 1_base.sql now has it): safe to run again, it only adds what's missing.

-- A refund Blurbule owes a learner (lib/payments.ts refundPayment; the user, 2026-12-15: "Retry by itself, email the
-- team"). Written down before Stripe is asked, so one Stripe doesn't take (or whose answer is lost) is tried again by the
-- timer every 5 minutes until Stripe confirms it; our team is emailed after the 3rd failed try. amount_cents: how much
-- goes back, null for everything that's left. mail: the email the learner gets once it has gone through. done_at: Stripe
-- confirmed it, our team refunded it by hand, or it was no longer needed.
CREATE TABLE IF NOT EXISTS refund_retries (
  payment_id   text COLLATE "C" PRIMARY KEY,
  amount_cents bigint,
  reason       text COLLATE "C" NOT NULL,
  memo         text COLLATE "C",
  fault        text COLLATE "C" CHECK (fault IN ('artist','learner','blurbule','nobody')),
  mail         text COLLATE "C",
  attempts     bigint NOT NULL DEFAULT 0,
  last_error   text COLLATE "C",
  next_at      text COLLATE "C" NOT NULL,
  created_at   text COLLATE "C" NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  done_at      text COLLATE "C"
);
CREATE INDEX IF NOT EXISTS idx_refund_retries_open ON refund_retries (next_at) WHERE done_at IS NULL;

-- An artist confirming a request (bookings.answerRequest): set while the learner's card is charged, so the request can't
-- be withdrawn, declined or run out meanwhile. A claim older than 2 minutes has stopped half way and counts for nothing.
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS confirming_at text COLLATE "C";

-- A hold Stripe didn't confirm letting go (payments.releasePayment): tried again by the timer (retryReleases).
ALTER TABLE payments ADD COLUMN IF NOT EXISTS release_retry_at text COLLATE "C";

-- An artist who deleted their profile: the card they saved is kept with Stripe until then (the user, 2026-12-15: "Keep
-- their card 120 days"), for a bank dispute that comes late, then taken off Stripe (profile-delete.forgetKeptCards).
ALTER TABLE expert_profiles ADD COLUMN IF NOT EXISTS card_keep_until text COLLATE "C";

-- Backup withholding an artist declared on their W-9, sorted out by our team (admin: the artist's person file). Their
-- payouts wait until then. Signing a new form starts again.
ALTER TABLE tax_profiles ADD COLUMN IF NOT EXISTS backup_cleared_at text COLLATE "C";
ALTER TABLE tax_profiles ADD COLUMN IF NOT EXISTS backup_cleared_by text COLLATE "C";

-- When the after-session checklists began (lib/checklists.ts): sessions that ended before then don't wait for one. The
-- SQLite site set it when it first ran with them; a database without it gets now, so no past session's pay starts waiting.
INSERT INTO settings (key, value)
VALUES ('checklists_since', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
ON CONFLICT (key) DO NOTHING;

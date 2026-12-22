-- 2026-12-19 (test copy). A payout a bank sent back puts back on the artist's balance only what came back (the user,
-- 2026-12-19, #5: "put back what came back, with a note"): Wise says how much in its transfers#refund webhook, and each
-- transfer's new state in transfers#state-change (api/wise/webhook, lib/wise-events.ts). Safe to run again.

-- What came back of a payout, in US cents, once Wise has said (lib/payouts.ts noteReturned); null until then.
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS returned_cents bigint;

-- Wise's webhook events as they came, each once (its X-Delivery-Id), done once acted on; ones that failed are tried
-- again by the scheduled jobs.
CREATE TABLE IF NOT EXISTS wise_events (
  delivery_id text COLLATE "C" PRIMARY KEY,
  event_type text COLLATE "C" NOT NULL,
  transfer_id text COLLATE "C",
  body text COLLATE "C" NOT NULL,
  received_at text COLLATE "C" NOT NULL,
  done_at text COLLATE "C",
  attempts bigint NOT NULL DEFAULT 0,
  last_error text COLLATE "C"
);
CREATE INDEX IF NOT EXISTS idx_wise_events_waiting ON wise_events (received_at) WHERE done_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_payouts_wise_transfer ON payouts (wise_transfer_id) WHERE wise_transfer_id IS NOT NULL;

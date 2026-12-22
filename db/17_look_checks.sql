-- 2026-12-17 (the user: the optional $2.50 look verification, "YES", with the same Verified badge as a learner's
-- checklist; "we tell the artist what to change in order to be considered complete and earn the badge"; re-checks "Free
-- until it passes"). Our team's check of a tutorial (lib/look-checks.ts), paid for on the artist's saved card like look
-- spots. Brings a database made before this up to date (one made from 1_base.sql and 2_constraints.sql now has it). Safe
-- to run again.

-- A payment for our team's check of a tutorial: the artist's saved card (they're both user_id and expert_id).
ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_kind_check;
ALTER TABLE payments ADD CONSTRAINT payments_kind_check CHECK (kind IN ('video','live','settle','spots','check'));

-- One row for each check an artist pays for. pending while the card is charged; failed (declined: nothing bought);
-- waiting for our team; changes (our team said what to change: the artist asks again, free, once it's done); passed (the
-- video it passed, video_file, has the Verified badge); closed (the look was deleted before it passed).
CREATE TABLE IF NOT EXISTS look_checks (
  id text COLLATE "C" PRIMARY KEY,
  look_id text COLLATE "C" NOT NULL,
  expert_id text COLLATE "C" NOT NULL,
  payment_id text COLLATE "C",
  status text COLLATE "C" NOT NULL CHECK (status IN ('pending','failed','waiting','changes','passed','closed')),
  -- The video our team last checked, what they ticked on the tutorial checklist (JSON), and what to change.
  video_file text COLLATE "C",
  items text,
  note text,
  checked_by text COLLATE "C",
  checked_at text COLLATE "C",
  -- How many times our team has checked it, and when it last joined their queue (paid for, or asked again).
  checks bigint NOT NULL DEFAULT 0,
  asked_at text COLLATE "C",
  created_at text COLLATE "C" NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  paid_at text COLLATE "C"
);
CREATE INDEX IF NOT EXISTS look_checks_by_look ON look_checks (look_id, created_at);
CREATE INDEX IF NOT EXISTS look_checks_queue ON look_checks (status, asked_at);
-- At most one check open on a look at a time.
CREATE UNIQUE INDEX IF NOT EXISTS look_checks_one_open ON look_checks (look_id) WHERE status IN ('pending','waiting','changes');
ALTER TABLE look_checks DROP CONSTRAINT IF EXISTS fk_look_checks_look_id;
ALTER TABLE look_checks ADD CONSTRAINT fk_look_checks_look_id FOREIGN KEY (look_id) REFERENCES looks (id) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE look_checks DROP CONSTRAINT IF EXISTS fk_look_checks_expert_id;
ALTER TABLE look_checks ADD CONSTRAINT fk_look_checks_expert_id FOREIGN KEY (expert_id) REFERENCES users (id) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE look_checks DROP CONSTRAINT IF EXISTS fk_look_checks_payment_id;
ALTER TABLE look_checks ADD CONSTRAINT fk_look_checks_payment_id FOREIGN KEY (payment_id) REFERENCES payments (id) DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE look_checks DROP CONSTRAINT IF EXISTS fk_look_checks_checked_by;
ALTER TABLE look_checks ADD CONSTRAINT fk_look_checks_checked_by FOREIGN KEY (checked_by) REFERENCES users (id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE;

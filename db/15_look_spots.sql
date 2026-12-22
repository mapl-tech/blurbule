-- 2026-12-15, late (the user: "the looks should have 3 maximum free (tutorials and live sessions combined)", and their
-- answers). Look spots (lib/look-spots.ts): an artist's first 3 looks are free, drafts too, and a look taught both as a
-- tutorial and live counts once; each look above 3 costs $0.25 every 28 days, on their saved card. And an artist can now
-- delete a look learners bought or booked: it goes from their studio, and those learners keep it. Brings a database made
-- before this up to date (one made from 1_base.sql and 2_constraints.sql now has it). Safe to run again.

-- The artist deleted it after learners bought or booked it ("they can delete it but people that already bought it keep it
-- (records of it remains)"): gone from their studio and off sale for good, kept only for those learners. Doesn't count
-- towards their looks.
ALTER TABLE looks ADD COLUMN IF NOT EXISTS deleted_at text COLLATE "C";
-- Hidden since its artist's look spots couldn't be charged at renewal: a draft until they're paid for, then on sale
-- again if it was (unpaid_published). Deleted if still unpaid when the next 28 days begin.
ALTER TABLE looks ADD COLUMN IF NOT EXISTS unpaid_at text COLLATE "C";
ALTER TABLE looks ADD COLUMN IF NOT EXISTS unpaid_published bigint NOT NULL DEFAULT 0;

-- When the 28 days the artist's extra looks are paid for end: null when none are running. (Its reminder, 3 days before,
-- is kept with the others in reminders.)
ALTER TABLE expert_profiles ADD COLUMN IF NOT EXISTS spots_until text COLLATE "C";

-- A payment for look spots: the artist's saved card charged for their extra looks (they're both user_id and expert_id).
ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_kind_check;
ALTER TABLE payments ADD CONSTRAINT payments_kind_check CHECK (kind IN ('video','live','settle','spots'));

-- Extra looks paid for, or owed: one row each time. 'buy': bought during the 28 days, for what's left of them; 'renew':
-- the next 28 days, for every look above 3 the artist has then; 'grace': free, the first 28 days of an artist who had
-- more than 3 looks before look spots began. pending while the card is charged; paid; failed (the card was declined, so
-- nothing was bought); owed (a renewal the card couldn't pay: on their balance as charge_key, its looks hidden); lapsed
-- (still owed when the next 28 days began, so its looks were deleted; still owed); free.
CREATE TABLE IF NOT EXISTS look_spots (
  id text COLLATE "C" PRIMARY KEY,
  expert_id text COLLATE "C" NOT NULL,
  kind text COLLATE "C" NOT NULL CHECK (kind IN ('buy','renew','grace')),
  spots bigint NOT NULL CHECK (spots > 0),
  cycle_start text COLLATE "C" NOT NULL,
  cycle_end text COLLATE "C" NOT NULL,
  cents bigint NOT NULL DEFAULT 0,
  tax_cents bigint NOT NULL DEFAULT 0,
  tax_province text COLLATE "C",
  status text COLLATE "C" NOT NULL CHECK (status IN ('pending','paid','failed','owed','lapsed','free')),
  payment_id text COLLATE "C",
  charge_key text COLLATE "C",
  created_at text COLLATE "C" NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  paid_at text COLLATE "C"
);
CREATE INDEX IF NOT EXISTS look_spots_by_artist ON look_spots (expert_id, cycle_end);
ALTER TABLE look_spots DROP CONSTRAINT IF EXISTS fk_look_spots_expert_id;
ALTER TABLE look_spots ADD CONSTRAINT fk_look_spots_expert_id FOREIGN KEY (expert_id) REFERENCES users (id) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE look_spots DROP CONSTRAINT IF EXISTS fk_look_spots_payment_id;
ALTER TABLE look_spots ADD CONSTRAINT fk_look_spots_payment_id FOREIGN KEY (payment_id) REFERENCES payments (id) DEFERRABLE INITIALLY IMMEDIATE;

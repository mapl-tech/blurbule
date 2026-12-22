-- 2026-12-21 (test copy). Learners' saved cards (the user, 2026-12-19: "yes implement it"): kept only to make checkout
-- quicker, never charged unless the learner presses Pay or Reserve. With Stripe set up, Stripe keeps them on the
-- learner's own Stripe customer (users.stripe_customer_id; an artist's card is on another, expert_profiles'), and its
-- checkout lists them (lib/learner-cards.ts). In test mode, with no Stripe, test cards are kept here instead: brand,
-- last 4 digits and expiry, never a whole number. Safe to run again.
ALTER TABLE users ADD COLUMN IF NOT EXISTS stripe_customer_id text COLLATE "C";
CREATE TABLE IF NOT EXISTS learner_test_cards (
  id         text COLLATE "C" PRIMARY KEY,
  user_id    text COLLATE "C" NOT NULL,
  brand      text COLLATE "C" NOT NULL,
  last4      text COLLATE "C" NOT NULL,
  exp        text COLLATE "C" NOT NULL,
  created_at text COLLATE "C" NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_learner_test_cards_user ON learner_test_cards (user_id, created_at);

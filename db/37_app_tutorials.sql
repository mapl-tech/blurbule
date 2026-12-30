-- 2026-12-25 (test copy). Tutorials bought in the iPhone app through Apple (in-app purchase; the user, 2026-12-22:
-- tutorials are sold in the app too, "After Apple pays" the artist is paid; 2026-12-24: "the mobile app should take
-- payments on the app"). Each price the app sells at is its own App Store product (a consumable, one per price Apple
-- allows); which tutorial it bought is the purchase the app started here, named by the App Store account token the app
-- gives Apple with it (lib/app-tutorials.ts). Safe to run again.

-- A purchase the app started: who, which tutorial, at which App Store product and price, and the look as they saw it.
-- The token is the UUID the app hands Apple (appAccountToken), so Apple's signed transaction names this row.
CREATE TABLE IF NOT EXISTS app_tutorial_buys (
  token          text COLLATE "C" PRIMARY KEY,
  user_id        text COLLATE "C" NOT NULL REFERENCES users (id) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE,
  look_id        text COLLATE "C" NOT NULL,
  product_id     text COLLATE "C" NOT NULL,
  -- The artist's price, and the app's (a third added, at the next price Apple allows), in US cents.
  price_cents    bigint NOT NULL,
  app_cents      bigint NOT NULL,
  snapshot_id    text COLLATE "C",
  created_at     text COLLATE "C" NOT NULL,
  -- The payment it became, once Apple's transaction came in.
  payment_id     text COLLATE "C"
);
CREATE INDEX IF NOT EXISTS idx_app_tutorial_buys_user ON app_tutorial_buys (user_id, look_id);

-- A payment made through Apple: provider 'apple', provider_ref its transaction ID. Apple keeps its commission
-- (apple_cents) and adds any taxes itself; what the buyer paid in their own currency is kept as Apple said
-- (apple_price_milli: thousandths, apple_currency). The artist's share waits until Apple has paid Blurbule for the month
-- it was sold in (apple_paid_at, set from the admin page when Apple's payment arrives).
ALTER TABLE payments ADD COLUMN IF NOT EXISTS apple_transaction_id text COLLATE "C";
ALTER TABLE payments ADD COLUMN IF NOT EXISTS apple_environment text COLLATE "C";
ALTER TABLE payments ADD COLUMN IF NOT EXISTS apple_cents bigint NOT NULL DEFAULT 0;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS apple_storefront text COLLATE "C";
ALTER TABLE payments ADD COLUMN IF NOT EXISTS apple_currency text COLLATE "C";
ALTER TABLE payments ADD COLUMN IF NOT EXISTS apple_price_milli bigint;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS apple_paid_at text COLLATE "C";
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_apple_transaction ON payments (apple_transaction_id) WHERE apple_transaction_id IS NOT NULL;

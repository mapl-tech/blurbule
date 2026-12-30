-- 2026-12-25 (test copy). Our team's check of tutorials bought in the iPhone app through Apple (the user, 2026-12-25:
-- "Sell it through Apple", then "Yes" to the written proposal: $2.59 a tutorial, several in one Apple charge, Apple's
-- refund closing checks not yet done). One App Store consumable, bought with Apple's quantity, one per tutorial; which
-- tutorials it's for is the purchase the app started here, named by the App Store account token (lib/app-checks.ts).
-- The payment is kept as a tutorial bought through Apple is (db/37's columns on payments). Safe to run again.

-- A check the app started: who, the tutorials ticked (a JSON list of look IDs, in order), how many, and the payment it
-- became once Apple's transaction came in. The token is the UUID the app hands Apple (appAccountToken).
CREATE TABLE IF NOT EXISTS app_check_buys (
  token          text COLLATE "C" PRIMARY KEY,
  user_id        text COLLATE "C" NOT NULL REFERENCES users (id) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE,
  look_ids       text COLLATE "C" NOT NULL,
  quantity       bigint NOT NULL,
  created_at     text COLLATE "C" NOT NULL,
  payment_id     text COLLATE "C"
);
CREATE INDEX IF NOT EXISTS idx_app_check_buys_user ON app_check_buys (user_id);

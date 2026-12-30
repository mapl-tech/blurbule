-- 2026-12-25 (test copy). Look spots bought in the iPhone app as an Apple subscription (the user, 2026-12-25: "yes" to
-- "Room for N more looks", one App Store subscription per room size, 1 to 20). Apple charges for it and renews it; we
-- keep where each one stands, from the signed transactions the app sends us and from Apple's server notifications
-- (lib/app-spots.ts). The room it gives counts like look spots bought on the site (lib/look-spots.ts). Safe to run again.

-- The App Store account token the app gives Apple with each purchase, so Apple's notifications name the artist. A UUID,
-- made the first time it's needed.
ALTER TABLE users ADD COLUMN IF NOT EXISTS app_account_token text COLLATE "C";
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_app_account_token ON users (app_account_token) WHERE app_account_token IS NOT NULL;

-- One row per App Store subscription (its original transaction): the room it gives now, until when, and what happens at
-- its next renewal.
CREATE TABLE IF NOT EXISTS app_spot_plans (
  original_transaction_id text COLLATE "C" PRIMARY KEY,
  expert_id        text COLLATE "C" NOT NULL REFERENCES users (id) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE,
  -- Production, Sandbox (TestFlight and App Review) or Xcode (StoreKit testing on the test copy only).
  environment      text COLLATE "C" NOT NULL,
  -- The room it gives now: its product (com.blurbule.app.room.N) and N.
  product_id       text COLLATE "C" NOT NULL,
  spots            integer NOT NULL,
  -- The room at the next renewal when they chose less (Apple downgrades then), or null for the same.
  renew_spots      integer,
  -- 1 while it renews; 0 once they cancelled it in their Apple subscriptions.
  auto_renew       integer NOT NULL DEFAULT 1,
  -- When the month paid for ends (Apple's expiresDate).
  expires_at       text COLLATE "C" NOT NULL,
  -- Apple couldn't take a renewal: the room stays until then (Billing Grace Period), or none while Apple tries again.
  grace_until      text COLLATE "C",
  billing_retry    integer NOT NULL DEFAULT 0,
  -- When Apple refunded or revoked it: no room from then.
  revoked_at       text COLLATE "C",
  last_transaction_id text COLLATE "C" NOT NULL,
  -- The purchaseDate of the newest transaction applied (its room and month), so an older one arriving late changes nothing.
  purchased_at     text COLLATE "C" NOT NULL,
  -- Apple's signedDate of the newest renewal information applied (what happens at the next renewal), likewise.
  renewal_signed_at text COLLATE "C",
  created_at       text COLLATE "C" NOT NULL,
  updated_at       text COLLATE "C" NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_app_spot_plans_expert ON app_spot_plans (expert_id);

-- Apple's server notifications already handled (their notificationUUID): Apple sends one again until we answer 200.
CREATE TABLE IF NOT EXISTS app_store_notifications (
  notification_uuid text COLLATE "C" PRIMARY KEY,
  notification_type text COLLATE "C" NOT NULL,
  subtype          text COLLATE "C",
  original_transaction_id text COLLATE "C",
  received_at      text COLLATE "C" NOT NULL
);

-- Looks taken off sale, back to drafts, because the room paid through Apple ended (the subscription expired, Apple couldn't
-- take a payment, or it was refunded): drafts are free and don't count. They go back on sale by themselves when there's
-- room again; publishing one by hand clears it too.
ALTER TABLE looks ADD COLUMN IF NOT EXISTS unpaid_app integer NOT NULL DEFAULT 0;

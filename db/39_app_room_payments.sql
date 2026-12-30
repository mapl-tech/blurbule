-- 2026-12-30 (test copy). Look spots paid for in the iPhone app, kept as payments (the user, 2026-12-30: "(b) To show
-- app look spot subscriptions, record each App Store renewal as a payment ... -> yes"). Each charge Apple signs for
-- room for more looks (the first month, each renewal, or more room part-way through a month) becomes one payment, kind
-- 'room', provider 'apple', paid by the artist (user_id and expert_id both), in US cents with Apple's commission, and
-- nothing for any artist's share: so the team's Cash flow counts it with the app's other sales. Its ref_id is the
-- subscription's original transaction ID (app_spot_plans); the room itself stays app_spot_plans'. Once per Apple
-- transaction (db/37's unique index on apple_transaction_id). Safe to run again.
ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_kind_check;
ALTER TABLE payments ADD CONSTRAINT payments_kind_check CHECK (kind IN ('video','live','settle','spots','check','room'));

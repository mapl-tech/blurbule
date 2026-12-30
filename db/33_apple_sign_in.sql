-- 2026-12-23 (test copy). Sign in with Apple in the iPhone app (the user, 2026-12-23: "Can I add Sign in with Apple?
-- ... -> yes"). An Apple Account connects to a Blurbule account as a Google account does: a row in sign_in_links with
-- provider 'apple', whose subject is Apple's own ID for the person (the same in all our apps, and it never changes).
-- Apple's refresh token for the connection is kept sealed (lib/sealed.ts), so the connection can be ended at Apple when
-- the account is deleted, as Apple asks; a sign-up waiting for a name keeps it until the account is made. Every answer
-- from Apple is used once: its nonce is kept until the answer would have run out (lib/apple.ts). Safe to run again.
ALTER TABLE sign_in_links DROP CONSTRAINT IF EXISTS sign_in_links_provider_check;
ALTER TABLE sign_in_links ADD CONSTRAINT sign_in_links_provider_check CHECK (provider IN ('google', 'apple'));
ALTER TABLE sign_in_links ADD COLUMN IF NOT EXISTS refresh_token text COLLATE "C";
ALTER TABLE oauth_signups ADD COLUMN IF NOT EXISTS refresh_token text COLLATE "C";
CREATE TABLE IF NOT EXISTS apple_nonces (
  nonce      text COLLATE "C" PRIMARY KEY,
  expires_at text COLLATE "C" NOT NULL
);

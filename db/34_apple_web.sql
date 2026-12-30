-- 2026-12-23 (test copy). Continue with Apple on the website too (the user, 2026-12-23: "add Apple to blurbule.com too").
-- Apple's refresh tokens now come from two clients: the iPhone app (its bundle ID, com.blurbule.app) and the website
-- (its Services ID). Apple ends a connection only for the client its token came from, so each token keeps the client
-- it came from beside it (lib/apple.ts, revokeApple). Empty means the iPhone app's, as every token kept before this
-- was. Safe to run again.
ALTER TABLE sign_in_links ADD COLUMN IF NOT EXISTS refresh_client text COLLATE "C";
ALTER TABLE oauth_signups ADD COLUMN IF NOT EXISTS refresh_client text COLLATE "C";

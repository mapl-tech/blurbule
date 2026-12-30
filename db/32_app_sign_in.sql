-- 2026-12-22 (test copy). Signing in and signing up with Google in the iPhone app (the user, 2026-12-22: "I need to be
-- able to log in using google and create and account using the app"). A trip to Google that the app starts is marked
-- with the app's challenge: the SHA-256 of a secret only that app holds (PKCE, RFC 7636). So is a Google sign-up that
-- waits for a name. Back from Google, the app is handed a one-time code that only that secret turns into a sign-in key
-- (lib/google.ts, "The iPhone app"). Safe to run again.
ALTER TABLE oauth_states ADD COLUMN IF NOT EXISTS app_challenge text COLLATE "C";
ALTER TABLE oauth_signups ADD COLUMN IF NOT EXISTS app_challenge text COLLATE "C";
CREATE TABLE IF NOT EXISTS app_sign_ins (
  code_hash  text COLLATE "C" PRIMARY KEY,
  user_id    text COLLATE "C" NOT NULL REFERENCES users (id) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE,
  challenge  text COLLATE "C" NOT NULL,
  notice     text COLLATE "C",
  expires_at text COLLATE "C" NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_app_sign_ins_user ON app_sign_ins (user_id);

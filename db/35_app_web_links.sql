-- 2026-12-24 (test copy). Pages of the site that the iPhone app opens come up already logged in (the user, 2026-12-24:
-- "one time code"). The app asks for a one-time code (api/app/web-link): it works once, within 2 minutes, for the page it
-- was made for. The site's /app-open turns it into a sign-in for that browser, and the sign-in ends with the app's own:
-- logging out of the app, or its key running out, logs that browser out too (lib/app-web.ts). Safe to run again.
-- app_session is the SHA-256 of the app's key, and app_expires when that key runs out: the browser's sign-in ends then too.
CREATE TABLE IF NOT EXISTS app_web_links (
  code_hash   text COLLATE "C" PRIMARY KEY,
  user_id     text COLLATE "C" NOT NULL REFERENCES users (id) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE,
  app_session text COLLATE "C" NOT NULL,
  path        text COLLATE "C" NOT NULL,
  side        text COLLATE "C",
  app_expires text COLLATE "C" NOT NULL,
  expires_at  text COLLATE "C" NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_app_web_links_user ON app_web_links (user_id);
-- The app sign-in (the SHA-256 of its key) that a browser's sign-in was opened from, or empty for every other sign-in.
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS opened_from text COLLATE "C";
CREATE INDEX IF NOT EXISTS idx_sessions_opened_from ON sessions (opened_from) WHERE opened_from IS NOT NULL;

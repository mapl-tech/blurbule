-- 2026-12-31 (test copy). Two of the user's requests of 2026-12-30.
--
-- 1. "add something like 'how you heard about us' when someone is registring an account" (optional, the user's answer):
--    the answer on the sign-up forms (lib/heard-about.ts), kept on the account. heard_about is one of the listed choices;
--    heard_about_other is what they typed when they chose Other. Both stay empty when they skip the question.
--
-- 2. "create reminder emails that go to people who have created an account but who have not started swiping or posted
--    a look yet" (day 2 and day 7, the user's answer): lib/start-reminders.ts. start_reminders keeps one row per
--    reminder sent, so none goes out twice; start_reminders_off_at is set when someone turns them off (the link in each
--    email), and start_reminders_token is the key in that link, made the first time one is sent.
--
-- Additive only. Safe to run again.
ALTER TABLE users ADD COLUMN IF NOT EXISTS heard_about text COLLATE "C";
ALTER TABLE users ADD COLUMN IF NOT EXISTS heard_about_other text COLLATE "C";
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_heard_about_check;
ALTER TABLE users ADD CONSTRAINT users_heard_about_check
  CHECK (heard_about IS NULL OR heard_about IN ('instagram','tiktok','youtube','search','friend','artist','other'));
ALTER TABLE users ADD COLUMN IF NOT EXISTS start_reminders_off_at text COLLATE "C";
ALTER TABLE users ADD COLUMN IF NOT EXISTS start_reminders_token text COLLATE "C";
CREATE UNIQUE INDEX IF NOT EXISTS users_start_reminders_token ON users (start_reminders_token) WHERE start_reminders_token IS NOT NULL;

CREATE TABLE IF NOT EXISTS start_reminders (
  user_id text COLLATE "C" NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  side text COLLATE "C" NOT NULL CHECK (side IN ('learner','artist')),
  step text COLLATE "C" NOT NULL CHECK (step IN ('day-2','day-7')),
  sent_at text COLLATE "C" NOT NULL,
  PRIMARY KEY (user_id, side, step)
);

-- 3. People who sign up with Google (or Apple, when Apple shares their name) skip the form with the question, so they're
--    asked once on a page after signing up (the user, 2026-12-30: "yes"; components/HeardAsk.tsx). heard_prompt is
--    'due' from the sign-up until they answer ('answered') or skip it ('skipped'); after either it's never shown again.
--    Empty for everyone else, who saw the question on the form.
ALTER TABLE users ADD COLUMN IF NOT EXISTS heard_prompt text COLLATE "C";
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_heard_prompt_check;
ALTER TABLE users ADD CONSTRAINT users_heard_prompt_check
  CHECK (heard_prompt IS NULL OR heard_prompt IN ('due','answered','skipped'));

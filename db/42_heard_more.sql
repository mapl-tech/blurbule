-- "How did you hear about us?": more answers (the user, 2026-12-31: "how did you hear about us -add facebook, AI/chatgpt,etc").
-- lib/heard-about.ts lists them; this lets the database keep them. Older answers are all still allowed.
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_heard_about_check;
ALTER TABLE users ADD CONSTRAINT users_heard_about_check
  CHECK (heard_about IS NULL OR heard_about IN ('instagram','tiktok','facebook','youtube','pinterest','reddit','search','ai','friend','artist','other'));

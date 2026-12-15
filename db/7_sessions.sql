-- Live sessions, 2026-12-15. Brings a database made before this up to date (one made from 1_base.sql now has it). Safe
-- to run again.

-- The time zone each block of an artist's free hours was set in. Someone who learns and teaches has one time zone on
-- their account, and confirming a new one as a learner must never move the hours they already offer. Blocks from before
-- this keep the zone their artist had then, which is how they were read until now.
ALTER TABLE available_hours ADD COLUMN IF NOT EXISTS timezone text COLLATE "C";
UPDATE available_hours h SET timezone = u.timezone FROM users u WHERE u.id = h.expert_id AND h.timezone IS NULL;

-- Why a request was declined without the artist answering it (lib/off-sale.ts): 'look' when the look stopped being
-- bookable, 'artist' when the artist stopped taking live sessions or was hidden or suspended. Empty when the artist
-- declined it, didn't answer in time, or the card couldn't be charged.
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS declined_reason text COLLATE "C";

-- When an artist who still hadn't sent their after-session checklist was reminded a second and last time
-- (lib/checklists.ts remindAfterChecklists), AFTER_CHECKLIST_AGAIN_DAYS after the first reminder.
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS checklist_reminded_again_at text COLLATE "C";

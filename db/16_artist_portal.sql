-- 2026-12-17 (the user's notes, "Edits or changes I would like to make to the blurbule website": the Artist portal).
-- Brings a database made before this up to date (one made from 1_base.sql and 2_constraints.sql now has it). Safe to
-- run again.

-- GST/HST numbers kept in one form, with no spaces: "123456789RT0001" (the user: "Standardize SIN and GST number
-- formatting for storage and retrieval, for example by disallowing spaces between digits"). The form takes them with
-- spaces or dashes and saves them without (lib/tax-text.ts gstNumber). SINs were already kept as their 9 digits alone.
UPDATE tax_profiles SET gst_number = upper(regexp_replace(gst_number, '[[:space:]-]', '', 'g'))
 WHERE gst_number IS NOT NULL AND gst_number ~ '[[:space:]-]';
ALTER TABLE tax_profiles DROP CONSTRAINT IF EXISTS tax_profiles_gst_number_check;
ALTER TABLE tax_profiles ADD CONSTRAINT tax_profiles_gst_number_check CHECK (gst_number ~ '^[0-9]{9}RT[0-9]{4}$');

-- A tutorial's video can be replaced after learners bought it (the user: "Allow tutorial video replacement even after an
-- unlock. Existing learners retain their original video; future buyers get the replacement without access to the old
-- one"). Each learner's version of the look (look_snapshots) names the video they bought. A video replaced while a
-- version still names it is kept, with its length, step times and captions as they were for it, until no version does
-- (lib/snapshots.ts).
CREATE TABLE IF NOT EXISTS look_videos (
  video_file text COLLATE "C" PRIMARY KEY,
  look_id text COLLATE "C" NOT NULL,
  video_seconds bigint,
  chapters text COLLATE "C" NOT NULL DEFAULT '[]',
  transcript text COLLATE "C",
  replaced_at text COLLATE "C" NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_look_videos_look ON look_videos (look_id);
CREATE INDEX IF NOT EXISTS idx_look_snapshots_video ON look_snapshots (video_file);

-- The video a look's step times were last saved for (the user: "Require timestamps to match the new video"): after a new
-- video they're checked against it and saved again before learners see them. Looks that have steps already count as
-- checked for the video they have now, as does a look with none noted (a new video notes the one it replaced).
ALTER TABLE looks ADD COLUMN IF NOT EXISTS chapters_video text COLLATE "C";
UPDATE looks SET chapters_video = video_file
 WHERE chapters_video IS NULL AND video_file IS NOT NULL AND EXISTS (SELECT 1 FROM look_chapters c WHERE c.look_id = looks.id);

-- Product links our team checks by hand: learners see them meanwhile (the user, 2026-12-17: "Keep unverified products
-- visible"), so the note kept with each one says so (lib/affiliate.ts TEAM_WILL_CHECK).
UPDATE look_products
   SET verify_detail = replace(verify_detail, 'You can still publish. Learners get the link once it’s checked.', 'You can still publish, and learners see the link meanwhile.')
 WHERE verify_detail LIKE '%Learners get the link once it’s checked.%';

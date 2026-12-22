-- 2026-12-18 (test copy). Look spots renew every calendar month, on the same date (the user: "the renewal should be every
-- calendar month not 28days (e.g Feb 14 to Mar 14)"). spots_day is the date of the month an artist's months of look spots
-- began on, in their time zone, kept so a month cut short by a shorter one goes back to it: Jan 31, Feb 28, Mar 31
-- (lib/look-spots.ts monthEnd). Null while no months are running; a month running without it ends on its own start's
-- date. Safe to run again.
ALTER TABLE expert_profiles ADD COLUMN IF NOT EXISTS spots_day smallint;

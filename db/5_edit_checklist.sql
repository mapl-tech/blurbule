-- Changes to a tutorial on sale are ticked off first (the user, 2026-12-15: "whenever artists edit published tutorial,
-- they should be given the checklist to verify before submitting"): each is kept as a 'tutorial_edit' checklist, with
-- what changed in its note (lib/checklists.ts). Brings a database made before this up to date (one made from
-- 1_base.sql now has it). Safe to run again.
ALTER TABLE checklists DROP CONSTRAINT IF EXISTS checklists_kind_check;
ALTER TABLE checklists ADD CONSTRAINT checklists_kind_check CHECK (kind IN ('tutorial','tutorial_edit','session_before','session_after'));

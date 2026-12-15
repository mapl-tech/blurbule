-- A month's newsletter issue our team skipped, 2026-12-15. Deleting it let it be made again by itself the same week, so
-- it's kept as 'skipped' instead: it isn't made again that month unless someone at Blurbule makes it by hand. Brings a
-- database made before this up to date (one made from 1_base.sql now has it). Safe to run again.
ALTER TABLE newsletter_issues DROP CONSTRAINT IF EXISTS newsletter_issues_status_check;
ALTER TABLE newsletter_issues ADD CONSTRAINT newsletter_issues_status_check CHECK (status IN ('ready','paused','sending','sent','skipped'));

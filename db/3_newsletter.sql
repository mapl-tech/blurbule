-- Newsletters for learners, for artists, and a general one for subscribers without an account, and where each subscriber
-- signed up (the user, 2026-12-15).
-- Brings a database made before this up to date (one made from 1_base.sql and 2_constraints.sql now has all of it
-- already). Safe to run again: it only adds what's missing.
--
-- audience: who an issue is written for. send_to: who it goes to, as a comma-separated list of the same three names;
-- empty means its own audience. Issues made before this were for everyone, so they count as the learner newsletter.
ALTER TABLE newsletter_issues ADD COLUMN IF NOT EXISTS audience text COLLATE "C" NOT NULL DEFAULT 'learners';
ALTER TABLE newsletter_issues ADD COLUMN IF NOT EXISTS send_to text COLLATE "C" NOT NULL DEFAULT '';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'newsletter_issues'::regclass AND conname = 'newsletter_issues_audience_check') THEN
    ALTER TABLE newsletter_issues ADD CONSTRAINT newsletter_issues_audience_check CHECK (audience IN ('learners','artists','general'));
  END IF;
END $$;
-- One issue a month for each newsletter, rather than one a month in all.
ALTER TABLE newsletter_issues DROP CONSTRAINT IF EXISTS newsletter_issues_month_key;
CREATE UNIQUE INDEX IF NOT EXISTS newsletter_issues_month_audience ON newsletter_issues (month, audience);

-- Where each subscriber signed up (the user, 2026-12-15: "distinguish the source"): 'form', the newsletter box on the
-- site, confirmed from our email; 'signup', the unticked box when making an account, subscribed once the account's
-- email is confirmed; 'checkout', the unticked box when paying, subscribed once the payment goes through. Everyone
-- before this came from the form.
ALTER TABLE newsletter_subscribers ADD COLUMN IF NOT EXISTS source text COLLATE "C" NOT NULL DEFAULT 'form';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'newsletter_subscribers'::regclass AND conname = 'newsletter_subscribers_source_check') THEN
    ALTER TABLE newsletter_subscribers ADD CONSTRAINT newsletter_subscribers_source_check CHECK (source IN ('form','signup','checkout'));
  END IF;
END $$;
-- 1 when the buyer ticked the newsletter box at checkout: they're subscribed once the payment goes through.
ALTER TABLE payments ADD COLUMN IF NOT EXISTS newsletter bigint NOT NULL DEFAULT 0;

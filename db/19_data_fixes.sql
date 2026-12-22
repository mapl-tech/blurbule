-- 2026-12-18 (the clean-up on the test copy). Two small fixes to data stored before it. Safe to run again.

-- The email log keeps what each email said, but no longer the key in its one-use links: confirming an address, a new
-- password, approving a big change, the newsletter (lib/email.ts, withoutLinkKeys). Those links are kept only hashed
-- (email_tokens, confirmations), so the copies made before this lose their keys too.
UPDATE email_log
   SET body = regexp_replace(body, '(/(verify-email|reset-password)/|[?&]token=)[A-Za-z0-9_-]{16,}', '\1…', 'g')
 WHERE body ~ '(/(verify-email|reset-password)/|[?&]token=)[A-Za-z0-9_-]{16,}';

-- "Eyeshadow", one word, as everywhere else on the site. This article was copied in from its file before the fix, and
-- a stored article is never overwritten from its file (lib/blog.ts, importBundledDrafts).
UPDATE blog_posts
   SET body = replace(body, 'Eye shadow, which ties the two together', 'Eyeshadow, which ties the two together')
 WHERE slug = 'why-that-viral-tutorial-flopped-on-you' AND body LIKE '%Eye shadow, which ties the two together%';

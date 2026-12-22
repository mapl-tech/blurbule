-- Payouts in an artist's own currency, 2026-12-15 (the user: "implement this and allow people the option if they prefer
-- wise account to receive usd"; Canadian artists keep all three choices). Wise changes the dollars into the currency of
-- a bank account in the artist's country at the mid-market rate and pays it through that country's banks; its fee comes
-- off the payout. Rules in lib/payout-routes.ts and lib/payout-account.ts. Brings a database made before this up to date
-- (one made from 1_base.sql now has it). Safe to run again: it only adds columns, so a copy of the site from before it
-- keeps working on the same database.

-- The account's currency ('USD' for a US bank account or a Wise account, as before) and, for a bank account in another
-- currency (method 'local'), Wise's type for it and the details shown back to the artist, as JSON: the bank's name and
-- code where they chose one, an account type where there is one, and the account number's last 4 (account_last4); never
-- the whole number, which goes only to Wise, as for a US account. routing_number is '' for those.
ALTER TABLE payout_accounts ADD COLUMN IF NOT EXISTS currency text COLLATE "C" NOT NULL DEFAULT 'USD';
ALTER TABLE payout_accounts ADD COLUMN IF NOT EXISTS bank_details text COLLATE "C";

-- A payout's currency (its account's), what reached the account in that currency after Wise's fee (received_cents
-- stays in US cents), and the rate Wise changed it at (US$1 in that currency; 1 for US dollars).
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS currency text COLLATE "C" NOT NULL DEFAULT 'USD';
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS received_amount numeric;
ALTER TABLE payouts ADD COLUMN IF NOT EXISTS rate numeric;

-- The payout a ledger line belongs to: the line that took it out of their balance, and the one that put it back when it
-- didn't reach them ("Payout back" on the Earnings page).
ALTER TABLE ledger ADD COLUMN IF NOT EXISTS payout_id text COLLATE "C";

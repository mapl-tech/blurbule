-- Seller Tax Information in place of the W-9 and W-8BEN, 2026-12-15 (the user: "Instead of a W-9 or W-8BEN, include a
-- 'Seller Tax Information' form"; asked before an artist's first payout and before they offer live sessions). Blurbule is
-- run by MAPL TECH Inc., a Canadian company, which reports what artists earn from live sessions to the Canada Revenue
-- Agency each year (Part XX of the Income Tax Act) and issues T4A slips where they're due. Brings a database made before
-- this up to date (one made from 1_base.sql now has it). Safe to run again.

-- The new form is 'seller'; old W-9 and W-8BEN rows stay as a record but no longer count (lib/tax.ts isCurrentTaxForm).
ALTER TABLE tax_profiles DROP CONSTRAINT IF EXISTS tax_profiles_form_check;
ALTER TABLE tax_profiles ADD CONSTRAINT tax_profiles_form_check CHECK (form IN ('w9','w8ben','seller'));
-- A Canadian Social Insurance Number is 'sin'.
ALTER TABLE tax_profiles DROP CONSTRAINT IF EXISTS tax_profiles_tin_type_check;
ALTER TABLE tax_profiles ADD CONSTRAINT tax_profiles_tin_type_check CHECK (tin_type IN ('ssn','ein','ftin','sin'));

-- Their legal first and last names as given on the form (legal_name keeps both together), the country that issued their
-- tax number, and their GST/HST registration number, if they have one (123456789 RT 0001).
ALTER TABLE tax_profiles ADD COLUMN IF NOT EXISTS first_name text COLLATE "C";
ALTER TABLE tax_profiles ADD COLUMN IF NOT EXISTS last_name text COLLATE "C";
ALTER TABLE tax_profiles ADD COLUMN IF NOT EXISTS tin_country text COLLATE "C";
ALTER TABLE tax_profiles ADD COLUMN IF NOT EXISTS gst_number text COLLATE "C";

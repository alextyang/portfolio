\getenv name PORTFOLIO_REFERRAL_NAME
BEGIN;
-- Serialize allocators, including the missing-row case, through the primary key.
INSERT INTO portfolio.referral(code, name) VALUES (:'code', :'name')
ON CONFLICT (code) DO NOTHING;
SELECT name = :'name' AS same_name FROM portfolio.referral WHERE code = :'code' FOR UPDATE
\gset
\if :same_name
UPDATE public.website_event SET tag = :'name' WHERE tag = :'code';
UPDATE public.session_data SET string_value = :'name' WHERE data_key = 'application' AND string_value = :'code';
COMMIT;
\else
ROLLBACK;
-- psql 16's ON_ERROR_STOP exits 3 for script errors, without modifying data.
DO $$ BEGIN RAISE EXCEPTION 'referral code already assigned'; END $$;
\endif

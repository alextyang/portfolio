BEGIN;
CREATE SCHEMA IF NOT EXISTS portfolio;
CREATE TABLE IF NOT EXISTS portfolio.referral (
    code text PRIMARY KEY CHECK (code ~ '^(alexya\.ng|alex\.garden)/(portfolio|Portfolio)/[A-Za-z0-9]{1,2}$'),
    name text NOT NULL CHECK (name ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(name) <= 50),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION portfolio.referral_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.tag := coalesce((SELECT name FROM portfolio.referral WHERE code = NEW.tag), NEW.tag);
    RETURN NEW;
EXCEPTION WHEN OTHERS THEN
    RETURN NEW;
END;
$$;
CREATE OR REPLACE FUNCTION portfolio.referral_session() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.string_value := coalesce((SELECT name FROM portfolio.referral WHERE code = NEW.string_value), NEW.string_value);
    RETURN NEW;
EXCEPTION WHEN OTHERS THEN
    RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS portfolio_referral ON public.website_event;
CREATE TRIGGER portfolio_referral BEFORE INSERT OR UPDATE ON public.website_event
FOR EACH ROW WHEN (NEW.tag ~ '^(alexya\.ng|alex\.garden)/(portfolio|Portfolio)/[A-Za-z0-9]{1,2}$')
EXECUTE FUNCTION portfolio.referral_event();
DROP TRIGGER IF EXISTS portfolio_referral ON public.session_data;
CREATE TRIGGER portfolio_referral BEFORE INSERT OR UPDATE ON public.session_data
FOR EACH ROW WHEN (NEW.data_key = 'application' AND NEW.string_value ~ '^(alexya\.ng|alex\.garden)/(portfolio|Portfolio)/[A-Za-z0-9]{1,2}$')
EXECUTE FUNCTION portfolio.referral_session();
COMMIT;

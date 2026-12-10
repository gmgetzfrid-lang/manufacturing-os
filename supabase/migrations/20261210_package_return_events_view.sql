-- Package returns log: two more kinds of try (Dec 10).
--   unlock: a crew code given right on a package's QR page (its first step);
--   view:   the latest package built for someone in the field to read.
-- The server counts them to limit how often the package is built for phones.
-- Until this runs, the app counts them in memory instead, per server.
-- Safe to run more than once.

DO $$
DECLARE c text;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'package_return_events'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%kind%'
  LOOP
    EXECUTE format('ALTER TABLE package_return_events DROP CONSTRAINT %I', c);
  END LOOP;
END $$;

ALTER TABLE package_return_events ADD CONSTRAINT package_return_events_kind_check
  CHECK (kind IN ('send', 'bad_code', 'bad_crew_code', 'bad_file', 'limited', 'blocked', 'bot', 'unlock', 'view'));

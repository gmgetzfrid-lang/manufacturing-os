-- Package returns from outside (the QR on a printed package, a contractor's
-- returns link): every try is logged here so the server can tell a crew
-- from a flood: sends, wrong codes, wrong crew codes, bad files, limits hit,
-- blocks. The server counts these to rate-limit, lock a code being guessed,
-- pause a QR being flooded and block a network that keeps failing; the
-- project team sees a summary. Networks are kept as a keyed hash, never the
-- raw address. Only the server reads or writes it (no policies).
-- Safe to run more than once.

CREATE TABLE IF NOT EXISTS package_return_events (
  id BIGSERIAL PRIMARY KEY,
  org_id UUID,
  project_id UUID,
  link_id UUID,
  package_key TEXT,
  ip_hash TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('send', 'bad_code', 'bad_crew_code', 'bad_file', 'limited', 'blocked', 'bot')),
  bytes BIGINT NOT NULL DEFAULT 0,
  sender TEXT,
  detail TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS package_return_events_ip ON package_return_events (ip_hash, created_at DESC);
CREATE INDEX IF NOT EXISTS package_return_events_link ON package_return_events (link_id, created_at DESC);
CREATE INDEX IF NOT EXISTS package_return_events_project ON package_return_events (project_id, created_at DESC);
COMMENT ON TABLE package_return_events IS 'Every try to send a scan to a work package from outside (QR or returns link): the anti-abuse log the server counts. Server only.';

ALTER TABLE package_return_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON package_return_events FROM anon, authenticated;

NOTIFY pgrst, 'reload schema';

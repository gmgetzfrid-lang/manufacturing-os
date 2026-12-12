-- The crew code's lock, counted in one step (lib/returnsGuard crewGate).
-- Wrong tries fired together used to all read the same count, so all of
-- them were checked and the lock never closed. This counts a try and writes
-- it down under a lock for the project, before its code is looked at.
-- Needs package_return_events (20261202). Safe to run more than once.

CREATE OR REPLACE FUNCTION package_crew_try(
  p_ip TEXT, p_org UUID, p_project UUID, p_link UUID, p_package TEXT, p_sender TEXT,
  p_ip_limit INT, p_project_limit INT, p_wrong_id BIGINT DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  ip_sure INT; ip_all INT; pr_sure INT; pr_all INT;
  new_id BIGINT;
  told BOOLEAN := FALSE;
BEGIN
  -- One try at a time for a project.
  PERFORM pg_advisory_xact_lock(hashtextextended('package_crew:' || p_project::text, 0));
  -- A try whose code turned out wrong: its row is kept as a wrong try.
  IF p_wrong_id IS NOT NULL THEN
    UPDATE package_return_events SET detail = NULL
     WHERE id = p_wrong_id AND project_id = p_project AND kind = 'bad_crew_code' AND detail = 'checking';
  END IF;
  -- Wrong tries, and tries still being checked (those count for 10 seconds only).
  SELECT count(*) FILTER (WHERE detail IS DISTINCT FROM 'checking'), count(*) INTO ip_sure, ip_all
    FROM package_return_events
   WHERE ip_hash = p_ip AND kind = 'bad_crew_code' AND created_at > now() - interval '15 minutes'
     AND (detail IS DISTINCT FROM 'checking' OR created_at > now() - interval '10 seconds');
  SELECT count(*) FILTER (WHERE detail IS DISTINCT FROM 'checking'), count(*) INTO pr_sure, pr_all
    FROM package_return_events
   WHERE project_id = p_project AND kind = 'bad_crew_code' AND created_at > now() - interval '1 hour'
     AND (detail IS DISTINCT FROM 'checking' OR created_at > now() - interval '10 seconds');
  -- The project's lock is closed and the team hasn't been told this hour: tell them, once.
  IF pr_sure >= p_project_limit AND NOT EXISTS (
    SELECT 1 FROM package_return_events
     WHERE project_id = p_project AND kind = 'blocked' AND detail = 'crew code locked: team told'
       AND created_at > now() - interval '1 hour'
  ) THEN
    INSERT INTO package_return_events (org_id, project_id, link_id, package_key, ip_hash, kind, sender, detail)
    VALUES (p_org, p_project, p_link, p_package, p_ip, 'blocked', p_sender, 'crew code locked: team told');
    told := TRUE;
  END IF;
  IF p_wrong_id IS NOT NULL THEN
    RETURN jsonb_build_object('ok', FALSE, 'id', NULL, 'why', NULL, 'busy', FALSE, 'tell', told);
  END IF;
  IF pr_all >= p_project_limit THEN
    RETURN jsonb_build_object('ok', FALSE, 'id', NULL, 'why', 'project', 'busy', pr_sure < p_project_limit, 'tell', told);
  END IF;
  IF ip_all >= p_ip_limit THEN
    RETURN jsonb_build_object('ok', FALSE, 'id', NULL, 'why', 'ip', 'busy', ip_sure < p_ip_limit, 'tell', told);
  END IF;
  -- Written down before the code is looked at.
  INSERT INTO package_return_events (org_id, project_id, link_id, package_key, ip_hash, kind, sender, detail)
  VALUES (p_org, p_project, p_link, p_package, p_ip, 'bad_crew_code', p_sender, 'checking')
  RETURNING id INTO new_id;
  RETURN jsonb_build_object('ok', TRUE, 'id', new_id, 'why', NULL, 'busy', FALSE, 'tell', told);
END $$;

COMMENT ON FUNCTION package_crew_try(TEXT, UUID, UUID, UUID, TEXT, TEXT, INT, INT, BIGINT) IS 'One crew code try from the QR page, counted and written down under a per-project lock before the code is compared. Server only.';
REVOKE ALL ON FUNCTION package_crew_try(TEXT, UUID, UUID, UUID, TEXT, TEXT, INT, INT, BIGINT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION package_crew_try(TEXT, UUID, UUID, UUID, TEXT, TEXT, INT, INT, BIGINT) TO service_role;

NOTIFY pgrst, 'reload schema';

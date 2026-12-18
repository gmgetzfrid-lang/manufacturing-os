-- Who may add a controlled document to a library, held by the database.
-- Run once in the Supabase SQL editor. Safe to run more than once.
--
-- Until now a library's "who can add files" rule was held by the screens
-- only. Any active member could, by calling the database directly, create
-- a document in any library, move one in from another library, name
-- themselves its owner, or rewrite the library's rules. After this:
--   1. A new document is accepted only from someone the library's rules
--      (and its folders') let add files: the same rule the app asks
--      (lib/libraryAddRule.ts). Admin and Document Control always may.
--   2. A document can't be moved to another library (or into another
--      library's folder), re-dated, put under another person's name or
--      given an owner by someone not allowed to.
--   3. A library's rules, owner and visibility change only for Admin,
--      Document Control or someone given "manage access" on it. Only Admin
--      and Document Control make or delete a library.
--   4. The Equipment Files place is written only by Admin and Document
--      Control (the step that was pending from Nov 25).
--   5. The site's crew names (kept on the package kit) change only for an
--      Admin. Anyone else's save of the kit keeps the names as they were.
--
-- It only adds new functions, rules and triggers; nothing already in the
-- database is replaced. Server routes and this SQL editor are never
-- blocked. Needs is_org_controller, can_manage_node and
-- user_is_effective_owner, which this database already has.

BEGIN;

-- ─── 1. The library's add rule ───────────────────────────────────────────

-- Is a rule still in force? Read the way the app reads an expiry date
-- (lib/acl.ts tsToMillis): none, or one it can't read, never expires.
CREATE OR REPLACE FUNCTION acl_rule_live(p_rule jsonb)
RETURNS boolean LANGUAGE plpgsql STABLE AS $$
DECLARE
  v jsonb := p_rule->'expiresAt';
  t text;
BEGIN
  IF v IS NULL THEN RETURN true; END IF;
  t := jsonb_typeof(v);
  IF t = 'number' THEN
    IF (v #>> '{}')::double precision = 0 THEN RETURN true; END IF;
    RETURN to_timestamp((v #>> '{}')::double precision / 1000.0) > now();
  END IF;
  IF t = 'string' THEN
    IF (v #>> '{}') = '' THEN RETURN true; END IF;
    RETURN (v #>> '{}')::timestamptz > now();
  END IF;
  IF t = 'object' AND jsonb_typeof(v->'seconds') = 'number' THEN
    RETURN to_timestamp((v->>'seconds')::double precision) > now();
  END IF;
  RETURN true;
EXCEPTION WHEN others THEN
  RETURN true;
END $$;

-- What the rules on the way down say about one action for the person
-- signed in: the library's rules, then each folder's (null: the library's
-- top); a folder that stops inheriting starts the rules again. A rule that
-- refuses wins; "admin" allows every action. Judged once for each of the
-- person's roles. NULL when there are no rules anywhere on the way down;
-- false when it can't be worked out (not a member, no such library or
-- folder, a parent folder that is gone).
CREATE OR REPLACE FUNCTION acl_chain_can(p_org uuid, p_library uuid, p_collection uuid, p_action text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid     text := auth.uid()::text;
  v_roles   text[];
  v_teams   text[];
  v_path    uuid[];
  v_rules   jsonb := '[]'::jsonb;
  v_seen    boolean := false;
  v_inherit boolean := true;
  v_node    boolean;
  v_acl     jsonb;
  r         text;
  a_admin boolean; d_admin boolean; a_act boolean; d_act boolean;
BEGIN
  IF auth.uid() IS NULL OR p_org IS NULL OR p_library IS NULL OR p_action IS NULL THEN RETURN false; END IF;

  IF NOT EXISTS (SELECT 1 FROM libraries WHERE id = p_library AND org_id = p_org) THEN
    RETURN false;                                              -- not this workspace's library
  END IF;

  SELECT array_remove(array_append(COALESCE(roles, '{}'::text[]), role), NULL) INTO v_roles
    FROM org_members
   WHERE org_id = p_org AND uid = auth.uid() AND status = 'active'
   LIMIT 1;
  IF NOT FOUND THEN RETURN false; END IF;                      -- not an active member
  IF COALESCE(array_length(v_roles, 1), 0) = 0 THEN v_roles := ARRAY['Viewer']; END IF;

  IF p_collection IS NOT NULL THEN
    SELECT path_ids INTO v_path FROM collections WHERE id = p_collection AND library_id = p_library;
    IF NOT FOUND THEN RETURN false; END IF;                    -- no such folder in this library
    v_path := array_remove(COALESCE(v_path, '{}'::uuid[]), p_collection);
    -- Every parent's rules count: a parent that is gone is not known, so no.
    IF (SELECT count(*) FROM collections WHERE id = ANY (v_path))
       < (SELECT count(DISTINCT x) FROM unnest(v_path) AS x) THEN
      RETURN false;
    END IF;
  END IF;

  SELECT array_agg(team_id::text) INTO v_teams FROM team_members WHERE uid = auth.uid();

  FOR v_acl IN
    SELECT chain.acl FROM (
      SELECT 0::bigint AS ord, l.acl FROM libraries l WHERE l.id = p_library
      UNION ALL
      SELECT p.ord, c.acl
        FROM (SELECT x.id, min(x.ord) AS ord
                FROM unnest(v_path) WITH ORDINALITY AS x(id, ord) GROUP BY x.id) p
        JOIN collections c ON c.id = p.id
      UNION ALL
      SELECT 9223372036854775807, f.acl FROM collections f WHERE f.id = p_collection
    ) chain ORDER BY chain.ord
  LOOP
    IF v_acl IS NULL OR jsonb_typeof(v_acl) <> 'object' THEN CONTINUE; END IF;
    v_seen := true;
    v_node := NOT (jsonb_typeof(v_acl->'inherit') = 'boolean' AND (v_acl->>'inherit') = 'false');
    IF NOT v_inherit OR NOT v_node THEN v_rules := '[]'::jsonb; END IF;
    IF jsonb_typeof(v_acl->'rules') = 'array' THEN v_rules := v_rules || (v_acl->'rules'); END IF;
    v_inherit := v_node;
  END LOOP;

  IF NOT v_seen THEN RETURN NULL; END IF;                      -- no rules anywhere

  FOREACH r IN ARRAY v_roles LOOP
    SELECT COALESCE(bool_or(NOT m.deny AND m.acts ? 'admin'),  false),
           COALESCE(bool_or(m.deny AND m.acts ? 'admin'),      false),
           COALESCE(bool_or(NOT m.deny AND m.acts ? p_action), false),
           COALESCE(bool_or(m.deny AND m.acts ? p_action),     false)
      INTO a_admin, d_admin, a_act, d_act
      FROM (
        SELECT (x->>'effect') IS NOT DISTINCT FROM 'deny' AS deny,
               CASE WHEN jsonb_typeof(x->'actions') = 'array' THEN x->'actions' ELSE '[]'::jsonb END AS acts
          FROM jsonb_array_elements(v_rules) AS x
         WHERE jsonb_typeof(x) = 'object'
           AND acl_rule_live(x)
           AND CASE x->'subject'->>'type'
                 WHEN 'user' THEN x->'subject'->>'id' = v_uid
                 WHEN 'role' THEN x->'subject'->>'id' = r
                 WHEN 'team' THEN x->'subject'->>'id' = ANY (COALESCE(v_teams, '{}'::text[]))
                 WHEN 'org'  THEN x->'subject'->>'id' = p_org::text
                 ELSE false END
      ) m;
    IF (a_admin AND NOT d_admin) OR (a_act AND NOT d_act) THEN RETURN true; END IF;
  END LOOP;
  RETURN false;
END $$;

-- May the person signed in add a new document to this library, in this
-- folder? Admin and Document Control always. No rules anywhere: every
-- member may. Once there are rules, one of them has to allow it.
CREATE OR REPLACE FUNCTION user_can_upload_to(p_org uuid, p_library uuid, p_collection uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN true; END IF;             -- server routes, SQL editor
  IF p_org IS NULL OR p_library IS NULL THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM libraries WHERE id = p_library AND org_id = p_org) THEN
    RETURN false;                                              -- not this workspace's library
  END IF;
  IF is_org_controller(p_org) THEN RETURN true; END IF;        -- Admin, Document Control
  RETURN COALESCE(acl_chain_can(p_org, p_library, p_collection, 'upload'), true);
END $$;

-- Is the person signed in the owner of the place a new document lands in
-- (the folder's owner, else the library's)? Only for a real place: the
-- library is this workspace's and the folder is in that library, so owning
-- one folder never opens another library.
CREATE OR REPLACE FUNCTION user_owns_place(p_org uuid, p_library uuid, p_collection uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR p_org IS NULL OR p_library IS NULL THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM libraries WHERE id = p_library AND org_id = p_org) THEN
    RETURN false;                                              -- not this workspace's library
  END IF;
  IF p_collection IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM collections WHERE id = p_collection AND library_id = p_library) THEN
    RETURN false;                                              -- no such folder in this library
  END IF;
  RETURN user_is_effective_owner(p_doc_owner => NULL::uuid, p_collection => p_collection,
                                 p_library => p_library, p_uid => auth.uid());
END $$;

GRANT EXECUTE ON FUNCTION acl_chain_can(uuid, uuid, uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION user_can_upload_to(uuid, uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION user_owns_place(uuid, uuid, uuid) TO authenticated, service_role;

-- A new document: from someone the rules let add files, or the owner of
-- the folder or library it lands in (they may split and merge their own).
DROP POLICY IF EXISTS documents_insert_upload_right ON documents;
CREATE POLICY documents_insert_upload_right ON documents
  AS RESTRICTIVE FOR INSERT
  WITH CHECK (
    user_can_upload_to(org_id, library_id, collection_id)
    OR user_owns_place(org_id, library_id, collection_id)
  );

-- ─── 2. A document keeps its library, its maker and its owner ────────────

CREATE OR REPLACE FUNCTION documents_guard_made_and_moved()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;               -- server routes, SQL editor

  IF TG_OP = 'INSERT' THEN
    IF is_org_controller(NEW.org_id) THEN RETURN NEW; END IF;
    IF NEW.owner_user_id IS NOT NULL OR NEW.current_version_id IS NOT NULL THEN
      RAISE EXCEPTION 'A new document cannot name its owner or its current file. Admin or Document Control set the owner.'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.created_by IS NOT NULL AND NEW.created_by <> auth.uid() THEN
      RAISE EXCEPTION 'A new document is recorded under the person adding it.'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF is_org_controller(OLD.org_id) THEN RETURN NEW; END IF;
  IF NEW.library_id IS DISTINCT FROM OLD.library_id OR NEW.org_id IS DISTINCT FROM OLD.org_id THEN
    RAISE EXCEPTION 'Moving a document to another library needs Admin or Document Control.'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.collection_id IS DISTINCT FROM OLD.collection_id AND NEW.collection_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM collections WHERE id = NEW.collection_id AND library_id = NEW.library_id) THEN
    RAISE EXCEPTION 'That folder is not in this document''s library.'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Who added a document, and when, cannot be changed.'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id
     AND NOT can_manage_node(OLD.acl_index, OLD.org_id)
     AND NOT user_is_effective_owner(p_doc_owner => OLD.owner_user_id, p_collection => OLD.collection_id,
                                     p_library => OLD.library_id, p_uid => auth.uid()) THEN
    RAISE EXCEPTION 'Only Admin, Document Control, the current owner or someone who manages this document''s access can change its owner.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_documents_made_and_moved ON documents;
CREATE TRIGGER trg_documents_made_and_moved
  BEFORE INSERT OR UPDATE ON documents
  FOR EACH ROW EXECUTE FUNCTION documents_guard_made_and_moved();

-- ─── 3. A library's rules change only for those who manage it ────────────

CREATE OR REPLACE FUNCTION libraries_guard_access_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;               -- server routes, SQL editor
  IF (NEW.acl IS DISTINCT FROM OLD.acl
      OR NEW.acl_index IS DISTINCT FROM OLD.acl_index
      OR NEW.visibility IS DISTINCT FROM OLD.visibility
      OR NEW.default_new_acl IS DISTINCT FROM OLD.default_new_acl
      OR NEW.default_new_visibility IS DISTINCT FROM OLD.default_new_visibility
      OR NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id
      OR NEW.owner_team_id IS DISTINCT FROM OLD.owner_team_id
      OR NEW.org_id IS DISTINCT FROM OLD.org_id)
     AND NOT can_manage_node(OLD.acl_index, OLD.org_id)
     AND NOT COALESCE(acl_chain_can(OLD.org_id, OLD.id, NULL::uuid, 'managePermissions'), false) THEN
    RAISE EXCEPTION 'Only Admin, Document Control or someone who manages this library''s access can change who may use it.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_libraries_guard_access ON libraries;
CREATE TRIGGER trg_libraries_guard_access
  BEFORE UPDATE ON libraries
  FOR EACH ROW EXECUTE FUNCTION libraries_guard_access_change();

DROP POLICY IF EXISTS libraries_insert_controllers ON libraries;
CREATE POLICY libraries_insert_controllers ON libraries
  AS RESTRICTIVE FOR INSERT
  WITH CHECK (auth.uid() IS NULL OR is_org_controller(org_id));

DROP POLICY IF EXISTS libraries_delete_controllers ON libraries;
CREATE POLICY libraries_delete_controllers ON libraries
  AS RESTRICTIVE FOR DELETE
  USING (auth.uid() IS NULL OR is_org_controller(org_id));

-- ─── 4. The Equipment Files place ────────────────────────────────────────
-- Which folder is which unit and piece of equipment: a workspace setting,
-- written only by Admin and Document Control (the app already asks only
-- them). Separate rules, so the ones on the other settings stay as they are.

DROP POLICY IF EXISTS org_config_equipment_place_ins ON org_configurations;
CREATE POLICY org_config_equipment_place_ins ON org_configurations
  AS RESTRICTIVE FOR INSERT
  WITH CHECK (key <> 'equipment_files_place' OR auth.uid() IS NULL OR is_org_controller(org_id));

DROP POLICY IF EXISTS org_config_equipment_place_upd ON org_configurations;
CREATE POLICY org_config_equipment_place_upd ON org_configurations
  AS RESTRICTIVE FOR UPDATE
  USING (key <> 'equipment_files_place' OR auth.uid() IS NULL OR is_org_controller(org_id))
  WITH CHECK (key <> 'equipment_files_place' OR auth.uid() IS NULL OR is_org_controller(org_id));

DROP POLICY IF EXISTS org_config_equipment_place_del ON org_configurations;
CREATE POLICY org_config_equipment_place_del ON org_configurations
  AS RESTRICTIVE FOR DELETE
  USING (key <> 'equipment_files_place' OR auth.uid() IS NULL OR is_org_controller(org_id));

-- ─── 5. The site's crew names ────────────────────────────────────────────
-- The names the crafts go by on every project's step-outs are kept on the
-- workspace's package kit (the 'package_kit' setting). Managers save the
-- kit's forms on that same row, so the row stays theirs to write. The crew
-- names on it change only for an Admin (the app offers "The whole site"
-- only to them): anyone else's save goes through with the names as they
-- were.

-- Is the person signed in an Admin of this workspace (by any of their roles)?
CREATE OR REPLACE FUNCTION user_is_site_admin(p_org uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM org_members
     WHERE org_id = p_org AND uid = auth.uid() AND status = 'active'
       AND (role = 'Admin' OR 'Admin' = ANY (COALESCE(roles, '{}'::text[])))
  );
$$;

GRANT EXECUTE ON FUNCTION user_is_site_admin(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION package_kit_guard_crew_names()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_was jsonb;                                                 -- the names before this write
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;               -- server routes, SQL editor
  IF TG_OP = 'UPDATE' THEN
    IF OLD.key IS DISTINCT FROM 'package_kit' AND NEW.key IS DISTINCT FROM 'package_kit' THEN
      RETURN NEW;                                              -- another setting
    END IF;
    IF NEW.key IS DISTINCT FROM OLD.key OR NEW.org_id IS DISTINCT FROM OLD.org_id THEN
      RAISE EXCEPTION 'The package kit cannot be renamed or moved to another workspace.'
        USING ERRCODE = 'check_violation';
    END IF;
    v_was := OLD.data->'crafts';
  ELSIF NEW.key IS DISTINCT FROM 'package_kit' THEN
    RETURN NEW;                                                -- another setting
  END IF;
  IF (NEW.data->'crafts') IS NOT DISTINCT FROM v_was THEN RETURN NEW; END IF;  -- names untouched
  IF user_is_site_admin(NEW.org_id) THEN RETURN NEW; END IF;
  -- Not an Admin: the rest of the save is kept, the names stay as they were.
  IF v_was IS NULL THEN
    NEW.data := NEW.data - 'crafts';
  ELSE
    NEW.data := jsonb_set(COALESCE(NEW.data, '{}'::jsonb), '{crafts}', v_was);
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_package_kit_crew_names ON org_configurations;
CREATE TRIGGER trg_package_kit_crew_names
  BEFORE INSERT OR UPDATE ON org_configurations
  FOR EACH ROW EXECUTE FUNCTION package_kit_guard_crew_names();

DROP POLICY IF EXISTS org_config_package_kit_del ON org_configurations;
CREATE POLICY org_config_package_kit_del ON org_configurations
  AS RESTRICTIVE FOR DELETE
  USING (key <> 'package_kit' OR auth.uid() IS NULL OR user_is_site_admin(org_id));

COMMIT;

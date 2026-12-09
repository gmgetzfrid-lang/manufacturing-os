-- PFD flow maps: a unit's process flow, read off its process flow diagram
-- by the app (lib/pfd), shown on the site map labelled Unverified until
-- people check it, claim by claim, against the drawing.
--
-- pfd_maps: one read of one PFD document for one unit (the whole book's
-- things, by tag, and which reader made it).
-- pfd_map_items: what the reader claims, one row each (a flow from one
-- thing to another, or a normally closed bypass around one), with where on
-- which sheet it was seen, and what a person said about it.
--
-- Anyone active in the workspace can map a unit's PFD and see the result.
-- Checking it (Right / Wrong) is for engineers, managers, admins and
-- document control. A flow found right whose two ends are in the
-- equipment registry also becomes a confirmed row in process_flows.

CREATE OR REPLACE FUNCTION public.pfd_can_verify(p_org uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM org_members m
    WHERE m.uid = auth.uid()
      AND m.org_id = p_org
      AND m.status = 'active'
      AND (
        m.role IN ('Admin', 'DocCtrl', 'Manager') OR m.role LIKE 'Engineer%'
        OR m.roles && ARRAY['Admin', 'DocCtrl', 'Manager']::text[]
        OR EXISTS (SELECT 1 FROM unnest(coalesce(m.roles, ARRAY[]::text[])) r WHERE r LIKE 'Engineer%')
      )
  );
$$;

CREATE TABLE IF NOT EXISTS pfd_maps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  -- The Site Codebook unit code the map is for ("20").
  unit_code TEXT NOT NULL,
  document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  -- The version of the file that was read, and its revision.
  version_id UUID,
  revision TEXT,
  -- Which reader made it (lib/pfd/book PFD_READER).
  reader TEXT NOT NULL,
  -- Things by tag, sheets, side-by-side groups (lib/pfd/book PfdBook
  -- without the links and bypasses, which are items).
  book JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'unverified' CHECK (status IN ('unverified', 'verified')),
  created_by UUID,
  created_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  verified_at TIMESTAMPTZ,
  UNIQUE (org_id, unit_code, document_id)
);

CREATE INDEX IF NOT EXISTS pfd_maps_org_unit_idx ON pfd_maps (org_id, unit_code);

CREATE TABLE IF NOT EXISTS pfd_map_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  map_id UUID NOT NULL REFERENCES pfd_maps(id) ON DELETE CASCADE,
  org_id UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  -- "tag:E-102>tag:E-103", "bypass:E-101A": the same claim keeps its key
  -- when the PFD is read again, so what people said about it stays.
  key TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('link', 'bypass')),
  -- The claim and where it was seen (lib/pfd/book PfdBookLink / Bypass).
  data JSONB NOT NULL,
  -- Added by a person (the reader missed it), not read off the drawing.
  added BOOLEAN NOT NULL DEFAULT false,
  verdict TEXT CHECK (verdict IN ('right', 'wrong')),
  note TEXT,
  checked_by UUID,
  checked_by_name TEXT,
  checked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (map_id, key)
);

CREATE INDEX IF NOT EXISTS pfd_map_items_map_idx ON pfd_map_items (map_id);

ALTER TABLE pfd_maps ENABLE ROW LEVEL SECURITY;
ALTER TABLE pfd_map_items ENABLE ROW LEVEL SECURITY;

-- Maps: everyone active reads and makes them; checkers (and whoever made
-- it) update one; checkers remove one.
DROP POLICY IF EXISTS pfd_maps_select ON pfd_maps;
CREATE POLICY pfd_maps_select ON pfd_maps FOR SELECT USING (
  EXISTS (SELECT 1 FROM org_members m WHERE m.org_id = pfd_maps.org_id AND m.uid = auth.uid() AND m.status = 'active')
);
DROP POLICY IF EXISTS pfd_maps_insert ON pfd_maps;
CREATE POLICY pfd_maps_insert ON pfd_maps FOR INSERT WITH CHECK (
  EXISTS (SELECT 1 FROM org_members m WHERE m.org_id = pfd_maps.org_id AND m.uid = auth.uid() AND m.status = 'active')
  AND created_by = auth.uid()
);
DROP POLICY IF EXISTS pfd_maps_update ON pfd_maps;
CREATE POLICY pfd_maps_update ON pfd_maps FOR UPDATE
  USING (pfd_can_verify(org_id) OR created_by = auth.uid())
  WITH CHECK (pfd_can_verify(org_id) OR created_by = auth.uid());
DROP POLICY IF EXISTS pfd_maps_delete ON pfd_maps;
CREATE POLICY pfd_maps_delete ON pfd_maps FOR DELETE USING (pfd_can_verify(org_id));

-- Items: everyone active reads them; they are written with their map (by
-- whoever made it) or by checkers; only checkers give a verdict.
DROP POLICY IF EXISTS pfd_map_items_select ON pfd_map_items;
CREATE POLICY pfd_map_items_select ON pfd_map_items FOR SELECT USING (
  EXISTS (SELECT 1 FROM org_members m WHERE m.org_id = pfd_map_items.org_id AND m.uid = auth.uid() AND m.status = 'active')
);
DROP POLICY IF EXISTS pfd_map_items_insert ON pfd_map_items;
CREATE POLICY pfd_map_items_insert ON pfd_map_items FOR INSERT WITH CHECK (
  EXISTS (SELECT 1 FROM pfd_maps p WHERE p.id = pfd_map_items.map_id AND p.org_id = pfd_map_items.org_id
          AND (p.created_by = auth.uid() OR pfd_can_verify(p.org_id)))
  AND (verdict IS NULL OR pfd_can_verify(org_id))
);
DROP POLICY IF EXISTS pfd_map_items_update ON pfd_map_items;
CREATE POLICY pfd_map_items_update ON pfd_map_items FOR UPDATE
  USING (pfd_can_verify(org_id))
  WITH CHECK (pfd_can_verify(org_id));
DROP POLICY IF EXISTS pfd_map_items_delete ON pfd_map_items;
CREATE POLICY pfd_map_items_delete ON pfd_map_items FOR DELETE USING (pfd_can_verify(org_id));

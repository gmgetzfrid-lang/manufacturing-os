-- Marks saved on a drawing in the viewer (Edit, then Save): pen, text,
-- clouds, stamps, notes. One set per document revision, shared with
-- everyone who can open the document; they aren't part of the drawing
-- itself (a download or print with marks says so on the copy).
--
-- pages: { "<page number>": <the viewer's marks at scale 1> }.
-- Safe to run more than once.

CREATE TABLE IF NOT EXISTS document_markups (
  document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  version_id UUID NOT NULL,
  org_id UUID NOT NULL,
  pages JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_by UUID DEFAULT auth.uid(),
  updated_by_name TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (document_id, version_id)
);
ALTER TABLE document_markups ENABLE ROW LEVEL SECURITY;

-- Anyone in the workspace who can open the document (its own rules decide
-- that: the documents row must be visible to them) reads and saves its marks.
DROP POLICY IF EXISTS document_markups_select ON document_markups;
CREATE POLICY document_markups_select ON document_markups FOR SELECT TO authenticated USING (
  EXISTS (SELECT 1 FROM org_members om WHERE om.org_id = document_markups.org_id AND om.uid = auth.uid() AND om.status = 'active')
  AND EXISTS (SELECT 1 FROM documents d WHERE d.id = document_markups.document_id AND d.org_id = document_markups.org_id)
);
DROP POLICY IF EXISTS document_markups_insert ON document_markups;
CREATE POLICY document_markups_insert ON document_markups FOR INSERT TO authenticated WITH CHECK (
  updated_by = auth.uid()
  AND EXISTS (SELECT 1 FROM org_members om WHERE om.org_id = document_markups.org_id AND om.uid = auth.uid() AND om.status = 'active')
  AND EXISTS (SELECT 1 FROM documents d WHERE d.id = document_markups.document_id AND d.org_id = document_markups.org_id)
);
DROP POLICY IF EXISTS document_markups_update ON document_markups;
CREATE POLICY document_markups_update ON document_markups FOR UPDATE TO authenticated USING (
  EXISTS (SELECT 1 FROM org_members om WHERE om.org_id = document_markups.org_id AND om.uid = auth.uid() AND om.status = 'active')
  AND EXISTS (SELECT 1 FROM documents d WHERE d.id = document_markups.document_id AND d.org_id = document_markups.org_id)
) WITH CHECK (
  updated_by = auth.uid()
  AND EXISTS (SELECT 1 FROM org_members om WHERE om.org_id = document_markups.org_id AND om.uid = auth.uid() AND om.status = 'active')
);
DROP POLICY IF EXISTS document_markups_delete ON document_markups;
CREATE POLICY document_markups_delete ON document_markups FOR DELETE TO authenticated USING (
  EXISTS (SELECT 1 FROM org_members om WHERE om.org_id = document_markups.org_id AND om.uid = auth.uid() AND om.status = 'active')
  AND EXISTS (SELECT 1 FROM documents d WHERE d.id = document_markups.document_id AND d.org_id = document_markups.org_id)
);

NOTIFY pgrst, 'reload schema';

-- Highlight projects: the desktop's Highlights editor keeps each video a player or coach is making as one
-- document, saved as they edit and opened again later (2026-12-02, the highlight editor, step 2).
--
-- `content` is a HighlightProjectDoc (packages/shared/lib/highlight-project.ts): the format, the preset, who
-- it's about, the games it cuts from and the clips and cards on its timeline. The check holds it to what the
-- apps read: version 1, an array of at most 200 items, at most 512 KB. IS NOT DISTINCT FROM, because a
-- missing key makes `=` NULL, and a NULL check passes.
--
-- A project is scoped like filter_presets (20261112110000): one person's own in one space, read and written
-- by them alone (a co-coach can't open the other's games or video files anyway), and WITH CHECK asks that the
-- space is one they belong to. `revision` goes up by one on every save of the content, so a second computer
-- saving over an older copy matches no row and reloads instead.
--
-- This file must sort after every migration applied on the target: `db push` applies in filename order and
-- records the versions it ran. If a newer migration lands first, bump this file's timestamp before pushing it.

CREATE TABLE highlight_projects (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  org_id     uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  title      text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 120),
  content    jsonb NOT NULL,
  revision   integer NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT highlight_projects_content_check CHECK (
    jsonb_typeof(content) = 'object'
    AND content->>'v' IS NOT DISTINCT FROM '1'
    AND (CASE WHEN jsonb_typeof(content->'items') = 'array'
              THEN jsonb_array_length(content->'items') <= 200
              ELSE false END)
    AND octet_length(content::text) <= 524288
  )
);

CREATE INDEX highlight_projects_user_org_idx ON highlight_projects (user_id, org_id, updated_at DESC);

CREATE TRIGGER highlight_projects_updated_at
  BEFORE UPDATE ON highlight_projects
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- The owner's alone. auth.uid() once per query.
ALTER TABLE highlight_projects ENABLE ROW LEVEL SECURITY;
CREATE POLICY highlight_projects_owner ON highlight_projects
  FOR ALL TO authenticated
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND EXISTS (SELECT 1 FROM org_memberships m WHERE m.org_id = highlight_projects.org_id AND m.user_id = (SELECT auth.uid()))
  );

-- The apps read and write the owner's rows; anon never touches the table.
-- TRUNCATE isn't subject to RLS, so the default grant of it goes too.
GRANT SELECT, INSERT, UPDATE, DELETE ON highlight_projects TO authenticated;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON highlight_projects FROM authenticated;
REVOKE ALL ON highlight_projects FROM anon;

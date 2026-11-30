-- ============================================================================
-- The desktop sidebar's pages a person keeps under More (Edit sidebar…).
--
-- NULL means "never edited": the client picks the default from declared_role
-- (a player keeps Reports and Teams under More, a coach sees every page). Once
-- the person edits the sidebar the client writes the full list, empty when
-- every page is shown, so a later change of declared_role never overrides it.
--
-- Values are page ids ('reports', 'library', 'teams', …), an open set like the
-- theme slots: clients ignore ids they don't know, so a new page needs no
-- migration. A preference only, never a permission: a hidden page stays one
-- click away under More, in search and in the Go menu.
--
-- Written by the client through the profiles_update_own RLS policy. Since
-- 20260929120000_close_self_escalation every client-writable profiles column
-- needs its own column GRANT.
-- ============================================================================

ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS sidebar_hidden text[];

COMMENT ON COLUMN profiles.sidebar_hidden IS
  'Desktop sidebar pages kept under More. NULL = default from declared_role; written by Edit sidebar.';

GRANT UPDATE (sidebar_hidden) ON profiles TO authenticated;

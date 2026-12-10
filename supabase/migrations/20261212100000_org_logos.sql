-- Club logos: a club shows its crest instead of its initials everywhere.
--
-- organizations.logo_url has existed since the first migration but nothing
-- wrote it. Platform admins now set it (a league crest from the Genius CDN, or
-- an uploaded image in the new org-logos bucket), and the RPCs the apps read
-- clubs through return it:
--
-- 1. _org_logo_url_ok(): the only places a logo may come from.
-- 2. org-logos bucket: public, 1 MB, png/jpeg/webp (no SVG: a public SVG can
--    carry script). Only platform admins write, one object per club at
--    <org id>/logo.
-- 3. get_my_orgs() / get_my_secondary_orgs(): + logo_url (drop and recreate;
--    clients that don't know the column ignore it).
-- 4. create_org_for_platform(): + p_logo_url.
-- 5. set_org_logo_for_platform(): set or clear a club's logo.
-- 6. admin_org_crest_candidates(): for clubs without a logo, the league teams
--    their members picked as "Your team", the strongest hint for which crest
--    is theirs. Admin /admin suggests from it; nothing is saved without a click.
-- 7. get_invite_preview(): + org_logo_url, so the join page shows the crest.

-- ---------------------------------------------------------------------------
-- 1. Where a logo may come from
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION _org_logo_url_ok(p_url text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT p_url IS NULL
      OR p_url ~ '^https://images\.statsengine\.playbyplay\.api\.geniussports\.com/'
      OR p_url ~ '^(https://[a-z0-9-]+\.supabase\.co|http://(127\.0\.0\.1|localhost):[0-9]+)/storage/v1/object/public/org-logos/';
$$;

REVOKE ALL ON FUNCTION _org_logo_url_ok(text) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. org-logos bucket
-- ---------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('org-logos', 'org-logos', true, 1048576,
        ARRAY['image/png', 'image/jpeg', 'image/webp'])
ON CONFLICT (id) DO NOTHING;

-- An upsert needs SELECT and UPDATE as well as INSERT. Public reads go
-- through the public URL, which needs no policy.
CREATE POLICY "org-logos platform admin insert"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'org-logos' AND (SELECT is_platform_admin()));

CREATE POLICY "org-logos platform admin select"
  ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'org-logos' AND (SELECT is_platform_admin()));

CREATE POLICY "org-logos platform admin update"
  ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'org-logos' AND (SELECT is_platform_admin()))
  WITH CHECK (bucket_id = 'org-logos' AND (SELECT is_platform_admin()));

CREATE POLICY "org-logos platform admin delete"
  ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'org-logos' AND (SELECT is_platform_admin()));

-- ---------------------------------------------------------------------------
-- 3. get_my_orgs() + logo_url (ordering from 20260829100000 preserved)
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS get_my_secondary_orgs();
DROP FUNCTION IF EXISTS get_my_orgs();
CREATE OR REPLACE FUNCTION get_my_orgs()
RETURNS TABLE (
  org_id uuid, org_name text, role text, is_nt_org boolean,
  plan_tier text, is_personal boolean, expires_at timestamptz, logo_url text
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT om.org_id, o.name, om.role, COALESCE(o.is_nt_org, false),
         o.plan_tier, o.is_personal, o.expires_at, o.logo_url
  FROM org_memberships om JOIN organizations o ON o.id = om.org_id
  WHERE om.user_id = (SELECT auth.uid())
  ORDER BY o.is_personal ASC, o.created_at ASC;
$$;

REVOKE ALL ON FUNCTION get_my_orgs() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION get_my_orgs() TO authenticated;

CREATE OR REPLACE FUNCTION get_my_secondary_orgs()
RETURNS TABLE (
  org_id uuid, org_name text, role text, is_nt_org boolean,
  plan_tier text, is_personal boolean, expires_at timestamptz, logo_url text
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT * FROM get_my_orgs();
$$;

REVOKE ALL ON FUNCTION get_my_secondary_orgs() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION get_my_secondary_orgs() TO authenticated;

-- ---------------------------------------------------------------------------
-- 4. create_org_for_platform() + p_logo_url. The 8-arg version is dropped;
--    PostgREST matches the new one for old named-arg calls (defaults).
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS create_org_for_platform(text, boolean, text, integer, integer, timestamptz, text, text);

CREATE OR REPLACE FUNCTION create_org_for_platform(
  org_name        text,
  p_is_nt_org     boolean     DEFAULT false,
  p_plan_tier     text        DEFAULT 'franchise',
  p_coach_seats   integer     DEFAULT NULL,
  p_player_seats  integer     DEFAULT NULL,
  p_expires_at    timestamptz DEFAULT NULL,
  p_contact_name  text        DEFAULT NULL,
  p_contact_email text        DEFAULT NULL,
  p_logo_url      text        DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_org_id uuid;
BEGIN
  IF NOT is_platform_admin() THEN
    RAISE EXCEPTION 'not_platform_admin';
  END IF;
  IF p_plan_tier NOT IN ('free', 'rookie', 'pro', 'franchise') THEN
    RAISE EXCEPTION 'invalid_tier';
  END IF;
  IF (p_coach_seats IS NOT NULL AND p_coach_seats < 0)
     OR (p_player_seats IS NOT NULL AND p_player_seats < 0) THEN
    RAISE EXCEPTION 'invalid_seat_limit';
  END IF;
  IF NOT _org_logo_url_ok(p_logo_url) THEN
    RAISE EXCEPTION 'invalid_logo_url';
  END IF;

  INSERT INTO organizations (
      name, is_nt_org, plan_tier, coach_seat_limit, player_seat_limit,
      expires_at, contact_name, contact_email, logo_url)
    VALUES (
      org_name, p_is_nt_org, p_plan_tier, p_coach_seats, p_player_seats,
      p_expires_at, p_contact_name, p_contact_email, p_logo_url)
    RETURNING id INTO v_org_id;

  INSERT INTO org_license_events (org_id, actor, event, new_values)
    VALUES (
      v_org_id, v_uid, 'org_created',
      jsonb_build_object(
        'plan_tier',         p_plan_tier,
        'coach_seat_limit',  p_coach_seats,
        'player_seat_limit', p_player_seats,
        'expires_at',        p_expires_at,
        'contact_email',     p_contact_email
      )
    );

  RETURN v_org_id;
END;
$$;

REVOKE ALL ON FUNCTION create_org_for_platform(text, boolean, text, integer, integer, timestamptz, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION create_org_for_platform(text, boolean, text, integer, integer, timestamptz, text, text, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- 5. set_org_logo_for_platform(): NULL clears it
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION set_org_logo_for_platform(p_org_id uuid, p_logo_url text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT is_platform_admin() THEN
    RAISE EXCEPTION 'not_platform_admin';
  END IF;
  IF NOT _org_logo_url_ok(p_logo_url) THEN
    RAISE EXCEPTION 'invalid_logo_url';
  END IF;
  UPDATE organizations SET logo_url = p_logo_url WHERE id = p_org_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'org_not_found';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION set_org_logo_for_platform(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION set_org_logo_for_platform(uuid, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- 6. admin_org_crest_candidates(): per club without a logo, the league teams
--    its members picked, with how many picked each.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION admin_org_crest_candidates()
RETURNS TABLE (
  org_id uuid, league_team_id uuid, team_name text, club_name text,
  league_name text, logo_url text, picks integer
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT is_platform_admin() THEN
    RAISE EXCEPTION 'not_platform_admin';
  END IF;
  RETURN QUERY
    SELECT o.id, lt.id, lt.name, lt.club_name, lt.league_name, lt.logo_url, COUNT(*)::integer
    FROM organizations o
    JOIN space_team_choices c ON c.org_id = o.id AND c.league_team_id IS NOT NULL
    JOIN org_memberships m ON m.org_id = o.id AND m.user_id = c.user_id
    JOIN league_teams lt ON lt.id = c.league_team_id
    WHERE NOT o.is_personal AND o.logo_url IS NULL AND lt.logo_url IS NOT NULL
    GROUP BY o.id, lt.id
    ORDER BY o.id, COUNT(*) DESC;
END;
$$;

REVOKE ALL ON FUNCTION admin_org_crest_candidates() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION admin_org_crest_candidates() TO authenticated;

-- ---------------------------------------------------------------------------
-- 7. get_invite_preview() + org_logo_url (body otherwise as 20261031100000)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION get_invite_preview(p_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid         uuid := auth.uid();
  v_code        text := upper(trim(p_code));
  v_org_invite  org_invites%ROWTYPE;
  v_team_invite team_invites%ROWTYPE;
  v_org_name    text;
  v_team_name   text;
  v_org         organizations%ROWTYPE;
  v_seat_role   text;
  v_count       integer;
  v_limit       integer;
BEGIN
  -- Try org_invites
  SELECT * INTO v_org_invite FROM org_invites WHERE code = v_code;
  IF FOUND THEN
    SELECT * INTO v_org FROM organizations WHERE id = v_org_invite.org_id;
    IF v_org_invite.team_id IS NOT NULL THEN
      SELECT name INTO v_team_name FROM teams WHERE id = v_org_invite.team_id;
    END IF;

    -- Already in: the invite's state no longer matters to this person.
    IF v_uid IS NOT NULL
       AND EXISTS (SELECT 1 FROM org_memberships WHERE user_id = v_uid AND org_id = v_org.id)
       AND (v_org_invite.team_id IS NULL OR EXISTS (
         SELECT 1 FROM team_members WHERE user_id = v_uid AND team_id = v_org_invite.team_id)) THEN
      RETURN jsonb_build_object(
        'valid',          true,
        'already_member', true,
        'org_name',       v_org.name,
        'org_logo_url',   v_org.logo_url,
        'team_name',      v_team_name,
        'role',           v_org_invite.role
      );
    END IF;

    IF v_org_invite.expires_at IS NOT NULL AND v_org_invite.expires_at < now() THEN
      RETURN jsonb_build_object('valid', false, 'reason', 'expired_invite');
    END IF;
    IF v_org_invite.max_uses IS NOT NULL AND v_org_invite.used_count >= v_org_invite.max_uses THEN
      RETURN jsonb_build_object('valid', false, 'reason', 'exhausted');
    END IF;
    IF v_org.expires_at IS NOT NULL AND v_org.expires_at < now() THEN
      RETURN jsonb_build_object('valid', false, 'reason', 'expired_license');
    END IF;

    -- Seat check — skipped for existing members (re-joins are allowed by
    -- join_by_code, which excludes self from the count).
    IF v_uid IS NULL OR NOT EXISTS (
      SELECT 1 FROM org_memberships WHERE user_id = v_uid AND org_id = v_org.id
    ) THEN
      v_seat_role := CASE WHEN v_org_invite.role IN ('coach', 'admin') THEN 'coach' ELSE 'player' END;
      v_limit := CASE WHEN v_seat_role = 'coach' THEN v_org.coach_seat_limit ELSE v_org.player_seat_limit END;
      IF v_limit IS NOT NULL THEN
        SELECT COUNT(*) INTO v_count FROM org_memberships
          WHERE org_id = v_org.id
            AND CASE WHEN v_seat_role = 'coach' THEN role IN ('coach', 'admin') ELSE role = 'player' END;
        IF v_count >= v_limit THEN
          PERFORM _notify_seat_limit_hit(v_org.id, v_seat_role);
          RETURN jsonb_build_object('valid', false, 'reason', 'seat_limit_reached');
        END IF;
      END IF;
    END IF;

    RETURN jsonb_build_object(
      'valid',     true,
      'org_name',  v_org.name,
      'org_logo_url', v_org.logo_url,
      'team_name', v_team_name,
      'role',      v_org_invite.role,
      'email',     v_org_invite.email
    );
  END IF;

  -- Try team_invites
  SELECT * INTO v_team_invite FROM team_invites WHERE code = v_code;
  IF FOUND THEN
    SELECT o.name, t.name INTO v_org_name, v_team_name
      FROM teams t JOIN organizations o ON o.id = t.org_id
      WHERE t.id = v_team_invite.team_id;
    SELECT * INTO v_org FROM organizations
      WHERE id = (SELECT org_id FROM teams WHERE id = v_team_invite.team_id);

    IF v_uid IS NOT NULL
       AND EXISTS (SELECT 1 FROM org_memberships WHERE user_id = v_uid AND org_id = v_org.id)
       AND EXISTS (SELECT 1 FROM team_members WHERE user_id = v_uid AND team_id = v_team_invite.team_id) THEN
      RETURN jsonb_build_object(
        'valid',          true,
        'already_member', true,
        'org_name',       v_org_name,
        'org_logo_url',   v_org.logo_url,
        'team_name',      v_team_name,
        'role',           v_team_invite.role
      );
    END IF;

    IF v_team_invite.expires_at IS NOT NULL AND v_team_invite.expires_at < now() THEN
      RETURN jsonb_build_object('valid', false, 'reason', 'expired_invite');
    END IF;
    IF v_team_invite.max_uses IS NOT NULL AND v_team_invite.used_count >= v_team_invite.max_uses THEN
      RETURN jsonb_build_object('valid', false, 'reason', 'exhausted');
    END IF;
    IF v_org.expires_at IS NOT NULL AND v_org.expires_at < now() THEN
      RETURN jsonb_build_object('valid', false, 'reason', 'expired_license');
    END IF;

    IF v_uid IS NULL OR NOT EXISTS (
      SELECT 1 FROM org_memberships WHERE user_id = v_uid AND org_id = v_org.id
    ) THEN
      v_seat_role := CASE WHEN v_team_invite.role IN ('coach', 'admin') THEN 'coach' ELSE 'player' END;
      v_limit := CASE WHEN v_seat_role = 'coach' THEN v_org.coach_seat_limit ELSE v_org.player_seat_limit END;
      IF v_limit IS NOT NULL THEN
        SELECT COUNT(*) INTO v_count FROM org_memberships
          WHERE org_id = v_org.id
            AND CASE WHEN v_seat_role = 'coach' THEN role IN ('coach', 'admin') ELSE role = 'player' END;
        IF v_count >= v_limit THEN
          PERFORM _notify_seat_limit_hit(v_org.id, v_seat_role);
          RETURN jsonb_build_object('valid', false, 'reason', 'seat_limit_reached');
        END IF;
      END IF;
    END IF;

    RETURN jsonb_build_object(
      'valid',     true,
      'org_name',  v_org_name,
      'org_logo_url', v_org.logo_url,
      'team_name', v_team_name,
      'role',      v_team_invite.role
    );
  END IF;

  RETURN jsonb_build_object('valid', false, 'reason', 'not_found');
END;
$$;

REVOKE ALL ON FUNCTION get_invite_preview(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION get_invite_preview(text) TO anon;
GRANT EXECUTE ON FUNCTION get_invite_preview(text) TO authenticated;

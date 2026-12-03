-- =============================================================================
-- Share notifications: one email and one push per person per burst.
--
-- Until now every share row emailed and pushed each recipient on the spot.
-- On 2026-12-02 a coach shared 10 per-player playlists with the players
-- directly, then the same 10 with the whole team: each player got ~11 emails
-- in a few minutes, two of them about the same playlist (~130 Resend sends).
--
-- Now the two share helpers only queue a row per (recipient, playlist), and a
-- 1-minute cron sends each recipient one notice once their shares have gone
-- quiet for 2 minutes (or 10 minutes after the first, during a long session):
--   * one playlist   → the existing `playlist_shared` email and push;
--   * more than one  → one `playlists_shared` email and one push that opens
--                      the playlist list (no playlistId).
-- A playlist the recipient was told about in the last 7 days is skipped, and
-- so is one that was unshared before the notice went out.
--
-- Unchanged: the triggers, `notified_at` (it now means "queued") and
-- notify_pending_playlist_shares (ship before notify, 20260831100000).
--
-- Switch: app_config.share_digest_enabled = 'false' sends at once again, as
-- before (still one notice per playlist per recipient; no migration needed).
-- Deploy order: `functions deploy send-email` (playlists_shared) BEFORE this.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. The queue. Service role only.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS share_notifications (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_id   uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  playlist_id    uuid NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
  sharer_id      uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  team_id        uuid REFERENCES teams(id) ON DELETE SET NULL,  -- NULL = direct share
  is_direct      boolean NOT NULL,
  queued_at      timestamptz NOT NULL DEFAULT now(),
  sent_at        timestamptz,
  skipped_reason text            -- already_notified | unshared | no_email | error
);
ALTER TABLE share_notifications ENABLE ROW LEVEL SECURITY;  -- no policies
REVOKE ALL ON share_notifications FROM PUBLIC, anon, authenticated;

-- One open row per recipient and playlist: a direct and a team share of the
-- same playlist collapse into one notice.
CREATE UNIQUE INDEX IF NOT EXISTS share_notifications_open
  ON share_notifications (recipient_id, playlist_id)
  WHERE sent_at IS NULL AND skipped_reason IS NULL;
-- "Already told about this playlist" lookups.
CREATE INDEX IF NOT EXISTS share_notifications_sent
  ON share_notifications (recipient_id, playlist_id, sent_at)
  WHERE sent_at IS NOT NULL;

INSERT INTO app_config (key, value) VALUES ('share_digest_enabled', 'true')
  ON CONFLICT (key) DO NOTHING;

-- On unless the switch says 'false'.
CREATE OR REPLACE FUNCTION _share_digest_enabled()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE((SELECT value FROM app_config WHERE key = 'share_digest_enabled'), 'true') <> 'false';
$$;

-- ---------------------------------------------------------------------------
-- 2. Queue one recipient. A direct share wins over a team share of the same
--    playlist (more precise sharer, "shared with you" copy).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION _queue_share_notification(
  p_recipient uuid,
  p_playlist  uuid,
  p_sharer    uuid,
  p_team      uuid,
  p_is_direct boolean
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO share_notifications (recipient_id, playlist_id, sharer_id, team_id, is_direct)
  VALUES (p_recipient, p_playlist, p_sharer, p_team, p_is_direct)
  ON CONFLICT (recipient_id, playlist_id) WHERE sent_at IS NULL AND skipped_reason IS NULL
  DO UPDATE SET
    is_direct = share_notifications.is_direct OR EXCLUDED.is_direct,
    sharer_id = CASE WHEN EXCLUDED.is_direct AND NOT share_notifications.is_direct
                     THEN EXCLUDED.sharer_id ELSE share_notifications.sharer_id END,
    team_id   = CASE WHEN EXCLUDED.is_direct OR share_notifications.is_direct
                     THEN NULL ELSE share_notifications.team_id END;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Deliver. Per due recipient: skip what they already know about or lost
--    access to, then one email + one push for the rest.
--    p_recipients NULL = everyone due; p_force = ignore the hold (switch off).
--    Returns the number of recipients notified.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION _deliver_share_notifications(
  p_recipients uuid[] DEFAULT NULL,
  p_force      boolean DEFAULT false
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  c_quiet     constant interval := interval '2 minutes';
  c_cap       constant interval := interval '10 minutes';
  c_seen      constant interval := interval '7 days';
  c_max_names constant integer  := 6;
  v_app_url   text;
  v_rcpt      record;
  v_email     text;
  v_rows      jsonb;
  v_n         integer;
  v_first     jsonb;
  v_sharers   integer;
  v_teams     integer;
  v_directs   integer;
  v_sharer    text;
  v_team      text;
  v_names     jsonb;
  v_single    jsonb := '[]'::jsonb;
  v_multi     jsonb := '[]'::jsonb;
  v_sent      integer := 0;
BEGIN
  SELECT value INTO v_app_url FROM app_config WHERE key = 'app_url';
  v_app_url := COALESCE(v_app_url, 'https://app.scoutable.se');

  FOR v_rcpt IN
    SELECT recipient_id
      FROM share_notifications
     WHERE sent_at IS NULL AND skipped_reason IS NULL
       AND (p_recipients IS NULL OR recipient_id = ANY (p_recipients))
     GROUP BY recipient_id
    HAVING p_force
        OR max(queued_at) <= now() - c_quiet
        OR min(queued_at) <= now() - c_cap
  LOOP
    -- Another run is on this recipient: leave them to it.
    CONTINUE WHEN NOT pg_try_advisory_xact_lock(
      hashtextextended('share_notifications:' || v_rcpt.recipient_id::text, 0));

    BEGIN
      SELECT email INTO v_email FROM auth.users WHERE id = v_rcpt.recipient_id;

      -- Told about this playlist already (e.g. direct share, then the team).
      UPDATE share_notifications q SET skipped_reason = 'already_notified'
       WHERE q.recipient_id = v_rcpt.recipient_id
         AND q.sent_at IS NULL AND q.skipped_reason IS NULL
         AND EXISTS (
           SELECT 1 FROM share_notifications s
            WHERE s.recipient_id = q.recipient_id AND s.playlist_id = q.playlist_id
              AND s.sent_at > now() - c_seen);

      -- Unshared before the notice went out. Not checked when forced: that
      -- runs inside the BEFORE INSERT trigger, before the share row exists.
      IF NOT p_force THEN
        UPDATE share_notifications q SET skipped_reason = 'unshared'
         WHERE q.recipient_id = v_rcpt.recipient_id
           AND q.sent_at IS NULL AND q.skipped_reason IS NULL
           AND NOT EXISTS (
             SELECT 1 FROM playlist_user_shares us
              WHERE us.playlist_id = q.playlist_id AND us.user_id = q.recipient_id)
           AND NOT EXISTS (
             SELECT 1 FROM playlist_shares ps
               JOIN team_members tm ON tm.team_id = ps.team_id
              WHERE ps.playlist_id = q.playlist_id AND tm.user_id = q.recipient_id);
      END IF;

      IF v_email IS NULL THEN
        UPDATE share_notifications SET skipped_reason = 'no_email'
         WHERE recipient_id = v_rcpt.recipient_id
           AND sent_at IS NULL AND skipped_reason IS NULL;
        CONTINUE;
      END IF;

      -- What's left, oldest first.
      SELECT jsonb_agg(jsonb_build_object(
               'playlist_id',   q.playlist_id,
               'playlist_name', COALESCE(p.name, 'Playlist'),
               'sharer_id',     q.sharer_id,
               'sharer_name',   pr.full_name,
               'team_id',       q.team_id,
               'team_name',     t.name,
               'is_direct',     q.is_direct) ORDER BY q.queued_at, p.name),
             count(*),
             count(DISTINCT q.sharer_id),
             count(DISTINCT q.team_id),
             count(*) FILTER (WHERE q.is_direct)
        INTO v_rows, v_n, v_sharers, v_teams, v_directs
        FROM share_notifications q
        JOIN playlists p ON p.id = q.playlist_id
        LEFT JOIN profiles pr ON pr.id = q.sharer_id
        LEFT JOIN teams t ON t.id = q.team_id
       WHERE q.recipient_id = v_rcpt.recipient_id
         AND q.sent_at IS NULL AND q.skipped_reason IS NULL;

      CONTINUE WHEN COALESCE(v_n, 0) = 0;

      v_first := v_rows -> 0;
      -- One sharer (and every row has one) → name them; else neutral copy.
      v_sharer := CASE WHEN v_sharers = 1 AND NOT EXISTS (
                         SELECT 1 FROM jsonb_array_elements(v_rows) r WHERE r->>'sharer_id' IS NULL)
                       THEN v_first->>'sharer_name' END;

      IF v_n = 1 THEN
        v_single := v_single || jsonb_build_object(
          'to', v_email,
          'data', jsonb_strip_nulls(jsonb_build_object(
            'playlist_name', v_first->>'playlist_name',
            'sharer_name',   COALESCE(v_sharer, 'Your coach'),
            'team_name',     CASE WHEN (v_first->>'is_direct')::boolean THEN NULL
                                  ELSE COALESCE(v_first->>'team_name', 'your team') END,
            'is_direct',     CASE WHEN (v_first->>'is_direct')::boolean THEN true END,
            'playlist_url',  v_app_url || '/my-playlists?p=' || (v_first->>'playlist_id')
          )));

        IF (v_first->>'is_direct')::boolean THEN
          PERFORM _send_push_notification(
            v_rcpt.recipient_id,
            COALESCE(v_sharer, 'Your coach') || ' shared a playlist with you',
            v_first->>'playlist_name',
            jsonb_build_object('type', 'playlist_shared', 'playlistId', v_first->>'playlist_id'));
        ELSE
          PERFORM _send_push_notification(
            v_rcpt.recipient_id,
            COALESCE(v_sharer, 'Your coach') || ' shared a playlist',
            (v_first->>'playlist_name') || ' · ' || COALESCE(v_first->>'team_name', 'your team'),
            jsonb_build_object('type', 'playlist_shared', 'playlistId', v_first->>'playlist_id'));
        END IF;
      ELSE
        -- Team copy only when every playlist came through the same team.
        v_team := CASE WHEN v_directs = 0 AND v_teams = 1 THEN v_first->>'team_name' END;
        SELECT jsonb_agg(r->>'playlist_name' ORDER BY i) INTO v_names
          FROM jsonb_array_elements(v_rows) WITH ORDINALITY AS a(r, i)
         WHERE i <= c_max_names;

        v_multi := v_multi || jsonb_build_object(
          'to', v_email,
          'data', jsonb_strip_nulls(jsonb_build_object(
            'count',          v_n,
            'playlist_names', v_names,
            'sharer_name',    v_sharer,
            'team_name',      v_team,
            'playlist_url',   v_app_url || '/my-playlists'
          )));

        PERFORM _send_push_notification(
          v_rcpt.recipient_id,
          COALESCE(v_sharer, 'Your coach') || ' shared ' || v_n || ' playlists',
          (SELECT string_agg(x, ' · ' ORDER BY i) FROM jsonb_array_elements_text(v_names) WITH ORDINALITY AS b(x, i) WHERE i <= 3)
            || CASE WHEN v_n > 3 THEN ' +' || (v_n - 3) ELSE '' END,
          jsonb_build_object('type', 'playlist_shared'));
      END IF;

      UPDATE share_notifications SET sent_at = now()
       WHERE recipient_id = v_rcpt.recipient_id
         AND sent_at IS NULL AND skipped_reason IS NULL;
      v_sent := v_sent + 1;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING '[share-notify] recipient % failed, marked error: %', v_rcpt.recipient_id, SQLERRM;
      UPDATE share_notifications SET skipped_reason = 'error'
       WHERE recipient_id = v_rcpt.recipient_id
         AND sent_at IS NULL AND skipped_reason IS NULL;
    END;
  END LOOP;

  -- One Resend batch call per template (chunked at 100), not one per person.
  PERFORM _send_notification_emails_batch('playlist_shared', v_single);
  PERFORM _send_notification_emails_batch('playlists_shared', v_multi);
  RETURN v_sent;
END;
$$;

-- The cron entry point: everyone due, plus housekeeping.
CREATE OR REPLACE FUNCTION send_queued_share_notifications()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sent integer;
BEGIN
  v_sent := _deliver_share_notifications(NULL, false);
  DELETE FROM share_notifications
   WHERE (sent_at IS NOT NULL OR skipped_reason IS NOT NULL)
     AND queued_at < now() - interval '30 days';
  RETURN v_sent;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING '[share-notify] send_queued_share_notifications failed: %', SQLERRM;
  RETURN 0;
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. The share helpers now queue. Same recipients as before: a direct share
--    skips a self-share; a team share skips the playlist creator.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION _notify_user_share(
  p_playlist_id uuid,
  p_user_id uuid,
  p_shared_by uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_user_id IS NULL OR p_user_id = p_shared_by THEN
    RETURN;
  END IF;
  PERFORM _queue_share_notification(p_user_id, p_playlist_id, p_shared_by, NULL, true);
  IF NOT _share_digest_enabled() THEN
    PERFORM _deliver_share_notifications(ARRAY[p_user_id], true);
  END IF;
EXCEPTION WHEN OTHERS THEN
  -- Never let a notification break the share itself.
  RAISE WARNING '[share-notify] _notify_user_share failed: %', SQLERRM;
END;
$$;

CREATE OR REPLACE FUNCTION _notify_team_share(p_playlist_id uuid, p_team_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_creator_id uuid;
  v_members    uuid[];
  v_member     uuid;
BEGIN
  SELECT user_id INTO v_creator_id FROM playlists WHERE id = p_playlist_id;

  SELECT array_agg(tm.user_id) INTO v_members
    FROM team_members tm
   WHERE tm.team_id = p_team_id
     AND tm.user_id IS DISTINCT FROM v_creator_id;

  IF v_members IS NULL THEN
    RETURN;
  END IF;

  FOREACH v_member IN ARRAY v_members LOOP
    PERFORM _queue_share_notification(v_member, p_playlist_id, v_creator_id, p_team_id, false);
  END LOOP;

  IF NOT _share_digest_enabled() THEN
    PERFORM _deliver_share_notifications(v_members, true);
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING '[share-notify] _notify_team_share failed: %', SQLERRM;
END;
$$;

REVOKE EXECUTE ON FUNCTION _share_digest_enabled() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION _queue_share_notification(uuid, uuid, uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION _deliver_share_notifications(uuid[], boolean) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION send_queued_share_notifications() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _notify_user_share(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION _notify_team_share(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. Cron (UTC): every minute.
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'send-share-notifications';
    PERFORM cron.schedule('send-share-notifications', '* * * * *',
      'SELECT send_queued_share_notifications()');
  ELSE
    RAISE NOTICE 'pg_cron not installed — schedule send-share-notifications manually';
  END IF;
END;
$$;

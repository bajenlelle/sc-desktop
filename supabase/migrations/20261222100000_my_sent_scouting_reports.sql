-- The coach's own live reports, for "Shared by me" on the phone and the web
-- (docs/scouting-reports.md, "On players' phones"). get_my_scouting_reports
-- leaves the owner out by design (it lists what reached the caller); this is
-- the other side: every report of the caller's with a working link, sent to
-- players or not, in the same shape plus its space and how far it reached.
--
-- org_id is the space the report's clips live in (playlists.org_id), so an app
-- shows a space's reports only; null when the report has no playlist left.
-- reached/opened count the people it reaches now (_scouting_report_audience),
-- 0 for a report never sent. Never reads playlists.kind: released players'
-- apps read the same tables.

CREATE OR REPLACE FUNCTION get_my_sent_scouting_reports()
RETURNS TABLE (
  id          uuid,
  title       text,
  opponent    text,
  game        jsonb,
  players     int,
  clips       int,
  shared_at   timestamptz,
  updated_at  timestamptz,
  expires_at  timestamptz,
  org_id      uuid,
  sent        boolean,
  reached     int,
  opened      int
)
LANGUAGE sql
STABLE
SECURITY DEFINER SET search_path = public
AS $$
  SELECT r.id,
         r.title,
         NULLIF(trim(r.content->'header'->>'opponent'), ''),
         CASE WHEN jsonb_typeof(r.content->'header'->'game') = 'object' THEN r.content->'header'->'game' END,
         COALESCE((SELECT count(*)::int FROM jsonb_array_elements(r.content->'sections') s WHERE s->>'kind' = 'player'), 0),
         cardinality(r.clip_keys),
         r.created_at,
         r.updated_at,
         r.expires_at,
         p.org_id,
         s.sent,
         CASE WHEN s.sent THEN (SELECT count(*)::int FROM _scouting_report_audience(r.id)) ELSE 0 END,
         CASE WHEN s.sent THEN (SELECT count(*)::int FROM _scouting_report_audience(r.id) a
                                  JOIN scouting_report_reads rd ON rd.report_id = r.id AND rd.user_id = a.user_id)
              ELSE 0 END
    FROM scouting_reports r
    LEFT JOIN playlists p ON p.id = r.playlist_id
    CROSS JOIN LATERAL (
      SELECT EXISTS (SELECT 1 FROM scouting_report_recipients rr WHERE rr.report_id = r.id) AS sent
    ) s
   WHERE r.user_id = (SELECT auth.uid())
     AND r.revoked_at IS NULL
     AND r.expires_at > now()
   ORDER BY r.updated_at DESC;
$$;

GRANT EXECUTE ON FUNCTION get_my_sent_scouting_reports() TO authenticated;
REVOKE EXECUTE ON FUNCTION get_my_sent_scouting_reports() FROM PUBLIC, anon;

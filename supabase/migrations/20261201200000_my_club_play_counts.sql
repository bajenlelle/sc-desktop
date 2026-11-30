-- My club play counts: how many highlight-worthy plays a league player has in
-- the games a club has in Scoutable, for the mobile My highlights screen
-- ("14 plays in 3 of your club's games: 9 baskets, 3 steals, 2 blocks").
--
-- Players can't read a club's matches or play_by_play_events (RLS keeps
-- shared playlists from exposing whole games, 20260813000003), so this definer
-- function answers with aggregates only, never rows, and only to a member of
-- the club. The numbers are the league's public box-score facts.
--
-- A play is what the desktop Highlights page offers
-- (packages/shared/lib/highlight-picks.ts): a made 2pt or 3pt, a block, or a
-- steal; a steal whose next made basket in the same period, within 10 s of
-- wall clock, is the same player's counts once, as that basket. Plays without
-- a wall-clock time are left out (they can't be placed in a video), and so
-- are Profixio plays (their player ids aren't Genius person ids). The parts
-- add up to plays: a folded steal is counted among the baskets only. A game two
-- coaches imported counts once (one match per source game), and sample and
-- archived games don't count.

CREATE OR REPLACE FUNCTION my_club_play_counts(p_org_id uuid, p_person_id text)
RETURNS TABLE (plays integer, games integer, baskets integer, steals integer, blocks integer)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM org_memberships WHERE user_id = v_uid AND org_id = p_org_id) THEN
    RAISE EXCEPTION 'not_member' USING ERRCODE = '42501';
  END IF;
  IF p_person_id IS NULL OR p_person_id !~ '^[0-9]{1,12}$' THEN
    RAISE EXCEPTION 'bad_person_id' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  WITH club_games AS (
    SELECT DISTINCT ON (coalesce(m.source_game_id, m.id)) m.id
    FROM matches m
    WHERE m.org_id = p_org_id AND NOT m.is_demo AND m.archived_at IS NULL
    ORDER BY coalesce(m.source_game_id, m.id), m.created_at, m.id
  ),
  timed AS (
    SELECT e.match_id, e.event_id, e.type, e.period, e.real_world_time,
           (e.type IN ('2pt', '3pt') AND e.is_successful = 1) AS made,
           (e.player->>'playerId' = p_person_id AND coalesce(e.player->>'source', 'genius') <> 'profixio') AS mine
    FROM play_by_play_events e
    JOIN club_games g ON g.id = e.match_id
    WHERE e.real_world_time IS NOT NULL
      AND e.type IN ('2pt', '3pt', 'steal', 'block')
  ),
  my_plays AS (
    SELECT t.match_id, t.type, t.made,
           -- a steal that turns into this player's own basket is that basket's play
           (t.type = 'steal' AND coalesce((
             SELECT n.mine FROM timed n
             WHERE n.match_id = t.match_id AND n.period = t.period AND n.made
               AND n.real_world_time >= t.real_world_time
               AND n.real_world_time <= t.real_world_time + interval '10 seconds'
               AND (n.real_world_time, n.event_id) > (t.real_world_time, t.event_id)
             ORDER BY n.real_world_time, n.event_id
             LIMIT 1
           ), false)) AS folded
    FROM timed t
    WHERE t.mine AND (t.made OR t.type IN ('steal', 'block'))
  )
  SELECT count(*) FILTER (WHERE NOT folded)::integer,
         count(DISTINCT match_id)::integer,
         count(*) FILTER (WHERE made)::integer,
         count(*) FILTER (WHERE type = 'steal' AND NOT folded)::integer,
         count(*) FILTER (WHERE type = 'block')::integer
  FROM my_plays;
END;
$$;

REVOKE ALL ON FUNCTION my_club_play_counts(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION my_club_play_counts(uuid, text) TO authenticated;

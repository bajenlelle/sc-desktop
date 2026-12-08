-- Every player's line in one finished game, as the `genius` function's
-- player_games action reads it from the federation's public box-score page
-- (packages/shared/lib/hosted-stats.ts parses it; no Warehouse quota). One row
-- per game, written once the game is COMPLETE and kept: a finished box score
-- doesn't change, and one fetch serves every player of both teams.
--
-- Written and read only by the function (service role): RLS on, no policies,
-- nothing granted to clients.

CREATE TABLE genius_box_score_cache (
  match_id       bigint PRIMARY KEY,
  competition_id integer NOT NULL,
  players        jsonb NOT NULL,        -- { personId: { teamId, number, line: GameLine } }
  fetched_at     timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE genius_box_score_cache ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE genius_box_score_cache FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE genius_box_score_cache TO service_role;

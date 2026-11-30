-- Every player's season averages per Genius competition, as the `genius`
-- function's player_season action reads them from the federation's public
-- statistics page (packages/shared/lib/hosted-stats.ts parses it). One row per
-- competition, refreshed at most every six hours, so a phone asking for one
-- player's season never downloads the league's page itself.
--
-- Written and read only by the function (service role): RLS on, no policies,
-- nothing granted to clients.

CREATE TABLE genius_player_stats_cache (
  competition_id integer PRIMARY KEY,
  players        jsonb NOT NULL,        -- { personId: HostedSeasonPlayer }
  fetched_at     timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE genius_player_stats_cache ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE genius_player_stats_cache FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE genius_player_stats_cache TO service_role;

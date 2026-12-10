-- ============================================================================
-- Cloud games: Supabase starts the job every quarter hour
--
-- The cloud-games workflow (docs/cloud-games.md) had a GitHub `schedule` of
-- every 15 minutes, but GitHub started it on schedule once in its first day
-- (scheduled runs are delayed or dropped under load; this repo's nightly job
-- also ran 5-7 hours late). pg_cron here runs on time, so it starts the
-- workflow through GitHub's workflow_dispatch API instead.
--
-- Setup, or the job no-ops silently:
--   A fine-grained GitHub token (bajenlelle/sc-desktop only, Actions: read and
--   write) in Vault:  SELECT vault.create_secret('<token>', 'github_dispatch_token');
--   Rotate it:        SELECT vault.update_secret(id, '<new token>')
--                       FROM vault.secrets WHERE name = 'github_dispatch_token';
-- Switching app_config.cloud_games_pilot off stops the dispatching too.
-- ============================================================================

CREATE OR REPLACE FUNCTION run_cloud_games_dispatch()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_enabled boolean;
  v_token text;
BEGIN
  SELECT (value::jsonb ->> 'enabled')::boolean INTO v_enabled
    FROM app_config WHERE key = 'cloud_games_pilot';
  IF v_enabled IS NOT TRUE THEN RETURN; END IF;  -- pilot off or not configured

  SELECT decrypted_secret INTO v_token
    FROM vault.decrypted_secrets WHERE name = 'github_dispatch_token';
  IF v_token IS NULL OR v_token = '' THEN RETURN; END IF;  -- no token yet

  PERFORM net.http_post(
    url     := 'https://api.github.com/repos/bajenlelle/sc-desktop/actions/workflows/cloud-games.yml/dispatches',
    headers := jsonb_build_object(
      'Authorization',        'Bearer ' || v_token,
      'Accept',               'application/vnd.github+json',
      'X-GitHub-Api-Version', '2022-11-28',
      'User-Agent',           'scoutable-cloud-games-dispatch',
      'Content-Type',         'application/json'
    ),
    body    := jsonb_build_object('ref', 'main')
  );
EXCEPTION WHEN OTHERS THEN
  -- A missed quarter hour is caught by the next one; never raise into cron.
  RAISE WARNING '[cloud-games] run_cloud_games_dispatch failed: %', SQLERRM;
END;
$$;

REVOKE ALL ON FUNCTION run_cloud_games_dispatch() FROM PUBLIC, anon, authenticated;

-- Off the busy quarter-hour marks. Scheduling by name replaces an earlier one.
SELECT cron.schedule(
  'cloud-games-dispatch',
  '7,22,37,52 * * * *',
  'SELECT run_cloud_games_dispatch()'
);

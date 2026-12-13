-- Whether the league's stats for a coach's copy of a game look whole
-- (packages/shared/lib/feed-check.ts; docs/game-view.md, "The Games page").
--
-- When the scorer's table loses its stats program, the Genius feed stops
-- part-way, misses a stretch, or ends on a score that isn't the official one.
-- The genius function checks every feed it serves; the desktop keeps the
-- result with each copy it imports or opens, and the Games page and the game
-- view say so. {ok, issues[], lastPlay?, feedScore?, officialScore?}; null =
-- not checked yet (every game imported before this). Written by the owner
-- like library_summary, through the table's existing policies.

ALTER TABLE public.matches ADD COLUMN IF NOT EXISTS stats_check jsonb;

-- A handful of issues at most (feed-check.ts lists five gaps at the most).
ALTER TABLE public.matches DROP CONSTRAINT IF EXISTS matches_stats_check_size;
ALTER TABLE public.matches
  ADD CONSTRAINT matches_stats_check_size CHECK (stats_check IS NULL OR pg_column_size(stats_check) < 4096);

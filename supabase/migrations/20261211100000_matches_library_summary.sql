-- What the desktop's Games page knows about a game before it is opened
-- (packages/shared/lib/library-summary.ts): its final score and what may be
-- wrong with its video against its stats (jumps, quarters that overlap, plays
-- past the end). Written by the owner's desktop (the import, the game view,
-- the Games page's background check) and by the cloud-games function for the
-- games it puts into a coach's library. The owner's existing row policies
-- cover it; nothing else reads it. Released desktops never write it
-- (saveMatch names its columns), so they leave it as it is.
ALTER TABLE public.matches ADD COLUMN IF NOT EXISTS library_summary jsonb;

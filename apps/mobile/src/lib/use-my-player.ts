/**
 * The signed-in player's own league identity for chrome that shows their face
 * (the account button). Built on useMyLeaguePlayer, which every screen shares.
 */
import { MEDIA_BASE, playerPhotoUrl } from "@scoutable/shared/lib/player-photos";
import { useMyLeaguePlayer } from "@/lib/use-my-league-player";

/** The league portrait of the signed-in player, once the app knows which player they are. */
export function useMyPhotoUrl(): string | null {
  const { player } = useMyLeaguePlayer();
  return player?.photoKey ? playerPhotoUrl(MEDIA_BASE, player.photoKey, "S1") : null;
}

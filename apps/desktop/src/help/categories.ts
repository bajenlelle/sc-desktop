import type { ComponentType } from "react";
import {
  Download,
  FileText,
  Film,
  ListVideo,
  Rocket,
  Share,
  Tag,
  Timer,
  UserRound,
  Users,
} from "lucide-react";

/**
 * The help center's categories, by what a coach wants to do (not by page),
 * in the order the Help home shows them. An article names its category by
 * `id` in its front matter (`help/articles/*.md`).
 */
export interface HelpCategory {
  id: string;
  title: string;
  description: string;
  icon: ComponentType<{ className?: string }>;
  /** Only for coaches in a club on Franchise: hidden from everyone else, search included. */
  franchiseOnly?: boolean;
}

export const HELP_CATEGORIES: readonly HelpCategory[] = [
  { id: "getting-started", title: "Getting started", description: "Your first game, from import to a finished video", icon: Rocket },
  { id: "importing", title: "Import a game", description: "League games, your recording and the tip-off", icon: Download },
  { id: "sync", title: "Sync video", description: "When clips start too early or too late", icon: Timer },
  { id: "game-view", title: "The game view", description: "Watch the whole game and collect plays", icon: Film },
  { id: "playlists", title: "Clips & playlists", description: "Trim, note, draw and order your clips", icon: ListVideo },
  { id: "labels", title: "Labels", description: "Your own tags on clips, one key away", icon: Tag },
  { id: "reports", title: "Scouting reports", description: "A report on an opponent, built from clips", icon: FileText },
  { id: "export", title: "Export", description: "Save a playlist as a video", icon: Share },
  { id: "account", title: "Account & plans", description: "Imports left, plans and your profile", icon: UserRound },
  { id: "franchise", title: "Franchise", description: "Invite your club and share with your players", icon: Users, franchiseOnly: true },
];

export const HELP_CATEGORY_ORDER = HELP_CATEGORIES.map((c) => c.id);

/** The articles the Help home lists under "Popular articles", by slug. */
export const POPULAR_HELP_ARTICLES: readonly string[] = [
  "import-a-game",
  "fix-clip-timing",
  "collect-plays",
  "export-a-playlist",
  "label-clips",
];

# Web design system

How the web app looks and behaves since the December 2026 redesign (three rounds on
`feat/player-games`, researched against Strava, Airbnb, Notion, Linear, Instagram Stories,
Spotify's queue and the NBA app). It supersedes the colour and selection rules in
[web-design-audit.md](web-design-audit.md); the shell, type scale and motion from that audit
still hold. Use this for every new screen and feature on the web and, since 2026-12-09, in the
mobile app (section 9 says what differs there). The desktop has its own audit and has taken the
ink controls.

The `apple-design` skill still applies (springs, response on press, reduced motion). This
document adds the house look on top of it.

## 1. The test

Screens that work all have **a picture to anchor the eye** (a league portrait, a club crest, a
real video frame, a big number), **short labels** and **real data**. Screens that feel dull or
"AI-made" are built like iOS Settings:
- text-only rows;
- a grey meta line cut off with "…";
- grey explanatory paragraphs;
- placeholders (an initials circle, an empty ring, a hash-coloured box);
- controls borrowed from settings apps;
- every element at the same weight.

Before shipping a screen, check:

1. Does every row or card have a picture anchor? If not, can it get one (see section 6)?
2. Is there one hero on the screen, and only one?
3. Is each row's meta a single line, with nothing repeated on every row?
4. Is there any paragraph that explains the UI? Cut it, or fold it behind "Hur fungerar det?".
5. Is anything cyan that isn't the brand, a link or a focus ring?
6. Is there one primary action, in ink?
7. Is it in Swedish and English, and does it work at 375 px, in light and dark, and with reduced motion?

## 2. Colour

Tokens live in `apps/web/src/app/globals.css` (base theme; the optional themes in `themes.css`
keep their own palettes).

- **Ground:** near-neutral grey, never navy. Dark follows Notion's shades: the page
  `oklch(0.218 0.002 70)` (#191919), the sidebar and cards a step lighter (#202020), menus and
  popovers another (#252525); surfaces differ by lightness only. Light is white with warm
  near-black text (`oklch(0.235 0.004 70)`, Airbnb's #222).
- **Ink is the action colour.** Primary buttons (`Button` default and `size="xl"`) are
  foreground on background: black in light, white in dark.
- **Selected state is ink:**
  - chips and segmented pills use `bg-foreground text-background`;
  - a chosen tile, team or player gets a 2 px ink outline (`shadow-[inset_0_0_0_2px_var(--foreground)]`);
  - the current tab is foreground with a heavier icon.
- **Hover, press, current row and menu highlight are neutral fills:** `bg-fill-1` hover,
  `bg-fill-2` press, current row and menu highlight. Never cyan.
- **Cyan (`primary`) is the brand only:** the wordmark's dot, text links, focus rings
  (`ring-selection`), the upgrade celebration.
- **The team colour means "you".** It is read from the player's league photo
  (`useTeamColour`, `components/my-games/use-team-colour.ts`) and marks only their own things:
  - their card;
  - their season highs and the "Rekord" mark on the game it came in;
  - the ring around their face and their segments in the story bar;
  - "Du".
  A dark kit (or no photo) falls back to ink. On light grounds, use a light tint of it
  (`color-mix(in srgb, <hex> 22%, white)`) so a black kit still shows.
- Amber and green are status only (warning, success).

## 3. Type

The platform font for text (SF on Apple devices), at the two scales from the audit (macOS sizes
with a mouse, iOS sizes on touch).

- `type-title`: screen and sheet titles. Platform font, weight 680, tracking −0.024em, balanced
  wrap. Set the size where it's used: 28–34 px for a screen, 22–26 for a sheet or card.
- `type-hero`: Archivo Condensed (`--font-display`), weight 800, tabular figures. **One hero per
  screen**, for example:
  - a player's name on their card;
  - a big stat;
  - the play on the watch view's play card ("TREA I");
  - the step numbers on Get started;
  - the done screen's "KLART, ELISHA.".
  Never for ordinary titles.
- Row titles are 15–16 px semibold. Meta is one line in `text-callout` or `text-subheadline`,
  muted, with `nums`/`tabular-nums` on every figure.
- No weight above 700 in running text.

## 4. Shape, depth and motion

- **Radii:** 8 px for controls, 12 px for the big action button and posters, 14–16 px for
  media and cards, round for avatars and chips. The full-width pill is gone.
- **Depth:** no shadowed cards on content screens. Shadows are for things that float (menus,
  sheets, dialogs). Separators are 8 % hairlines.
- **Motion:** springs from `lib/motion.ts` (`snappy`, `standard`, `gentle`, and `settle`
  only after a flick or for a small reward). One entrance per screen. Under reduced motion, a
  cross-fade and nothing looping (the "now playing" bars stop).
- **Playful, in proportion:**
  - the player card tilts and shines under the pointer;
  - the shot dot springs onto the little court;
  - the end-of-playlist check springs in.
  - No confetti, mascots or streak guilt.

## 5. Components and patterns

| Need | Use | Where |
|---|---|---|
| The one action of a flow | `Button size="xl"` (ink, 50 px, 12 px corners) | `components/ui/button.tsx` |
| A focused step (onboarding, join, move) | `FocusedStep`: progress line at the top, title, content, bottom bar with "Tillbaka" as an underlined text button and the action on the right; `above` for a summary (the chosen team) | `components/ui/focused-step.tsx` |
| Choose who you are | `ChoiceTiles` with a `picture` of the app's own parts (`RolePicture`), ink outline when chosen | `components/auth/auth-frame.tsx`, `components/onboarding/role-picture.tsx` |
| Pick a team | `TeamPicker`: search, league chips, 38 px crests, ink outline; in a sheet (`TeamDialog`) without a box around the list, chosen team beside Spara | `components/team-picker.tsx`, `team-dialog.tsx` |
| Pick a person | A portrait grid (2 columns, 4:5, number and name on a shade), not a list of small avatars | `components/my-games/claim-player.tsx` |
| A finished first run | A full-bleed done screen: league photo multiplied over a tint of the team colour, first name in `type-hero`, one line, one button | `components/my-games/claim-done.tsx` |
| Filters | A row of chips (no counts unless the count is the point, e.g. "Dina 4"); `SegmentedControl` is separate ink pills | `components/ui/segmented-control.tsx` |
| On/off | `Switch`: ink when on, 51×31 on touch | `components/ui/switch.tsx` |
| A list of media | A poster grid (2 columns, 3 from 640 px): real frame, "Ny" label and progress on the frame, title max 2 lines, one meta line | `components/playlist/PlaylistFeed.tsx` |
| A list of plays or people | A face on every row (`PlayFace`, 40 px; ring in the team colour when it's yours), bold play, one meta line; watched rows dim with a check | `components/playlist/ClipRow.tsx`, `play-card.tsx` |
| Settings | `SectionLabel` + hairline rows on the page, label left and value right; explanations behind a disclosure | `components/profile-rows.tsx`, `components/ui/hairline-list.tsx` |
| Identity header | League photo for a player; otherwise the team's crest with the person's photo or initials as a badge | `components/profile-identity.tsx` |
| A checklist | Numbered steps (`type-hero` numeral), one line each, a picture from the app on the right, done steps fold to a check; only the next step has an action | `components/get-started-welcome.tsx` |
| Empty | `EmptyState` with a real picture or `ghost` rows in the finished shape, one action | `components/empty-state.tsx` |
| Big numbers | `type-hero`, or `DisplayNumber` for a count-up | `components/ui/display-number.tsx`, `components/my-games/season-numbers.tsx` |
| Something to share | A Story card and a transparent sticker, drawn on canvas | `lib/story-card.ts`, `components/my-games/share-card.tsx` |
| Watching clips | Story bar on the footage, play card under it, the coach's note as a speech bubble, Up next with "Stanna kvar", an end card | `components/playlist/watch-view.tsx` and its parts |

**Rewards sit on the content** (Strava's medals on the map). A season high is marked on the
number in the game log; a rank sits under the average it belongs to. Explanations go under the
numbers, as one plain sentence ("Senaste 5 matcherna: 13,2 poäng i snitt…").

## 6. Where pictures come from

- League portraits: `fetchPlayerPhotos` + `playerPhotoUrl` (`packages/shared/lib/player-photos.ts`). They are cut-outs on white, so put them on white, or multiply them over a light tint.
- Team crests: `TeamCrest` (`components/team-picker.tsx`). For a club: `findClubCrest` (`packages/shared/lib/club-crest.ts`). Genius CDN crests in a canvas go through `/api/crest`.
- Video frames: a `<video preload="metadata" src={url + "#t=1"}>` mounted when it nears the screen, with the crest centred until the frame shows (`posterClipUrl` in `packages/shared/lib/playlist-feed.ts`).
- Shots: `shotSpot` (`packages/shared/lib/watch-story.ts`) gives a position on a half court and the distance.
- The app itself: stills in `apps/web/public/get-started/`, cut from the promo films' app scenes.
- Never: stock photos, hash-coloured gradients, initials where a crest or photo exists, made-up people.

## 7. Copy

- Swedish first, English alongside. Use `useCopy(COPY)` with `messages/<area>.ts` (`Copy<T> = {sv, en}`); the server decides the language (`getLang`).
- Say what the person gets, in as few words as hold it. One meta line per row.
- Titles are questions or plain statements ("Vem är du?", "Klart, Elisha.").
- Optional steps say so ("Hoppa över").
- Platform admin pages stay in English.

## 8. Reference

- Before-and-after storyboards of the three rounds are kept outside the repository (they show real players and clubs).
- Research notes behind the rules are summarised in section 1; the sources were Linear's "How we redesigned the Linear UI" and 2026 refresh, Notion's page design update, Airbnb's 2025 app and Cereal, Strava's profile, Sticker Stats and Year in Sport, Instagram Stories, Spotify's queue, YouTube Up Next, Hudl and Veo player playlists.

## 9. The mobile app

Since 2026-12-09 (`design/mobile-ink`) the phone follows sections 1–7, adapted to native idioms.
The research behind the differences: Apple's HIG on tab bars, materials and haptics, WWDC25's
"Get to know the new design system", Linear's "A Linear spin on Liquid Glass", Google's Material 3
Expressive research, Strava, Spotify Wrapped, Instagram Stories and Sofascore.

- **Palette:** the base themes in `packages/shared/lib/themes.ts` (`THEME_TOKENS` scoutable-dark and
  scoutable-light) carry the web's values; `theme-derived.ts` gives the dark base its popover.
- **Navigation:** a frosted tab bar of the app's own (`components/shell/TabBar.tsx`), the same on iOS
  and Android, the way Linear did it for iOS 26:
  - blur with a hairline and a soft shadow, no refraction, solid under Reduce Transparency and on Android;
  - monochrome, the current tab in the text colour with a heavier stroke;
  - players: Spellistor · Rapporter · Jag; coaches: Delat av mig · Delat med mig · Rapporter;
  - a dot, not a count, for new items. The root bars lead with your face (`AccountButton`), which
    opens Settings; the club switcher lives on the Settings page.
  - Screens pad for the bar with `useTabBarSpace`.
- **Glass only for chrome:** bars, the search capsule, the player's controls. Never on content cards.
  Upright, the player's controls are one row on a shade, not a panel over the footage.
- **Type:** Inter for text (`titleStyle(size)` = the web's `type-title`), Barlow Condensed
  (`displayStyle`) for the one hero.
- **Pictures:**
  - `components/media/ClipFrame.tsx`: a real frame, grabbed from the clip file by expo-video
    (`lib/clip-frames.ts`: after `readyToPlay`, two at a time, 12 s timeout, kept for the session);
  - `components/media/PlayFace.tsx`: league portraits;
  - `TeamCrest`, and `findClubCrest` for a club by name.
- **Haptics only for meaning:**
  - a selection tick on a tab or chip change and a swipe that lands;
  - success when a claim saves or a playlist is finished.
- **Copy:** `lib/i18n.ts` (`useCopy`, `copyOf`), Swedish unless the phone's first language is English;
  copy per area in `lib/i18n/messages/`. Dates and decimals by hand in `lib/format-lang.ts` (Intl's
  data differs between iOS and Android). Shared with the web: `player-copy.ts`, `event-labels.ts`,
  `game-log-lines.ts` in `packages/shared/lib`.
- **The players' own page:** Me (`app/(app)/(tabs)/highlights/index.tsx`, route kept) is the web's
  /my-games:
  - claim yourself from the roster or the catalogue (`my_players`);
  - the card, the season, highs, form and the game log.
  - The reason to get the desktop app is a real highlight loop and an instruction, never a link
    or a button (App Store 3.1.3).
- **RN gotchas:**
  - Reanimated views ignore `className`;
  - `aspectRatio` on a `Pressable` collapses it, so give it a width and a height;
  - `mixBlendMode` isn't applied to expo-image (the card draws its number over the portrait at low
    opacity instead);
  - a JSX comment can't open a ternary branch.

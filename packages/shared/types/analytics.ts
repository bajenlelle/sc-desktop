/**
 * The shared product-analytics event vocabulary. Desktop and web fire into
 * one PostHog project (staging/prod split by an `environment` super
 * property), so event names must not fork between apps — add new events
 * here, never as app-local strings.
 *
 * Pure type, no runtime deps — analytics SDKs stay out of packages/shared
 * (same rule as error tracking, see scoutable/CLAUDE.md).
 */
export type AnalyticsEvent =
  // Lifecycle & identity
  | "app_started"
  | "signed_in"
  | "signed_up" // declared_role, surface (web | mobile; desktop sends none), lang, role_prefilled, utm_*
  // The account form didn't make an account. reason: missing_role | missing_name | password_short
  // (client checks) | email_taken | Supabase's error code (weak_password, over_email_send_rate_limit, …); surface
  | "signup_failed"
  // The first session after the email link (web, whichever app signed up). via: signup link type
  | "signup_confirmed"
  | "signed_out"
  | "signup_provider_clicked"
  | "login_provider_clicked"
  | "declared_role_selected"
  | "page_viewed"
  | "start_page_opened" // desktop: page, restored (the page the coach left on, or a fallback): where `/` sent the app
  // Welcome email (web + desktop). result: sent | too_soon | disabled | error
  | "welcome_link_resent"
  | "desktop_first_signin"
  // Your team (all apps). surface: step | profile | import
  | "team_step_shown" // role
  | "team_selected" // surface, league_id, team_name, suggested, spaces, includes_personal
  | "team_step_skipped"
  | "team_unlisted" // surface, spaces
  // Players' "Your games" (web, a player with no club)
  | "player_claimed" // via (preselect | roster | search), changed
  | "player_claim_skipped" // first run: "Who are you?" skipped (not in the list)
  | "my_games_viewed" // games, played, unknown
  | "my_game_opened" // status (played | dnp | unknown)
  | "story_card_opened" // kind (season | game)
  | "story_card_shared" // kind, method (share | download)
  | "ask_coach_tapped" // method (share | copy | by_hand: the text shown to copy)
  // Import funnel (desktop)
  | "game_synced" // …, picked_from (latest_card | team_list | all_list), team_game, provider (genius | profixio)
  | "game_sync_failed"
  | "sync_point_skipped"
  | "shared_clips_recut" // game_id, clips, failed, hidden, playlists: a sync change re-cut (or hid) moved shared clips
  | "import_view_changed" // view (team | all)
  // First-import guide (desktop). Every event carries trigger: auto (a first import) |
  // manual (Show guide). step: pick | video | tipoff | import; n: 1 to 4
  | "import_guide_started"
  | "import_guide_step_shown" // step, n
  | "import_guide_step_completed" // step, n, seconds
  | "import_guide_skipped" // step, how (skip = for good | hide = a manual showing closed | escape)
  | "import_guide_completed" // seconds
  | "demo_game_seeded"
  // Automatic tip-off detection (desktop import). Props in comments.
  // Tip-off flow (desktop). Every event carries surface (import | game_page). A suggestion's
  // source is a hint (stored by an earlier import of the recording) or auto (a fresh search).
  | "tipoff_hint_lookup" // hit, agreement, method, candidates
  | "tipoff_detect_started" // trigger, duration_s
  | "tipoff_detect_completed" // outcome, basis, confidence, seconds, elapsed_ms, api_calls, frames, view, user_activity (none = waited | seeked)
  | "tipoff_detect_failed" // error
  | "tipoff_detect_cancelled" // elapsed_ms, stage, reason (cancel_button | set_manually | left)
  | "tipoff_suggestion_accepted" // source, kind, seconds, method, agreement (was tipoff_hint_used in 0.6.17, hints only)
  | "tipoff_suggestion_dismissed" // source, kind, method, agreement (was tipoff_hint_rejected in 0.6.17, hints only)
  | "tipoff_suggestion_resolved" // path (lib/tipoff-analytics.ts), source, suggested_seconds, confirmed_seconds, delta_seconds, ms_since_link
  | "tipoff_hint_saved" // method
  // Player highlights (desktop Highlights page). Props in comments.
  | "highlight_page_opened" // has_player, games
  | "highlight_player_set" // changed
  | "highlight_suggestions_shown" // games, candidates, picked
  | "highlight_clip_toggled" // on, kind, rank
  | "highlight_framing_completed" // clips, ok, failed, checks, elapsed_ms, model, fallback
  | "highlight_framing_failed" // error
  | "highlight_crop_adjusted" // kind
  | "highlight_rendered" // clips, seconds, watermark, preset, and what it's made of (projectUsage: format, cuts, trimmed, cards, slows, freezes, replays, zooms, texts, framed_by_hand, music, music_placed)
  | "highlight_project_created" // preset, clips, games, framing
  | "highlight_project_opened" // preset, clips
  | "highlight_project_deleted"
  | "highlight_undo" // direction
  | "highlight_clip_cut" // seconds
  | "highlight_zoom_added"
  | "highlight_clip_split"
  | "highlight_drawing_saved" // shapes
  | "highlight_music_added"
  | "highlight_card_added"
  | "highlight_format_changed"
  | "highlight_view_changed" // view (review | timeline)
  | "highlight_suggestion_opened" // preset, hero (the large card), plays, seconds: a suggestion on the Highlights page made and opened
  | "highlight_made_from_playlist" // clips, cards, format, selection, and what was left out (unplaced, sample, statsCards, overLimit): Make a video… in a playlist
  // Quarter-by-quarter sync, for a video that skips the breaks (desktop). surface: import | game_page | editor
  | "sync_cut_detected" // surface, overrun_s
  | "sync_cut_mode_toggled" // surface, on, detected
  | "period_sync_set" // surface, period, anchor_kind, predicted_delta_s
  | "period_sync_skipped" // surface, period
  | "period_sync_cleared" // surface, period (all = every quarter)
  | "sync_fix_opened" // entry (clip_menu | this_clip | banner; in the game view game_now_bar | game_row_menu | game_check: Check sync's "It's off" | game_jump: checking the video's jumps)
  | "sync_fix_applied" // scope (quarter | play | game | clip; in the game view jump: from a jump in the video on, with lost (plays the jump lost) | play_only: the play alone, on the game | play: from the play on | narrowed: what looking at earlier plays moved after such a fix), period, delta_s; from the game view also surface (game_view), suggested (the app proposed that scope), plays (how many moved), late (the play was logged late)
  | "sync_first_basket_opened" // surface (import | game_page), from (link | strip: the suggestion's "Use the first basket"), baskets (how many the first quarter has)
  | "sync_first_basket_set" // surface, basket (1-based: which of the first quarter's baskets), after_tipoff_s, tipoff_s (negative: before the recording), footage_start (a jump into the game was found before the basket)
  | "sync_fix_removed" // kind (cut | own | all): a fix taken back in the game view, from the Fixes menu or a row's menu; surface (game_view)
  | "sync_fix_undone" // scope: the toast's Undo put the sync back; surface (game_view) from the game view
  // Check sync in the game view (desktop): one play of each part of the game, right or off
  | "sync_check_started" // entry (button | lane: a click on a part of the timeline's sync row | banner | jumps: the video's jumps, then parts = jumps, left = not answered), parts, left (parts without a check)
  | "sync_check_answered" // answer (right | off | another | skip; while narrowing also same: found where the shift puts it | own: found somewhere else), purpose (check | narrow: finding where a shift starts), period
  | "sync_check_finished" // left; purpose (jump) when the video's jumps were checked
  | "video_cut_scan_done" // source (shared: another coach's scan of the same recording | local: searched here), cuts, jumps (isolated cuts), seconds (search time, local only)
  | "sync_fix_peeked" // period: another quarter's play looked at inside Fix sync
  | "sync_cut_removed" // surface: a "From this play on" fix removed
  | "game_video_linked" // surface, relink (a file replaced another), found_nearby (the file found near the old one was used)
  | "game_relink_checked" // surface, verdict (same | different | unknown), delta_s: a relinked file's length against the one the sync was made on
  | "sync_hint_shown" // reason (past_end | looks_cut), clips
  | "sync_hint_dismissed" // reason
  | "sync_tip_shown" // the editor's one-time "Play a clip to check the timing" callout
  | "sync_tip_dismissed" // how (got_it | fix_sync)
  // Playlist production (desktop)
  | "playlist_created"
  | "clip_added_to_playlist" // playlist_id, match_id; from the game view also surface (game_view), via (row | now_bar | bulk | menu | selection), moment, to_target (it went to the "Adding to" playlist)
  | "clip_trimmed" // desktop trim handles (props: playlist_id, in_changed, out_changed, length_seconds; via: report from the report's Edit clip)
  | "playlist_filtered"
  | "clips_grouped"
  | "clips_ungrouped"
  | "text_card_inserted"
  | "stats_card_inserted"
  | "stats_card_suggestion_dismissed"
  | "clip_note_set" // length, lines, cleared: the editor saved a clip's note (shown on the clip)
  | "clip_drawing_set" // shapes, spotlights, arrows, zones, walls, visions, texts, names, hold_seconds, stepped, drawings_on_clip, removed: the editor saved a drawing on a clip
  | "clip_slow_motion_set" // rate, length_seconds, sections_on_clip, removed: the editor saved a slow-motion section
  // Scouting report (lib/scouting-report.ts, lib/report-draft.ts). origin: "web" from the web.
  | "scouting_report_started" // from (team_page | next_game | reports | playlist: the editor's New report, from its clips), opponent (league | typed | none), players, keys, game (bool)
  | "scouting_report_opened" // players, clips, has_draft, shared
  | "scouting_report_players_picked" // players (in the report after), added, removed, with_clips, from_leaders, sorted_by
  | "scouting_report_clip_moved" // to (player | team | out | in: put back), clips, via (drag | keys | menu | add_clips: the Add clips sheet), reorder (stayed in its section)
  | "scouting_report_clip_deleted" // clips, via (tile | panel | keys: ⌘⌫ in the Sections panel), undone (the toast's Undo)
  | "scouting_report_add_clips_opened" // from (toolbar | player | team | section), docked (the plays beside the report, else the sheet): the report's own Add clips
  | "scouting_report_duplicated" // from (list, report, next_game), clips, players, game: a copy of a report for meeting the team again
  | "scouting_report_saved_as_playlist" // clips: the report page's Save as playlist (a copy, in reading order)
  | "scouting_report_deleted" // own_clips (the report owned its clips: they went with it), was_live
  | "scouting_report_clips_added" // clips, to (sorted | player | team | section): added from the report's Add clips sheet
  | "scouting_report_clip_played" // via (tile | panel), source (local | shared | none)
  | "scouting_report_presented" // scope (section | report), via (heading | panel | tile | toolbar | menu), sections: the desktop's presentation mode started
  | "scouting_report_section_removed" // had_note, clips, undone
  | "scouting_report_number_changed" // cleared: the coach set or removed a player's shirt number in a report
  | "scouting_report_section_hidden" // section (keys | players | actions | profile | games | custom), hidden
  | "scouting_report_section_added" // section
  | "scouting_report_previewed" // players, clips (the share sheet opened)
  | "scouting_report_generated" // players, clips, shipped (clips cut for it), posters, regenerated, seconds, plan (the space's tier), limited (free tier: one live report)
  | "scouting_report_sent" // teams, people (picked), reached (people the report reaches after): sent to players' phones
  | "scouting_report_update_notified" // people: the coach told players about an update
  | "scouting_report_read" // a player opened a report sent to them, in the app (first open this session)
  | "scouting_report_failed" // stage (ship | posters | publish), error
  | "scouting_report_cancelled" // stage
  | "scouting_report_link_copied" // method (button | qr)
  | "scouting_report_revoked" // via (sheet | limit | list)
  | "scouting_report_list_action" // action (open | copy | browser | stop | share_again | show_clips), status (live | expired | stopped | draft): a row's action on the Reports page
  | "scouting_report_limit_reached" // source (check | publish): the share sheet showed the one-report limit
  | "scouting_report_page_viewed" // valid, reason (not_found | expired | revoked) — fired by the public page
  | "scouting_report_pdf_saved" // fired by the public page's Save as PDF
  | "scouting_report_footer_clicked" // fired by the public page's "Made with Scoutable"
  | "folder_created"
  | "label_created"
  | "filter_preset_saved" // surface (add_clips | game_view | team_plays | playlist), groups (how many groups it holds)
  | "filter_preset_applied" // surface
  | "label_applied" // bulk; surface (game_view) where it isn't the editor
  | "label_picked" // by (key | pointer | repeat: the game view's "same label again" | hotkey: the label's own key, position then its key), position (row in the picker), recent (from its Recent group), searched, created: a label put on from the label picker or by a key
  | "label_key_set" // slot (1–9, 0 when taken away), replaced (the key was another label's): a label given its key
  // Game view (desktop /matches/:id: the whole game, its plays and its timeline; docs/game-view.md)
  | "game_view_opened" // plays, synced, video (ok | missing | unreadable | none | remote), score (plays | feed | none), timeouts, entry (library | details | link | tab | library_tab: a game marked Open in the Library | picker: the tab bar's + | search: the search over the space), restored (came back with filters or a quarter zoom), is_demo
  // A coach's own clips (docs/custom-clips.md). created: via (button | key | row | io | play | editor: the editor's New clip from game… | highlight_cut: Cut from the game in the highlight editor, sent with length_s only), prefill (possession | fixed | io | play),
  // length_s, in_moved, out_moved (whether the coach moved the edge the composer proposed), labels, players, named, and_add.
  | "custom_clip_created"
  // edited: length_s, range_changed, labels, players, named. deleted: via (row | key | menu | now_bar), in_playlists.
  | "custom_clip_edited"
  | "custom_clip_deleted"
  // The composer closed without saving: prefill, seconds_open, changed (the coach had moved an edge, named, labelled or said who).
  | "custom_clip_cancelled"
  // A discarded clip brought back with its toast's Undo.
  | "custom_clip_restored"
  // The composer's mode menu or [ ]: mode (possession | play | before | after).
  | "custom_clip_mode"
  | "game_view_seeked" // via (row | timeline | key | marker | quarter | transport | now_bar | scrubber: the player's own bar | timeline_drag | wheel: a sideways swipe), kind (play | time | timeout | period | run), period; a drag or a swipe is one event, sent when it ends
  | "game_timeline_layer_toggled" // layer (runs | timeouts | lead | clutch), shown (after the toggle), via (button | menu): Show on timeline in the game view
  | "game_view_filtered" // team, moment, groups (the Filter bar's active fields: types, players, shots, situations, quarters, moment, labels), on_court, picked (the plays behind a number in Stats), visible
  | "plays_filtered" // surface (team_plays | add_clips), groups (the Filter bar's active fields), visible: a filter change in a list of plays other than the game view's, once the coach has stopped changing it
  | "game_view_closed" // seconds_played, clips_added, labels_applied
  | "game_stats_viewed" // entry, has_shots (shot positions stored), has_lineups (fives stored), plays, minutes_source (box: the league's box score | stints: from the fives | none), season (shown | none: not a Genius game or not in its season | failed), season_gaps (captions the factor bars wrote)
  | "game_stats_plays_opened" // kind (player_stat | team_stat | shot | zone | lineup | quarter | run), stat, plays
  | "game_stats_season_shown" // the players' table switched to the league's season averages
  | "game_tab_switched" // via (sidebar: a row of Open games | key: ⌃Tab | menu: Show Next/Previous Game Tab, Close Tab | picker: the + chose an open game | title_menu: the game title's menu with the sidebar hidden | window_menu: a game in the Window menu), tabs (how many are open), from_game (false: from another page, back to a game)
  | "game_tab_closed" // via (button: the row's × | middle_click | menu: Close Tab, ⌘W or Ctrl+W | key: Delete on the row | tab_menu: the row's own menu | close_others: every other tab, one event), tabs (how many are left), from_game
  | "game_opened_from_playlist" // via (subtitle: the editor's one game named | subtitle_menu: one of its "N games" | clip_menu: a row's Show in Game | menu: Go > Show Clip in Game, ⌘G | watch_caption: the game under a shared playlist's footage | new_clip | edit_clip: a coach's own clip's Edit clip…), at_play (opened at the clip's play), games (in the playlist)
  // Search over a space (desktop ⌘K or Ctrl+K; docs/search.md). What was typed is never sent.
  | "search_opened" // via (shortcut: ⌘K, Ctrl+K or Go > Search… | sidebar)
  | "search_result_opened" // kind (playlist | report | game | team), from (recent | newest: nothing opened here yet | results), position (row from the top, 0 first), query_length
  | "game_tab_reopened" // tabs (how many are open): Reopen Closed Tab, or the Reopen of the made-room notice
  | "game_tabs_reordered" // tabs: an open game's row was dragged to another place
  | "collect_target_set" // source (existing | new), shared, via (toolbar | row | now_bar | bulk | menu | selection)
  | "collect_undone" // via (toast | row), clips
  | "collect_sent" // clips, target (it was the "Adding to" playlist), in_place (true: cut and uploaded from the game view; absent: opened the editor to upload what was held)
  | "game_marks_filled" // outcome (filled | unsaved | failed | skipped), timeouts, error
  | "stats_check_flagged" // the game view found the league's stats incomplete or updated since import (lib/feed-check.ts): kinds
  | "stats_updated" // Update game in the game view's stats banner: ok (the league's check after the update)
  | "import_stats_flagged" // the import picker's game has incomplete league stats: kinds
  // The Teams pages (docs/teams.md)
  | "team_page_viewed" // once per open when the season is in: league, season, games (played), library_games, keys (sentences shown), own_team, from (teams | game | search | team | open_teams: a row of the sidebar's Open teams | other)
  | "team_page_action" // action (open_game | import | open_team | show_all_players | show_all_games | watch_all | watch_key | watch_shots | watch_player); key (end.metric) for watch_key, zone for watch_shots
  | "teams_league_changed" // league, season: the Teams page's league pop-up
  | "team_plays_viewed" // once per open of a team's Plays when its games are read: games, plays (on the side shown), from (switch | watch_all | key | shots | player), side (with | without)
  | "team_tab_closed" // via (button: the row's × | middle_click | key: Delete on the row | tab_menu: the row's own menu | close_others: every other team, one event), tabs (how many are left)
  | "team_tabs_reordered" // tabs: an open team's row was dragged to another place
  // Distribution & virality
  | "video_exported"
  | "playlist_shipped"
  | "playlist_ship_failed"
  | "playlist_shared"
  | "highlight_sent_to_phone"
  | "highlight_page_viewed"
  | "highlights_pitch_viewed" // mobile My highlights, once per visit: personalised (the player was found on their team's roster)
  | "highlights_nudge_shown" // mobile: the "make it your highlight" card at a finished playlist; clips (the player's clips in it)
  | "highlights_nudge_opened" // ...its See how, to My highlights
  | "highlights_nudge_dismissed" // ...its Not now
  | "highlight_saved"
  | "highlight_link_shared" // the public highlight page's Share: method (share | copy)
  | "highlight_footer_clicked" // ...its "Make your own with Scoutable" link to the landing page
  | "invite_link_viewed"
  | "invite_link_copied"
  | "invite_emails_sent"
  | "org_joined"
  | "team_joined"
  | "app_download_clicked" // { surface: "join" | "banner" }: a player sent to /get-the-app
  // Consumption & engagement (web + desktop players)
  | "playlist_opened"
  | "clip_watched"
  | "reminder_sent"
  // Push notifications (mobile)
  | "notification_prompt_shown"
  | "notification_permission_granted"
  | "notification_permission_denied"
  | "notification_opened"
  // Onboarding
  | "checklist_opened"
  | "onboarding_step_clicked"
  | "onboarding_dismissed"
  | "onboarding_completed"
  // Player cross-space guidance (desktop club feed → personal space)
  | "player_welcome_cta"
  | "player_welcome_dismissed"
  | "player_feed_personal_space_link"
  // Clip browser
  | "clip_leaders_used" // player picked from the Leaders popover (props: metric)
  | "clip_browser_opened" // the Add clips sheet opened; start (remembered | most_clips | newest), games_in_playlist
  | "clip_browser_games_set" // games (how many), via (pick | toggle | latest | team)
  | "clip_browser_source_set" // a report's Add clips switched source: source (games | playlists)
  | "clip_browser_playlist_opened" // a playlist opened as the source: via (row | search), clips, recent (the one marked Just added)
  // Device registry & gate
  | "device_identity_migrated" // legacy random-uuid row collapsed into a hardware id
  | "device_gate_hit" // touch returned blocked (flag on)
  | "device_removed" // per-device Remove, from profile or the gate screen
  | "device_gate_resolved" // gate unblocked after removing a device
  | "device_gate_signed_out" // user bailed out of the gate via sign out
  // App updates (desktop; lib/updates.ts). Every event carries from_version: the version the
  // update was offered to or started from. Installing ends the app, so how it went is told by
  // the next start (lib/update-outcome.ts).
  | "update_offered" // version, via (startup | recheck | manual): the sidebar card showed a release
  | "update_dismissed" // version: the card was closed
  | "update_install_started" // version, retry (Try again after a failure)
  | "update_install_failed" // version, stage (download | install | relaunch | after_restart: the next start still ran the old version), error; after_restart also seconds
  | "update_installed" // version (the one now running), seconds (from the install to this start)
  | "update_check_failed" // via (startup | recheck | retry | manual), error: a check didn't reach the update server; a silent check reports only the first failure in a row (its tries again, 2/10/30 min apart, send none)
  // Monetization funnel
  | "upgrade_gate_hit"
  | "upgrade_clicked"
  | "plan_upgraded"
  | "subscription_started" // server-side (Stripe webhook)
  | "subscription_canceled" // server-side (Stripe webhook)
  // Player purchases (single games, one-time; the season pass is dormant since
  // 2026-10-23). The purchase sheet opening still fires upgrade_gate_hit so
  // the existing funnel continues.
  | "player_checkout_started" // props: kind, surface, own_team, trial_left, singles_left, role
  | "player_parent_link_shown" // "Pay with phone" QR/link opened
  | "player_purchase_seen" // the app noticed the paid purchase; props: kind
  | "season_pass_moved" // props: from_team, to_team
  | "player_purchase_completed" // server-side (apps/web player webhook); props: kind, quantity, amount, currency
  | "player_purchase_refunded" // server-side (apps/web player webhook)
  | "checkout_started" // landing page
  | "download_clicked" // landing page + web My Highlights — always key it on
                       // `placement`; a second property shape (it was `source`
                       // here) lands every click in the "None" bucket of any
                       // placement breakdown, since all apps share one project
  // Org management & account
  | "team_created"
  | "member_removed"
  | "member_promoted"
  | "watermark_toggled"
  | "free_refill_granted" // /admin Free refills card; props: amount, emailed, forced
  | "color_theme_changed" // desktop/web/mobile Appearance surfaces; props: theme, mode
  | "account_delete_requested"
  // Move content to a club (desktop Settings, web Profile; web sends origin: "web")
  | "content_move_opened" // clubs (how many clubs the user can move into)
  | "content_moved" // games, playlists, folders, auto_games, merged, second_copies, select_all, club_plan
  | "content_move_failed"; // error

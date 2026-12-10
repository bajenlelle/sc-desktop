"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Folder, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { isStaffRole } from "@scoutable/shared/lib/orgs";
import { getLicenseState } from "@scoutable/shared/lib/license-state";
import {
  EMPTY_SELECTION,
  autoGameIds,
  buildMoveTree,
  clearGames,
  clearPlaylists,
  folderCheckState,
  isEverythingSelected,
  selectAllGames,
  selectAllPlaylists,
  summarizeSelection,
  toRequest,
  toggleFolder,
  toggleGame,
  togglePlaylist,
  type CheckState,
  type MoveTreeNode,
} from "@scoutable/shared/lib/space-move";
import { MoveError } from "@scoutable/shared/lib/space-move-db";
import type { MoveErrorToken, MovePreview, MoveResult, MoveSelection } from "@scoutable/shared/types/space-move";
import { useAuth } from "@/components/auth-context";
import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FocusedStep } from "@/components/ui/focused-step";
import { HairlineList, SectionLabel } from "@/components/ui/hairline-list";
import { trackEvent } from "@/lib/analytics";
import { useCopy, useLang } from "@/lib/i18n";
import { COACH_COPY, localeOf } from "@/lib/i18n/messages/coach";
import { pressable } from "@/lib/pressable";
import { getMoveToClubPreview, moveToClub } from "@/lib/space-move-db";
import { cn } from "@/lib/utils";
import { SpaceAvatar } from "@/components/space-avatar";

/** A checkbox that can show "some of these" (a partly ticked folder). */
function TriCheckbox({
  state,
  disabled,
  onToggle,
  label,
}: {
  state: CheckState;
  disabled?: boolean;
  onToggle: () => void;
  label: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = state === "mixed";
  }, [state]);
  return (
    <input
      ref={ref}
      type="checkbox"
      aria-label={label}
      checked={state === "checked"}
      disabled={disabled}
      onChange={onToggle}
      className="size-4 shrink-0 rounded accent-foreground disabled:opacity-60"
    />
  );
}

/** A club as spaces are drawn: a square tile with its crest, else its initial (teams are round). */
function ClubTile({ name, logoUrl }: { name: string; logoUrl?: string | null }) {
  if (logoUrl) return <SpaceAvatar name={name} personal={false} logoUrl={logoUrl} className="size-9 rounded-[9px]" />;
  return (
    <span className="flex size-9 shrink-0 items-center justify-center rounded-[9px] bg-[#161b24] font-[family-name:var(--font-display)] text-[18px] font-bold text-white [font-stretch:80%] dark:bg-[#f1f5f9] dark:text-[#161b24]">
      {name.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}

/**
 * Moving content from the personal space into a club, as one focused step:
 * the club in the title, what moves as rows on the page, and the one action
 * at the bottom, which names what it moves. After a move the action opens
 * the club until something new is ticked.
 */
export default function MoveToClubPage() {
  const router = useRouter();
  const t = useCopy(COACH_COPY);
  const { lang } = useLang();
  const { myOrgs, activeOrgId, setActiveOrg } = useAuth();

  const clubs = useMemo(
    () =>
      myOrgs
        .filter((o) => !o.isPersonal && isStaffRole(o.role))
        .map((o) => ({ ...o, locked: getLicenseState(o.expiresAt) === "locked" }))
        .sort((a, b) => a.orgName.localeCompare(b.orgName, "sv", { sensitivity: "base" })),
    [myOrgs],
  );
  // The club the user picked, else the active space when it's one of them,
  // else the first one that isn't locked.
  const [chosenClubId, setChosenClubId] = useState<string | null>(null);
  const club =
    clubs.find((c) => c.orgId === chosenClubId) ??
    clubs.find((c) => c.orgId === activeOrgId && !c.locked) ??
    clubs.find((c) => !c.locked) ??
    clubs[0] ??
    null;
  const clubName = club?.orgName ?? "";

  const openedRef = useRef(false);
  useEffect(() => {
    if (openedRef.current || clubs.length === 0) return;
    openedRef.current = true;
    trackEvent("content_move_opened", { clubs: clubs.length, origin: "web" });
  }, [clubs.length]);

  const [loadedPreview, setPreview] = useState<MovePreview | null>(null);
  // Only the picked club's preview, and none for a locked club.
  const preview = club && !club.locked && loadedPreview?.target.orgId === club.orgId ? loadedPreview : null;
  /** The error token (or "unknown") and the club it was for; the words follow the reader's language. */
  const [loadError, setLoadError] = useState<{ token: MoveErrorToken; club: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [sel, setSel] = useState<MoveSelection>(EMPTY_SELECTION);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [moving, setMoving] = useState(false);
  const [result, setResult] = useState<{ clubId: string; clubName: string; result: MoveResult } | null>(null);

  const load = useCallback(async (orgId: string, name: string) => {
    setLoading(true);
    setLoadError(null);
    try {
      const p = await getMoveToClubPreview(orgId);
      setPreview(p);
      setSel(EMPTY_SELECTION);
    } catch (e) {
      setPreview(null);
      setLoadError({ token: e instanceof MoveError ? e.token : "unknown", club: name });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!club || club.locked) return;
    void load(club.orgId, club.orgName);
  }, [club?.orgId, club?.locked, load]); // eslint-disable-line react-hooks/exhaustive-deps

  const tree = useMemo(() => (preview ? buildMoveTree(preview) : { roots: [], unfiled: [] }), [preview]);
  const summary = useMemo(() => (preview ? summarizeSelection(tree, preview, sel) : null), [tree, preview, sel]);
  const auto = useMemo(() => (preview ? autoGameIds(preview, sel) : new Set<string>()), [preview, sel]);
  const nothingSelected = !summary || (summary.games === 0 && summary.playlists === 0 && summary.folders === 0);
  const empty = preview !== null && preview.playlists.length === 0 && preview.games.length === 0 && preview.folders.length === 0;
  const dateFormat = useMemo(
    () => new Intl.DateTimeFormat(localeOf(lang), { day: "numeric", month: "short", year: "numeric" }),
    [lang],
  );

  function formatGameDate(date: string | null): string | null {
    if (!date) return null;
    const d = new Date(`${date}T12:00:00`);
    return Number.isNaN(d.getTime()) ? null : dateFormat.format(d);
  }

  async function handleMove() {
    if (!preview || !club || moving) return;
    const req = toRequest(tree, preview, sel);
    const s = summarizeSelection(tree, preview, sel);
    setMoving(true);
    try {
      const res = await moveToClub(club.orgId, req);
      trackEvent("content_moved", {
        games: res.gamesMoved + res.gamesMerged,
        playlists: res.playlistsMoved,
        folders: s.folders,
        auto_games: s.autoGames,
        merged: res.gamesMerged,
        second_copies: res.gamesKeptSeparate,
        select_all: isEverythingSelected(preview, sel),
        club_plan: club.planTier,
        origin: "web",
      });
      setConfirmOpen(false);
      setResult({ clubId: club.orgId, clubName: club.orgName, result: res });
      void load(club.orgId, club.orgName);
    } catch (e) {
      const token = e instanceof MoveError ? e.token : "unknown";
      trackEvent("content_move_failed", { error: token, origin: "web" });
      toast.error(t.moveError(token, club.orgName));
      setConfirmOpen(false);
      if (token === "not_movable" || token === "demo_not_movable" || token === "folder_has_other_space_content") {
        void load(club.orgId, club.orgName);
      }
    } finally {
      setMoving(false);
    }
  }

  // The web has no library or playlist editor: the moved content is worked
  // on in the desktop app. Switching space here still lands the user in the
  // club, where its shared playlists and settings live.
  function openClub(orgId: string) {
    setActiveOrg(orgId);
    router.push("/my-playlists");
  }

  const rowClass = "flex min-h-[52px] cursor-default items-center gap-3 py-2 pr-4 lg:pr-1";

  const renderFolder = (node: MoveTreeNode) => {
    const state = folderCheckState(tree, sel, node.folder.id);
    return (
      <div key={node.folder.id}>
        <label className={rowClass} style={{ paddingLeft: 16 + node.depth * 22 }}>
          <TriCheckbox
            state={state}
            label={t.selectFolder(node.folder.name)}
            onToggle={() => setSel((s) => toggleFolder(tree, s, node.folder.id))}
          />
          <Folder className="size-4 shrink-0 text-muted-foreground" />
          <span className="truncate text-[15px] font-semibold text-foreground">{node.folder.name}</span>
        </label>
        {node.children.map(renderFolder)}
        {node.playlists.map((p) => renderPlaylist(p, node.depth + 1))}
      </div>
    );
  };

  const renderPlaylist = (p: MovePreview["playlists"][number], depth: number) => (
    <label
      key={p.id}
      className={cn(rowClass, sel.playlistIds.has(p.id) && "bg-fill-1")}
      style={{ paddingLeft: 16 + depth * 22 }}
    >
      <TriCheckbox
        state={sel.playlistIds.has(p.id) ? "checked" : "unchecked"}
        label={t.selectPlaylist(p.name)}
        onToggle={() => setSel((s) => togglePlaylist(tree, s, p.id))}
      />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[15px] font-semibold text-foreground">{p.name}</span>
        <span className="text-callout text-muted-foreground">
          {[t.clipsN(p.clipCount), p.matchIds.length > 0 ? t.brings(p.matchIds.length) : null].filter(Boolean).join(" · ")}
        </span>
      </span>
    </label>
  );

  const selectToggle = (anySelected: boolean, clear: () => void, all: () => void) => (
    <Button variant="ghost" size="xs" className="text-muted-foreground" onClick={anySelected ? clear : all}>
      {anySelected ? t.clear : t.selectAll}
    </Button>
  );

  // The one action: move what's ticked; after a move, open the club until something new is ticked.
  const showOpen = !!result && nothingSelected;
  const action =
    clubs.length === 0 || !preview || empty ? undefined : showOpen ? (
      <Button size="xl" onClick={() => openClub(result.clubId)}>
        {t.openClub(result.clubName)}
      </Button>
    ) : (
      <Button size="xl" disabled={nothingSelected || club?.locked} onClick={() => setConfirmOpen(true)}>
        {nothingSelected || !summary ? t.chooseWhat : t.moveItems(summary.games, summary.playlists, summary.folders)}
      </Button>
    );

  return (
    <FocusedStep
      onBack={() => router.push("/profile")}
      backLabel={t.backToProfile}
      eyebrow={t.moveEyebrow}
      title={club ? t.moveTitle(clubName) : t.moveTitleNoClub}
      subtitle={clubs.length > 0 ? t.moveSubtitle : undefined}
      action={action}
    >
      <div className="space-y-8">
        {result && (
          <div className="flex items-start gap-3 border-y border-separator py-3.5" role="status">
            <Check className="mt-0.5 size-5 shrink-0 text-success" aria-hidden />
            <div className="min-w-0">
              <p className="text-[15px] font-semibold text-foreground">{t.moved(result.clubName)}</p>
              <p className="text-callout text-muted-foreground">
                {t.movedBody(
                  t.items(result.result.gamesMoved + result.result.gamesMerged, result.result.playlistsMoved, result.result.foldersRemoved),
                  result.clubName,
                )}
              </p>
            </div>
          </div>
        )}

        {clubs.length === 0 ? (
          <EmptyState
            title={t.noClub}
            body={t.noClubBody}
            action={
              <Button variant="outline" size="sm" onClick={() => router.push("/profile")}>
                {t.backToProfile}
              </Button>
            }
          />
        ) : clubs.length > 1 ? (
          <section>
            <SectionLabel title={t.intoClub} />
            <HairlineList bleed={false}>
              {clubs.map((c) => {
                const selected = c.orgId === club?.orgId;
                return (
                  <div
                    key={c.orgId}
                    {...pressable(
                      () => {
                        setResult(null);
                        setChosenClubId(c.orgId);
                      },
                      { disabled: c.locked, role: "checkbox", checked: selected },
                    )}
                    className={cn(
                      "flex min-h-[56px] cursor-default items-center gap-3 px-4 py-2 outline-none transition-colors duration-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-selection lg:px-1",
                      !c.locked && "hover:bg-fill-1 active:bg-fill-2",
                      selected && "bg-fill-2 hover:bg-fill-2",
                      c.locked && "opacity-60",
                    )}
                  >
                    <ClubTile name={c.orgName} logoUrl={c.logoUrl} />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-[15px] font-semibold text-foreground">{c.orgName}</span>
                      {c.locked && <span className="text-callout text-muted-foreground">{t.licenseExpired}</span>}
                    </span>
                    <Check
                      aria-hidden
                      className={cn(
                        "size-4 shrink-0 stroke-[2.5] text-foreground transition-[opacity,transform] duration-150",
                        selected ? "scale-100 opacity-100" : "scale-75 opacity-0",
                      )}
                    />
                  </div>
                );
              })}
            </HairlineList>
          </section>
        ) : null}

        {club?.locked && <p className="text-body text-muted-foreground">{t.lockedBody(clubName)}</p>}

        {loading && !preview && (
          <div className="flex justify-center py-10 text-muted-foreground">
            <Loader2 className="size-5 animate-spin" />
          </div>
        )}

        {loadError && (
          <EmptyState
            title={t.loadFailed}
            body={loadError.token === "unknown" ? t.loadFailedBody : t.moveError(loadError.token, loadError.club)}
            action={
              <Button variant="outline" size="sm" onClick={() => club && void load(club.orgId, club.orgName)}>
                {t.tryAgain}
              </Button>
            }
          />
        )}

        {preview && empty && (
          <EmptyState
            title={t.nothingToMove}
            body={t.nothingToMoveBody}
            action={
              <Button variant="outline" size="sm" onClick={() => router.push("/profile")}>
                {t.backToProfile}
              </Button>
            }
          />
        )}

        {preview && !empty && (
          <>
            <section>
              <SectionLabel
                title={t.playlists}
                trailing={
                  preview.playlists.length + preview.folders.length > 0 &&
                  selectToggle(
                    sel.playlistIds.size > 0 || sel.folderIds.size > 0,
                    () => setSel((s) => clearPlaylists(s)),
                    () => setSel((s) => selectAllPlaylists(tree, preview, s)),
                  )
                }
              />
              {preview.playlists.length + preview.folders.length === 0 ? (
                <p className="border-y border-separator py-4 text-callout text-muted-foreground">{t.noPlaylists}</p>
              ) : (
                <HairlineList bleed={false} className="divide-y-0">
                  {tree.roots.map(renderFolder)}
                  {tree.unfiled.map((p) => renderPlaylist(p, 0))}
                </HairlineList>
              )}
              <p className="mt-2 px-0.5 text-callout text-muted-foreground">{t.playlistsFooter}</p>
            </section>

            <section>
              <SectionLabel
                title={t.games}
                trailing={
                  preview.games.length > 0 &&
                  selectToggle(
                    sel.gameIds.size > 0,
                    () => setSel((s) => clearGames(s)),
                    () => setSel((s) => selectAllGames(preview, s)),
                  )
                }
              />
              {preview.games.length === 0 ? (
                <p className="border-y border-separator py-4 text-callout text-muted-foreground">{t.noGames}</p>
              ) : (
                <HairlineList bleed={false}>
                  {preview.games.map((g) => {
                    const isAuto = auto.has(g.id);
                    const checked = isAuto || sel.gameIds.has(g.id);
                    const dup = g.duplicate ? t.duplicate(g.duplicate, clubName) : null;
                    const date = formatGameDate(g.gameDate);
                    return (
                      <label key={g.id} className={cn(rowClass, "pl-4 lg:pl-1", checked && "bg-fill-1")}>
                        <TriCheckbox
                          state={checked ? "checked" : "unchecked"}
                          disabled={isAuto}
                          label={t.selectGame(g.title)}
                          onToggle={() => setSel((s) => toggleGame(s, g.id))}
                        />
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span className="truncate text-[15px] font-semibold text-foreground">{g.title}</span>
                          <span className="text-callout text-muted-foreground">
                            {[date, isAuto ? t.usedByPlaylist : null].filter(Boolean).join(" · ")}
                          </span>
                          {dup && (
                            <span
                              className={cn("text-callout", g.duplicate?.mergeable ? "text-muted-foreground" : "text-warning")}
                              title={dup.detail ?? undefined}
                            >
                              {dup.label}
                              {dup.detail ? `. ${dup.detail}.` : ""}
                            </span>
                          )}
                        </span>
                      </label>
                    );
                  })}
                </HairlineList>
              )}
              <p className="mt-2 px-0.5 text-callout text-muted-foreground">{t.gamesFooter}</p>
            </section>
          </>
        )}
      </div>

      <Dialog open={confirmOpen} onOpenChange={(v) => !moving && setConfirmOpen(v)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{summary ? t.confirmTitle(summary, clubName) : ""}</DialogTitle>
            <DialogDescription>{t.confirmBody(clubName)}</DialogDescription>
          </DialogHeader>
          {summary && t.confirmNotes(summary, clubName).length > 0 && (
            <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
              {t.confirmNotes(summary, clubName).map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmOpen(false)} disabled={moving}>
              {t.cancel}
            </Button>
            <Button onClick={handleMove} disabled={moving}>
              {moving && <Loader2 className="animate-spin" />}
              {moving ? t.moving : t.moveTo(clubName)}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </FocusedStep>
  );
}

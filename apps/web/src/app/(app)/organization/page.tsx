"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { Building2, ChevronRight, Loader2, MoreHorizontal, UserPlus, Users } from "lucide-react";
import { toast } from "sonner";
import { findClubCrest } from "@scoutable/shared/lib/club-crest";
import { initials } from "@scoutable/shared/lib/playlist-feed";
import type { TeamDeleteImpact } from "@scoutable/shared/lib/team-delete";
import type { OrgContext, OrgTeam, UserProfile } from "@scoutable/shared/types/org";
import { AddMembersToTeamModal } from "@/components/add-members-to-team-modal";
import { AdminSetupCard } from "@/components/admin-setup-card";
import { useAuth } from "@/components/auth-context";
import { CreateTeamDialog } from "@/components/create-team-dialog";
import { EmptyState } from "@/components/empty-state";
import { InviteModal } from "@/components/invite-modal";
import { OrgLicenseCard } from "@/components/org-license-card";
import { PendingInvites } from "@/components/pending-invites";
import { PersonAvatar } from "@/components/person-avatar";
import { Page, PageContent } from "@/components/shell/page";
import { Toolbar } from "@/components/shell/toolbar";
import { TeamCrest } from "@/components/team-picker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { HairlineList, HairlineRow, SectionLabel } from "@/components/ui/hairline-list";
import { PopUpButton } from "@/components/ui/pop-up-button";
import { SearchField } from "@/components/ui/search-field";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { trackEvent } from "@/lib/analytics";
import { useCopy } from "@/lib/i18n";
import { CLUB_COPY } from "@/lib/i18n/messages/club";
import { springs, useReducedMotionSafe } from "@/lib/motion";
import { useMyTeam, useSpaceSuggestions, useTeamCatalog } from "@/lib/my-team";
import {
  getOrgContext,
  getOrgContextForOrg,
  getTeamMemberCounts,
  joinOrgTeam,
  promoteToAdmin,
  removeOrgMember,
  removeTeamMember,
  deleteTeam,
  getTeamDeleteImpact,
} from "@/lib/profile-db";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

type View = "teams" | "members";
type RoleFilter = "all" | "admin" | "coach" | "player";
type ClubCopy = (typeof CLUB_COPY)["sv"];
type RoleSplit = { players: number; coaches: number };

const ROLES = ["admin", "coach", "player"] as const;

/** Stops a click on a row's own controls (or their portalled menus) from also toggling the row. */
function Inert({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <span className={className} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      {children}
    </span>
  );
}

/**
 * The club's own mark: its crest (its logo, else a league team's that is the
 * club's, see `useClubCrest`), else its initials on a quiet square tile
 * (clubs are spaces, and spaces are square).
 */
function ClubMark({ name, logoUrl, size = 56 }: { name: string; logoUrl: string | null; size?: number }) {
  const [broken, setBroken] = useState<string | null>(null);
  const style = { width: size, height: size };
  if (logoUrl && broken !== logoUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- club and league crests from storage, sized by CSS
      <img
        src={logoUrl}
        alt=""
        style={style}
        onError={() => setBroken(logoUrl)}
        className="shrink-0 rounded-[14px] bg-white object-contain p-1.5 ring-1 ring-separator"
      />
    );
  }
  return (
    <span
      style={{ ...style, fontSize: Math.round(size * 0.36) }}
      className="type-title flex shrink-0 items-center justify-center rounded-[14px] bg-fill-2 text-muted-foreground ring-1 ring-separator"
    >
      {initials(name)}
    </span>
  );
}

/**
 * The crest the club wears on this page: its own logo, else the crest of the
 * league team that is the club's: the team the reader picked for this space,
 * the teams other members picked, or a team or club in the catalogue with
 * the club's name (`findClubCrest`).
 */
function useClubCrest(org: { id: string; name: string; logoUrl: string | null } | null): string | null {
  const { teams: catalog } = useTeamCatalog();
  const { choices } = useMyTeam();
  const suggestedIds = useSpaceSuggestions(org?.id ?? null, false);
  return useMemo(() => {
    if (!org) return null;
    const chosen = choices.find((c) => c.orgId === org.id)?.team ?? null;
    const suggested = catalog && suggestedIds.size > 0 ? catalog.filter((team) => suggestedIds.has(team.id)) : [];
    return findClubCrest(org, { chosen, suggested, catalog });
  }, [org, choices, suggestedIds, catalog]);
}

/** The club's people as one row of overlapping faces, real photos first; the rest as "+12". */
function MemberFaces({ members, max = 7 }: { members: UserProfile[]; max?: number }) {
  const ordered = [...members].sort((a, b) => Number(!!b.avatarUrl) - Number(!!a.avatarUrl));
  const shown = ordered.slice(0, max);
  const rest = ordered.length - shown.length;
  return (
    <span className="flex items-center -space-x-2">
      {shown.map((m) => (
        <PersonAvatar
          key={m.id}
          name={m.fullName ?? m.email}
          url={m.avatarUrl}
          className="size-8 ring-2 ring-background"
        />
      ))}
      {rest > 0 && (
        <span className="relative flex size-8 items-center justify-center rounded-full bg-fill-2 text-caption font-semibold text-muted-foreground ring-2 ring-background nums">
          +{rest}
        </span>
      )}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Members
// ---------------------------------------------------------------------------

function MemberRow({
  member,
  showEmail,
  canAct,
  busy,
  onPromote,
  onRemove,
  t,
}: {
  member: UserProfile;
  showEmail: boolean;
  canAct: boolean;
  busy: boolean;
  onPromote: () => void;
  onRemove: () => void;
  t: ClubCopy;
}) {
  const name = member.fullName ?? member.email ?? member.id.slice(0, 8);
  return (
    <HairlineRow
      leading={<PersonAvatar name={name} url={member.avatarUrl} className="size-10" />}
      title={name}
      subtitle={showEmail && member.fullName && member.email ? member.email : undefined}
      trailing={
        <>
          {member.isPlatformAdmin && <span className="font-medium text-foreground">{t.platformAdmin}</span>}
          {canAct &&
            (busy ? (
              <Loader2 className="size-4 animate-spin text-muted-foreground" />
            ) : (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="icon-xs" variant="ghost" aria-label={t.actionsFor(name)}>
                    <MoreHorizontal />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {member.role === "coach" && (
                    <>
                      <DropdownMenuItem onSelect={onPromote}>{t.makeAdmin}</DropdownMenuItem>
                      <DropdownMenuSeparator />
                    </>
                  )}
                  <DropdownMenuItem className="text-destructive focus:bg-destructive/10 focus:text-destructive" onSelect={onRemove}>
                    {t.removeFromClub}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ))}
        </>
      }
    />
  );
}

// ---------------------------------------------------------------------------
// Teams
// ---------------------------------------------------------------------------

/** A team's members, loaded when its row opens: faces and roles, indented under the crest. */
function TeamMembers({
  team,
  orgMembers,
  isAdmin,
  canManage,
  inviteDisabled,
  onChanged,
  onInvite,
  onAddMembers,
  t,
}: {
  team: OrgTeam;
  orgMembers: UserProfile[];
  isAdmin: boolean;
  canManage: boolean;
  inviteDisabled?: boolean;
  onChanged: () => void;
  onInvite: () => void;
  onAddMembers: (currentIds: Set<string>) => void;
  t: ClubCopy;
}) {
  const [members, setMembers] = useState<{ userId: string; role: string }[] | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);

  async function load() {
    const { data } = await createClient().from("team_members").select("user_id, role").eq("team_id", team.id);
    setMembers((data ?? []).map((r: { user_id: string; role: string }) => ({ userId: r.user_id, role: r.role })));
  }

  useEffect(() => {
    let cancelled = false;
    createClient()
      .from("team_members")
      .select("user_id, role")
      .eq("team_id", team.id)
      .then(({ data }) => {
        if (cancelled) return;
        setMembers((data ?? []).map((r: { user_id: string; role: string }) => ({ userId: r.user_id, role: r.role })));
      });
    return () => {
      cancelled = true;
    };
  }, [team.id]);

  async function handleRemove(userId: string) {
    setRemovingId(userId);
    try {
      await removeTeamMember(userId, team.id);
      toast.success(t.removedFromTeam);
      onChanged();
      await load();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setRemovingId(null);
    }
  }

  // Players first, then coaches: who the team is for.
  const sorted = members ? [...members].sort((a, b) => (a.role === b.role ? 0 : a.role === "player" ? -1 : 1)) : null;
  const indent = "pl-[72px] pr-4 lg:pl-[60px] lg:pr-1";

  return (
    <div className="pb-2">
      {sorted === null ? (
        [0, 1].map((i) => (
          <div key={i} className={cn("flex min-h-12 items-center gap-3 py-2", indent)} aria-hidden>
            <span className="size-8 rounded-full bg-fill-2" />
            <span className="h-3 w-40 rounded bg-fill-2" />
          </div>
        ))
      ) : sorted.length === 0 ? (
        <p className={cn("py-3 text-callout text-muted-foreground", indent)}>{t.teamEmpty}</p>
      ) : (
        sorted.map((tm) => {
          const profile = orgMembers.find((m) => m.id === tm.userId);
          const name = profile?.fullName ?? profile?.email ?? tm.userId.slice(0, 8);
          const role = tm.role === "admin" || tm.role === "coach" || tm.role === "player" ? t.role[tm.role] : t.member;
          return (
            <div key={tm.userId} className={cn("flex min-h-12 items-center gap-3 py-1.5", indent)}>
              <PersonAvatar name={name} url={profile?.avatarUrl} className="size-8" />
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-sm font-medium text-foreground">{name}</span>
                {canManage && profile?.fullName && profile.email && (
                  <span className="truncate text-callout text-muted-foreground">{profile.email}</span>
                )}
              </div>
              <span className="shrink-0 text-callout text-muted-foreground">{role}</span>
              {isAdmin &&
                (removingId === tm.userId ? (
                  <Loader2 className="size-4 animate-spin text-muted-foreground" />
                ) : (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button size="icon-xs" variant="ghost" aria-label={t.actionsFor(name)}>
                        <MoreHorizontal />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem
                        className="text-destructive focus:bg-destructive/10 focus:text-destructive"
                        onSelect={() => void handleRemove(tm.userId)}
                      >
                        {t.removeFromTeam}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                ))}
            </div>
          );
        })
      )}
      {canManage && (
        <div className={cn("flex flex-wrap items-center gap-1 pt-1", "pl-[62px] pr-4 lg:pl-[50px] lg:pr-1")}>
          <Button
            size="sm"
            variant="ghost"
            onClick={onInvite}
            disabled={inviteDisabled}
            title={inviteDisabled ? t.invitePaused : undefined}
          >
            <UserPlus />
            {t.inviteToTeam}
          </Button>
          {isAdmin && members && (
            <Button size="sm" variant="ghost" onClick={() => onAddMembers(new Set(members.map((m) => m.userId)))}>
              <Users />
              {t.addFromClub}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/** A team as a row: the club's crest, the name, who is on it; it opens to the members. */
function TeamRow({
  team,
  crestUrl,
  counts,
  expanded,
  onToggle,
  isAdmin,
  onDelete,
  children,
  t,
}: {
  team: OrgTeam;
  crestUrl: string | null;
  counts: string;
  expanded: boolean;
  onToggle: () => void;
  isAdmin: boolean;
  onDelete: () => void;
  children: React.ReactNode;
  t: ClubCopy;
}) {
  return (
    <div>
      <div
        role="button"
        tabIndex={0}
        aria-expanded={expanded}
        aria-label={expanded ? t.hideMembers(team.name) : t.showMembers(team.name)}
        onClick={onToggle}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onToggle();
          }
        }}
        className={cn(
          "flex min-h-[68px] cursor-default items-center gap-3 px-4 py-2.5 outline-none transition-colors duration-100 hover:bg-fill-1 active:bg-fill-2 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-selection lg:px-1",
          expanded && "bg-fill-1",
        )}
      >
        <TeamCrest team={{ name: team.name, logoUrl: crestUrl }} size={44} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-[17px] font-semibold text-foreground">{team.name}</span>
          <span className="truncate text-callout text-muted-foreground nums">{counts}</span>
        </span>
        {isAdmin && (
          <Inert className="shrink-0">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="icon-xs" variant="ghost" aria-label={t.actionsFor(team.name)}>
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem className="text-destructive focus:bg-destructive/10 focus:text-destructive" onSelect={onDelete}>
                  {t.deleteTeam}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </Inert>
        )}
        <ChevronRight
          aria-hidden
          className={cn("size-4 shrink-0 text-muted-foreground/60 transition-transform duration-200 ease-spring", expanded && "rotate-90")}
        />
      </div>
      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            key="members"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={springs.standard}
            className="overflow-hidden"
          >
            {children}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

/**
 * The club: its mark and size lead, the seats as a sentence for admins, then
 * the teams as crest rows (opening to their members) or the members with
 * their faces, and the invites still waiting. Invite is the page's one
 * primary action; everything else is quiet.
 */
export default function OrganizationPage() {
  const t = useCopy(CLUB_COPY);
  const reduced = useReducedMotionSafe();
  const { user, activeOrgId, activeOrgRole, activeOrgIsPersonal, profileLoading } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  // Staff only, matching desktop: everything here is team, member and
  // license management. Players see their club and teams read-only in Profile.
  const canAccess = !activeOrgIsPersonal && (activeOrgRole === "coach" || activeOrgRole === "admin");

  useEffect(() => {
    if (profileLoading) return;
    if (activeOrgId && !canAccess) router.replace("/my-playlists");
  }, [activeOrgId, canAccess, profileLoading, router]);

  const [ctx, setCtx] = useState<OrgContext | null>(null);
  const [loading, setLoading] = useState(true);
  const [memberCounts, setMemberCounts] = useState<Record<string, number>>({});
  /** Players and coaches per team, where the reader may see the team's rows. */
  const [roleSplits, setRoleSplits] = useState<Record<string, RoleSplit>>({});
  const [myTeamRoles, setMyTeamRoles] = useState<Record<string, string>>({});
  const [view, setView] = useState<View>("teams");
  const [expandedTeamId, setExpandedTeamId] = useState<string | null>(null);
  const [joiningTeamId, setJoiningTeamId] = useState<string | null>(null);
  const [deleteTeamTarget, setDeleteTeamTarget] = useState<OrgTeam | null>(null);
  /** Keyed by team so a slow response can't describe a different team. */
  const [deleteImpact, setDeleteImpact] = useState<{ teamId: string; impact: TeamDeleteImpact } | null>(null);
  const [deletingTeam, setDeletingTeam] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<UserProfile | null>(null);
  const [removingMemberId, setRemovingMemberId] = useState<string | null>(null);
  /** The invite dialog, and the team it was opened for (undefined: the club). */
  const [invite, setInvite] = useState<{ teamId?: string; role?: "coach" | "player" } | null>(null);
  const [addMembers, setAddMembers] = useState<{ team: OrgTeam; currentIds: Set<string> } | null>(null);
  const [showCreateTeam, setShowCreateTeam] = useState(false);
  const [memberSearch, setMemberSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<RoleFilter>("all");
  const clubCrest = useClubCrest(ctx?.org ?? null);

  // Deep links from the admin setup checklist: ?team=new opens the new-team
  // dialog, ?invite=coach|player the invite dialog with that role. The URL is
  // replaced at once so a refresh or back navigation doesn't reopen them.
  useEffect(() => {
    if (!canAccess) return;
    const inviteParam = searchParams.get("invite");
    const team = searchParams.get("team");
    if (!inviteParam && team !== "new") return;
    if (team === "new") setShowCreateTeam(true);
    else setInvite({ role: inviteParam === "coach" || inviteParam === "player" ? inviteParam : undefined });
    router.replace("/organization");
  }, [canAccess, searchParams, router]);

  async function load(orgId?: string) {
    try {
      const context = orgId ? await getOrgContextForOrg(orgId) : await getOrgContext();
      setCtx(context);
      if (context.org) setMemberCounts(await getTeamMemberCounts(context.org.id));
      const supabase = createClient();
      // The split by role reads team_members directly, so it only covers the
      // rows RLS lets the reader see; a team whose split doesn't add up to its
      // count shows the plain count instead (see `teamLine`).
      const teamIds = context.allOrgTeams.map((team) => team.id);
      if (teamIds.length > 0) {
        const { data } = await supabase.from("team_members").select("team_id, role").in("team_id", teamIds);
        const splits: Record<string, RoleSplit> = {};
        for (const row of (data ?? []) as { team_id: string; role: string }[]) {
          const s = (splits[row.team_id] ??= { players: 0, coaches: 0 });
          if (row.role === "player") s.players += 1;
          else s.coaches += 1;
        }
        setRoleSplits(splits);
      }
      if (user && context.myTeams.length > 0) {
        const { data } = await supabase.from("team_members").select("team_id, role").eq("user_id", user.id);
        const roles: Record<string, string> = {};
        for (const row of (data ?? []) as { team_id: string; role: string }[]) roles[row.team_id] = row.role;
        setMyTeamRoles(roles);
      }
    } catch {
      toast.error(t.loadFailed);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (canAccess) void load(activeOrgId ?? undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load reads the latest state; it reruns per space
  }, [activeOrgId, canAccess]);

  const reload = () => void load(activeOrgId ?? undefined);

  /**
   * Deleting a team is irreversible and cascades to playlist_shares, so it
   * always asks. The counts behind the question load while the dialog is
   * already open; confirming waits for them, because the point is an
   * informed decision.
   */
  function requestDeleteTeam(team: OrgTeam) {
    setDeleteTeamTarget(team);
    setDeleteImpact(null);
    getTeamDeleteImpact(team.id)
      .then((impact) => setDeleteImpact({ teamId: team.id, impact }))
      .catch((e) => {
        // Close rather than strand the admin on a dialog that can never confirm.
        setDeleteTeamTarget(null);
        toast.error((e as Error).message);
      });
  }

  async function confirmDeleteTeam() {
    const team = deleteTeamTarget;
    if (!team) return;
    setDeletingTeam(true);
    try {
      await deleteTeam(team.id);
      toast.success(t.teamDeleted);
      setDeleteTeamTarget(null);
      await load(activeOrgId ?? undefined);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setDeletingTeam(false);
    }
  }

  async function handleJoinTeam(teamId: string) {
    setJoiningTeamId(teamId);
    try {
      await joinOrgTeam(teamId);
      toast.success(t.joinedTeam);
      await load(activeOrgId ?? undefined);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setJoiningTeamId(null);
    }
  }

  async function handlePromote(userId: string) {
    const orgId = ctx?.org?.id;
    if (!orgId) return;
    try {
      await promoteToAdmin(userId, orgId);
      trackEvent("member_promoted");
      toast.success(t.nowAdmin);
      await load(activeOrgId ?? undefined);
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  async function confirmRemoveMember() {
    const member = removeTarget;
    const orgId = ctx?.org?.id;
    if (!member || !orgId) return;
    setRemovingMemberId(member.id);
    try {
      await removeOrgMember(member.id, orgId);
      trackEvent("member_removed");
      toast.success(t.removedFromClub(member.fullName ?? member.email ?? t.member));
      setRemoveTarget(null);
      await load(activeOrgId ?? undefined);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setRemovingMemberId(null);
    }
  }

  const filteredMembers = useMemo(() => {
    if (!ctx) return [];
    const q = memberSearch.trim().toLowerCase();
    return ctx.orgMembers
      .filter((m) => roleFilter === "all" || m.role === roleFilter)
      .filter((m) => !q || m.fullName?.toLowerCase().includes(q) || m.email?.toLowerCase().includes(q));
  }, [ctx, memberSearch, roleFilter]);

  if (!profileLoading && !canAccess) return null;

  if (loading || !ctx || ctx.org === null) {
    return (
      <Page width="medium">
        <Toolbar title={t.title} />
        <PageContent>
          {loading ? (
            <div className="flex h-64 items-center justify-center">
              <Loader2 className="size-5 animate-spin text-muted-foreground" />
            </div>
          ) : !ctx ? (
            <EmptyState
              icon={<Building2 />}
              title={t.loadFailed}
              body={t.loadFailedBody}
              action={
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setLoading(true);
                    void load(activeOrgId ?? undefined);
                  }}
                >
                  {t.tryAgain}
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={<Building2 />}
              title={t.noClub}
              body={t.noClubBody}
              action={
                ctx.profile.isPlatformAdmin ? (
                  <Button variant="outline" size="sm" asChild>
                    <Link href="/admin">{t.openAdmin}</Link>
                  </Button>
                ) : undefined
              }
            />
          )}
        </PageContent>
      </Page>
    );
  }

  const profile = ctx.profile;
  const isAdmin = profile.role === "admin";
  const canManageTeams = profile.role === "admin" || profile.role === "coach";
  const org = ctx.org;
  const myTeams = ctx.myTeams.filter((team) => team.orgId === org.id);
  const myTeamIds = new Set(myTeams.map((team) => team.id));
  const otherTeams = ctx.allOrgTeams.filter((team) => !myTeamIds.has(team.id));
  const licenseExpired = !!org.expiresAt && new Date(org.expiresAt).getTime() < Date.now();
  const roleCount = (r: RoleFilter) => (r === "all" ? ctx.orgMembers.length : ctx.orgMembers.filter((m) => m.role === r).length);
  const memberTotal = ctx.orgMembers.length;
  const teamTotal = ctx.allOrgTeams.length;
  const playerTotal = ctx.orgMembers.filter((m) => m.role === "player").length;
  const coachTotal = memberTotal - playerTotal;
  // Seats left across the roles that have a limit; no limit, no clause.
  const seatsLeft =
    org.playerSeatLimit == null && org.coachSeatLimit == null
      ? null
      : Math.max(0, (org.playerSeatLimit ?? 0) - (org.playerSeatLimit == null ? 0 : playerTotal)) +
        Math.max(0, (org.coachSeatLimit ?? 0) - (org.coachSeatLimit == null ? 0 : coachTotal));

  /** "12 spelare · 2 tränare", else the plain count when the split can't be read in full. */
  function teamLine(team: OrgTeam, extra: (string | null)[] = []): string {
    const total = memberCounts[team.id] ?? 0;
    const split = roleSplits[team.id];
    const who = split && split.players + split.coaches === total ? t.teamCounts(split.players, split.coaches) : t.memberCount(total);
    return [who, team.season, ...extra].filter(Boolean).join(" · ");
  }

  return (
    <Page width="medium">
      <Toolbar
        title={org.name}
        principal={
          canManageTeams ? (
            <SegmentedControl
              aria-label={t.show}
              value={view}
              onValueChange={setView}
              options={[
                { value: "teams", label: t.viewTeams },
                { value: "members", label: t.viewMembers },
              ]}
            />
          ) : undefined
        }
        search={
          view === "members" ? (
            <SearchField
              placeholder={t.searchMembers}
              aria-label={t.searchMembers}
              value={memberSearch}
              onChange={(e) => setMemberSearch(e.target.value)}
            />
          ) : undefined
        }
        actions={
          canManageTeams && (
            <Button
              size="sm"
              onClick={() => setInvite({})}
              disabled={licenseExpired}
              aria-label={t.invite}
              title={licenseExpired ? t.invitePaused : undefined}
            >
              <UserPlus />
              <span className="hidden sm:inline">{t.invite}</span>
            </Button>
          )
        }
      />
      <PageContent className="space-y-9">
        {/* The one entrance on this page: the club's mark and size settle into place. */}
        <motion.section
          initial={reduced ? { opacity: 0 } : { opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={springs.gentle}
          className="space-y-4"
        >
          <div className="flex items-center gap-4">
            <ClubMark name={org.name} logoUrl={clubCrest} size={64} />
            <div className="flex min-w-0 flex-col gap-2">
              <p className="text-[17px] leading-snug text-foreground nums">
                {[t.clubSize(memberTotal, teamTotal), seatsLeft === null ? null : t.seatsLeftTotal(seatsLeft)].filter(Boolean).join(" · ")}
              </p>
              {memberTotal > 0 &&
                (canManageTeams ? (
                  <button
                    type="button"
                    onClick={() => setView("members")}
                    aria-label={t.showAllMembers}
                    className="self-start rounded-full outline-none transition-opacity duration-100 hover:opacity-80 active:opacity-60 focus-visible:ring-2 focus-visible:ring-selection focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                  >
                    <MemberFaces members={ctx.orgMembers} />
                  </button>
                ) : (
                  <MemberFaces members={ctx.orgMembers} />
                ))}
            </div>
          </div>
          {isAdmin && (
            <OrgLicenseCard
              orgId={org.id}
              coachSeatLimit={org.coachSeatLimit}
              playerSeatLimit={org.playerSeatLimit}
              expiresAt={org.expiresAt}
              coachCount={ctx.orgMembers.filter((m) => m.role !== "player").length}
              playerCount={ctx.orgMembers.filter((m) => m.role === "player").length}
            />
          )}
        </motion.section>

        {/* First-run setup checklist: gates itself on the admin role and the
            shared onboarding flag, and follows this page's reloads. */}
        <AdminSetupCard teams={ctx.allOrgTeams} members={ctx.orgMembers} />

        {view === "teams" ? (
          <>
            <section>
              <SectionLabel
                title={t.yourTeams}
                trailing={
                  isAdmin && (
                    <Button size="xs" variant="ghost" className="text-muted-foreground" onClick={() => setShowCreateTeam(true)}>
                      {t.newTeam}
                    </Button>
                  )
                }
              />
              {myTeams.length === 0 ? (
                <div className="flex flex-wrap items-center justify-between gap-3 border-y border-separator py-4 lg:px-1">
                  <p className="text-callout text-muted-foreground">
                    {isAdmin && teamTotal === 0 ? t.noTeamsAdmin : canManageTeams && teamTotal === 0 ? t.noTeamsCoach : t.notOnTeam}
                  </p>
                  {isAdmin && teamTotal === 0 && (
                    <Button size="sm" variant="secondary" onClick={() => setShowCreateTeam(true)}>
                      {t.newTeam}
                    </Button>
                  )}
                </div>
              ) : (
                <HairlineList>
                  {myTeams.map((team) => (
                    <TeamRow
                      key={team.id}
                      team={team}
                      crestUrl={clubCrest}
                      counts={teamLine(team, [t.youAre(myTeamRoles[team.id] ?? profile.role)])}
                      expanded={expandedTeamId === team.id}
                      onToggle={() => setExpandedTeamId((id) => (id === team.id ? null : team.id))}
                      isAdmin={isAdmin}
                      onDelete={() => requestDeleteTeam(team)}
                      t={t}
                    >
                      <TeamMembers
                        team={team}
                        orgMembers={ctx.orgMembers}
                        isAdmin={isAdmin}
                        canManage={canManageTeams}
                        inviteDisabled={licenseExpired}
                        onChanged={reload}
                        onInvite={() => setInvite({ teamId: team.id })}
                        onAddMembers={(currentIds) => setAddMembers({ team, currentIds })}
                        t={t}
                      />
                    </TeamRow>
                  ))}
                </HairlineList>
              )}
            </section>

            {canManageTeams && otherTeams.length > 0 && (
              <section>
                <SectionLabel title={t.otherTeams} />
                <HairlineList>
                  {otherTeams.map((team) => (
                    <HairlineRow
                      key={team.id}
                      leading={<TeamCrest team={{ name: team.name, logoUrl: clubCrest }} size={44} />}
                      title={team.name}
                      subtitle={teamLine(team)}
                      trailing={
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={joiningTeamId === team.id}
                          onClick={() => void handleJoinTeam(team.id)}
                        >
                          {joiningTeamId === team.id && <Loader2 className="animate-spin" />}
                          {t.join}
                        </Button>
                      }
                    />
                  ))}
                </HairlineList>
              </section>
            )}
          </>
        ) : (
          <>
            <div className="-mb-5 flex justify-end">
              <PopUpButton
                size="sm"
                aria-label={t.roleFilter}
                align="end"
                value={roleFilter}
                onValueChange={setRoleFilter}
                options={(["all", ...ROLES] as const).map((r) => ({
                  value: r,
                  label: `${r === "all" ? t.everyone : t.roleGroup[r]} (${roleCount(r)})`,
                }))}
              />
            </div>
            {memberTotal === 0 ? (
              <EmptyState
                picture={<ClubMark name={org.name} logoUrl={clubCrest} size={64} />}
                title={t.noMembers}
                body={t.noMembersBody}
              />
            ) : filteredMembers.length === 0 ? (
              <EmptyState title={t.noOneFound} body={t.noOneFoundBody} />
            ) : (
              ROLES.map((role) => {
                const group = filteredMembers.filter((m) => m.role === role);
                if (group.length === 0) return null;
                return (
                  <section key={role}>
                    <SectionLabel
                      title={
                        <>
                          {t.roleGroup[role]} <span className="font-normal nums">{group.length}</span>
                        </>
                      }
                    />
                    <HairlineList>
                      {group.map((m) => (
                        <MemberRow
                          key={m.id}
                          member={m}
                          showEmail={canManageTeams}
                          canAct={isAdmin && m.id !== profile.id && !m.isPlatformAdmin}
                          busy={removingMemberId === m.id}
                          onPromote={() => void handlePromote(m.id)}
                          onRemove={() => setRemoveTarget(m)}
                          t={t}
                        />
                      ))}
                    </HairlineList>
                  </section>
                );
              })
            )}
            <PendingInvites orgId={org.id} orgTeams={ctx.allOrgTeams} isAdmin={isAdmin} />
          </>
        )}

        {profile.isPlatformAdmin && (
          <p className="px-0.5 text-callout text-muted-foreground">
            {t.adminFooter}{" "}
            <Link href="/admin" className="font-medium text-foreground underline-offset-2 hover:underline">
              {t.adminLink}
            </Link>
            .
          </p>
        )}
      </PageContent>

      <InviteModal
        open={invite !== null}
        onClose={() => setInvite(null)}
        initialRole={invite?.role}
        initialTeamId={invite?.teamId}
        orgId={org.id}
        orgName={org.name}
        orgTeams={ctx.allOrgTeams}
        orgMembers={ctx.orgMembers}
        isAdmin={isAdmin}
        licenseExpired={licenseExpired}
        coachSeatLimit={org.coachSeatLimit}
        playerSeatLimit={org.playerSeatLimit}
      />

      {addMembers && (
        <AddMembersToTeamModal
          open
          onClose={() => setAddMembers(null)}
          team={addMembers.team}
          orgMembers={ctx.orgMembers}
          currentTeamMemberIds={addMembers.currentIds}
          onAdded={() => {
            reload();
            // Reopen the team so its member list reloads with the new faces.
            const id = addMembers.team.id;
            setExpandedTeamId(null);
            requestAnimationFrame(() => setExpandedTeamId(id));
          }}
        />
      )}

      <CreateTeamDialog open={showCreateTeam} onClose={() => setShowCreateTeam(false)} onCreated={reload} orgId={activeOrgId ?? undefined} />

      {/* Removing someone takes away their access to everything shared with the club. */}
      <Dialog open={!!removeTarget} onOpenChange={(o) => !o && !removingMemberId && setRemoveTarget(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{t.removeTitle(removeTarget?.fullName ?? removeTarget?.email ?? t.member, org.name)}</DialogTitle>
            <DialogDescription>{t.removeBody}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" disabled={!!removingMemberId} onClick={() => setRemoveTarget(null)}>
              {t.cancel}
            </Button>
            <Button variant="destructive" disabled={!!removingMemberId} onClick={() => void confirmRemoveMember()}>
              {removingMemberId && <Loader2 className="animate-spin" />}
              {t.remove}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Team deletion is irreversible and unshares the team's playlists. */}
      <Dialog open={!!deleteTeamTarget} onOpenChange={(o) => !o && !deletingTeam && setDeleteTeamTarget(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{t.deleteTitle(deleteTeamTarget?.name ?? "")}</DialogTitle>
            <DialogDescription>
              {deleteTeamTarget && deleteImpact?.teamId === deleteTeamTarget.id ? t.deleteWarning(deleteImpact.impact) : t.deleteChecking}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" disabled={deletingTeam} onClick={() => setDeleteTeamTarget(null)}>
              {t.cancel}
            </Button>
            <Button
              variant="destructive"
              disabled={deletingTeam || !deleteTeamTarget || deleteImpact?.teamId !== deleteTeamTarget.id}
              onClick={() => void confirmDeleteTeam()}
            >
              {deletingTeam && <Loader2 className="animate-spin" />}
              {t.deleteConfirm}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Page>
  );
}

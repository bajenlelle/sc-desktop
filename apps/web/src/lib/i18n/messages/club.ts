import type { Copy } from "@/lib/i18n";
import type { TeamDeleteImpact } from "@scoutable/shared/lib/team-delete";
import type { InviteEntry } from "@scoutable/shared/lib/email-list";

/** The club's screens: teams, members, invites, seats and the dialogs around them. */

type Role = "admin" | "coach" | "player";
type InviteCounts = Record<InviteEntry["status"], number>;

const sv = {
  title: "Klubb",
  loadFailed: "Klubben gick inte att läsa in",
  loadFailedBody: "Kontrollera anslutningen och försök igen.",
  tryAgain: "Försök igen",
  noClub: "Ingen klubb än",
  noClubBody: "Du är inte med i någon klubb än.",
  openAdmin: "Öppna Admin",
  adminFooter: "Alla klubbar på plattformen finns i",
  adminLink: "Admin",

  /** The club's size as one sentence under its crest: "5 medlemmar i 3 lag". */
  clubSize: (members: number, teams: number): string =>
    `${members} ${members === 1 ? "medlem" : "medlemmar"}${teams === 0 ? ", inga lag än" : ` i ${teams} lag`}`,
  seatsLeftTotal: (n: number): string => (n === 0 ? "inga platser kvar" : `${n} ${n === 1 ? "plats" : "platser"} kvar`),
  showAllMembers: "Visa alla medlemmar",
  viewTeams: "Lag",
  viewMembers: "Medlemmar",
  show: "Visa",
  searchMembers: "Sök medlemmar",
  invite: "Bjud in",
  invitePaused: "Licensen har gått ut, så inbjudningar är pausade",

  // Teams
  yourTeams: "Dina lag",
  newTeam: "Nytt lag",
  otherTeams: "Andra lag i klubben",
  join: "Gå med",
  joinedTeam: "Du är med i laget",
  noTeamsAdmin: "Inga lag än. Skapa ett, så hamnar nya medlemmar i rätt lag från början.",
  noTeamsCoach: "Inga lag än. Din admin kan skapa ett.",
  notOnTeam: "Du är inte med i något lag än.",
  teamCounts: (players: number, coaches: number) =>
    [players > 0 && `${players} spelare`, coaches > 0 && `${coaches} tränare`].filter(Boolean).join(" · ") || "Inga medlemmar än",
  memberCount: (n: number) => (n === 0 ? "Inga medlemmar än" : `${n} ${n === 1 ? "medlem" : "medlemmar"}`),
  youAre: (role: string): string =>
    role === "admin" ? "Du är admin" : role === "player" ? "Du är spelare" : "Du är tränare",
  showMembers: (team: string) => `Visa medlemmarna i ${team}`,
  hideMembers: (team: string) => `Dölj medlemmarna i ${team}`,
  actionsFor: (name: string) => `Åtgärder för ${name}`,
  deleteTeam: "Radera laget…",
  teamEmpty: "Ingen är med i laget än.",
  inviteToTeam: "Bjud in till laget",
  addFromClub: "Lägg till från klubben",
  removeFromTeam: "Ta bort från laget",
  removedFromTeam: "Borttagen från laget",
  teamDeleted: "Laget är raderat",
  deleteTitle: (team: string) => `Radera ”${team}”?`,
  deleteChecking: "Kollar vad det påverkar…",
  deleteWarning: ({ memberCount, sharedPlaylistCount, inviteLinkCount }: TeamDeleteImpact) =>
    [
      sharedPlaylistCount > 0 &&
        `Spelarna förlorar ${sharedPlaylistCount === 1 ? "en spellista" : `${sharedPlaylistCount} spellistor`} som är delade med laget.`,
      memberCount > 0 && `${memberCount === 1 ? "En medlem" : `${memberCount} medlemmar`} tas bort från laget.`,
      inviteLinkCount > 0 &&
        `${inviteLinkCount === 1 ? "En inbjudningslänk slutar" : `${inviteLinkCount} inbjudningslänkar slutar`} att fungera.`,
      "Det går inte att ångra.",
    ]
      .filter(Boolean)
      .join(" "),
  deleteConfirm: "Radera laget",

  // Members
  role: { admin: "Admin", coach: "Tränare", player: "Spelare" } satisfies Record<Role, string>,
  roleGroup: { admin: "Admins", coach: "Tränare", player: "Spelare" } satisfies Record<Role, string>,
  platformAdmin: "Plattformsadmin",
  member: "Medlem",
  everyone: "Alla",
  roleFilter: "Roll",
  makeAdmin: "Gör till admin",
  nowAdmin: "Nu admin",
  removeFromClub: "Ta bort från klubben…",
  removedFromClub: (name: string) => `${name} är borttagen från klubben`,
  removeTitle: (name: string, org: string) => `Ta bort ${name} från ${org}?`,
  removeBody: "Hen förlorar tillgången till klubbens lag och delade spellistor. Du kan bjuda in hen igen senare.",
  remove: "Ta bort",
  cancel: "Avbryt",
  noMembers: "Inga medlemmar än",
  noMembersBody: "Bjud in tränare och spelare till klubben.",
  noOneFound: "Ingen hittades",
  noOneFoundBody: "Inga medlemmar matchar sökningen.",

  // Seats and licence
  seatsUsed: (used: number, limit: number, role: "coach" | "player") =>
    `${used} av ${limit} ${role === "player" ? "spelarplatser" : "tränarplatser"}`,
  seatsJoin: " och ",
  seatsTail: " använda.",
  seatsLeft: (left: number) => (left === 0 ? "inga kvar" : `${left} kvar`),
  licenseUntil: (date: string) => `Licensen gäller till ${date}.`,
  licenseExpiresIn: (d: number) => `Licensen går ut om ${d} ${d === 1 ? "dag" : "dagar"}.`,
  licenseExpired: "Licensen har gått ut.",
  requestRenewal: "Be om förnyelse",
  renewalRequested: "Förnyelse begärd",
  renewalToast: "Förnyelse begärd. Vi hör av oss.",
  renewalAlready: "Förnyelsen är redan begärd. Vi är på det.",
  graceNote:
    "Nya inbjudningar är pausade. Import, delning och ändringar i lagen pausas när respitperioden tar slut. Medlemmarna kan fortfarande titta.",
  lockedNote:
    "Inbjudningar, import, delning och ändringar i lagen är pausade tills licensen förnyas. Spellistorna går fortfarande att titta på.",

  // Pending invites
  pendingTitle: "Inbjudningar som väntar",
  showFewer: "Visa färre",
  showAll: (n: number) => `Visa alla ${n}`,
  sentAgo: (ago: string) => `skickad ${ago}`,
  noExpiry: "Går inte ut",
  expired: "Har gått ut",
  expiresToday: "Går ut i dag",
  expiresIn: (d: number) => `Går ut om ${d} ${d === 1 ? "dag" : "dagar"}`,
  resendInvite: "Skicka inbjudan igen",
  withdrawInvite: "Dra tillbaka inbjudan",
  resent: (email: string) => `Inbjudan skickad igen till ${email}`,
  withdrawn: (email: string) => `Inbjudan till ${email} är tillbakadragen`,

  // Invite dialog
  inviteTitle: (org: string) => `Bjud in till ${org}`,
  inviteBody: "Var och en får ett mejl med en länk för att gå med. Tränare kan själva bjuda in spelare och andra tränare.",
  invitePausedCallout: "Inbjudningar är pausade tills licensen förnyas.",
  roleLabel: "Roll",
  team: "Lag",
  noTeam: "Inget särskilt lag",
  emails: "E-postadresser",
  clearAll: "Rensa",
  emailPlaceholder: "Klistra in en lista eller skriv en adress",
  emailHint: "Från ett kalkylark, ett mejl eller en fil, eller skriv en adress och tryck Retur.",
  removeInvalid: "Ta bort de ogiltiga",
  inviteSummary: (c: InviteCounts) =>
    [
      `${c.new} att bjuda in`,
      c.member > 0 && `${c.member} redan ${c.member === 1 ? "medlem" : "medlemmar"}`,
      c.invited > 0 && `${c.invited} redan ${c.invited === 1 ? "inbjuden" : "inbjudna"}`,
      c.invalid > 0 && `${c.invalid} ${c.invalid === 1 ? "ogiltig" : "ogiltiga"}`,
    ]
      .filter(Boolean)
      .join(" · "),
  skippedSummary: (c: InviteCounts) =>
    `Hoppade över ${[
      c.member > 0 && `${c.member} redan ${c.member === 1 ? "medlem" : "medlemmar"}`,
      c.invited > 0 && `${c.invited} redan ${c.invited === 1 ? "inbjuden" : "inbjudna"}`,
      c.invalid > 0 && `${c.invalid} ${c.invalid === 1 ? "ogiltig" : "ogiltiga"}`,
    ]
      .filter(Boolean)
      .join(" · ")}`,
  overCap: (max: number) => `Du kan skicka upp till ${max} inbjudningar åt gången. Ta bort några, eller skicka resten efteråt.`,
  overSeats: (n: number, role: "coach" | "player", left: number, limit: number) =>
    `${n} inbjudningar men ${left} av ${limit} ${role === "player" ? "spelarplatser" : "tränarplatser"} kvar. De som är över gränsen kan inte gå med förrän platser blir lediga.`,
  orShareLink: "Eller dela en länk",
  linkFor: (role: Role, team: string | null) =>
    `Länk för ${role === "admin" ? "admins" : role === "player" ? "spelare" : "tränare"}${team ? ` till ${team}` : ""}`,
  code: "Kod",
  gettingLink: "Hämtar länken…",
  noLink: "Ingen länk just nu",
  neverExpires: "Går aldrig ut",
  linkSettings: "Inställningar",
  copyLink: "Kopiera länk",
  copied: "Kopierad",
  linkSettingsTitle: "Länkens inställningar",
  linkSettingsBody: (org: string, role: Role) =>
    `Alla med länken kan gå med i ${org} som ${role === "admin" ? "admin" : role === "player" ? "spelare" : "tränare"}.`,
  expiresAfter: "Går ut efter",
  days: (n: number) => `${n} dagar`,
  never: "Aldrig",
  turnOffLink: "Stäng av länken",
  back: "Tillbaka",
  save: "Spara",
  linkSaved: "Länkens inställningar är sparade",
  linkOff: "Länken är avstängd",
  alreadyMember: "redan medlem",
  invited: "inbjuden",
  resend: "Skicka igen",
  invalidEdit: (email: string) => `${email} är ingen giltig adress, redigera den`,
  removeEmail: (email: string) => `Ta bort ${email}`,
  sentToast: (n: number) => (n === 1 ? "1 inbjudan skickad" : `${n} inbjudningar skickade`),
  noneSent: "Inga inbjudningar skickades",
  sending: "Skickar…",
  send: "Skicka",
  sendN: (n: number) => (n === 1 ? "Skicka 1 inbjudan" : `Skicka ${n} inbjudningar`),

  // Add members dialog
  addTitle: (team: string) => `Lägg till i ${team}`,
  addBody: "Välj bland dem som redan är med i klubben.",
  everyoneOnTeam: "Alla i klubben är redan med i laget.",
  searchNameEmail: "Sök på namn eller e-post",
  noMatch: (q: string) => `Ingen matchar ”${q}”.`,
  selectedN: (n: number) => `${n} ${n === 1 ? "vald" : "valda"}`,
  add: "Lägg till",
  addN: (n: number) => `Lägg till ${n}`,
  added: (n: number, team: string) => `${n === 1 ? "1 medlem tillagd" : `${n} medlemmar tillagda`} i ${team}`,

  // New team dialog
  newTeamTitle: "Nytt lag",
  newTeamBody: "Inbjudningar kan gälla ett lag, så nya medlemmar hamnar rätt direkt.",
  name: "Namn",
  season: "Säsong",
  optional: "Valfritt",
  createTeam: "Skapa laget",
  teamCreated: "Laget är skapat",
};

export const CLUB_COPY: Copy<typeof sv> = {
  sv,
  en: {
    title: "Club",
    loadFailed: "Couldn't load the club",
    loadFailedBody: "Check your connection and try again.",
    tryAgain: "Try again",
    noClub: "No club yet",
    noClubBody: "You don't belong to a club yet.",
    openAdmin: "Open Admin",
    adminFooter: "Every club on the platform is in",
    adminLink: "Admin",

    clubSize: (members, teams) =>
      `${members} ${members === 1 ? "member" : "members"}${teams === 0 ? ", no teams yet" : ` in ${teams} ${teams === 1 ? "team" : "teams"}`}`,
    seatsLeftTotal: (n) => (n === 0 ? "no seats left" : `${n} ${n === 1 ? "seat" : "seats"} left`),
    showAllMembers: "Show all members",
    viewTeams: "Teams",
    viewMembers: "Members",
    show: "Show",
    searchMembers: "Search members",
    invite: "Invite",
    invitePaused: "The license has expired, so inviting is paused",

    yourTeams: "Your teams",
    newTeam: "New team",
    otherTeams: "Other teams in the club",
    join: "Join",
    joinedTeam: "You joined the team",
    noTeamsAdmin: "No teams yet. Create one, so new members land in the right team from the start.",
    noTeamsCoach: "No teams yet. Your admin can create one.",
    notOnTeam: "You're not on a team yet.",
    teamCounts: (players, coaches) =>
      [players > 0 && `${players} ${players === 1 ? "player" : "players"}`, coaches > 0 && `${coaches} ${coaches === 1 ? "coach" : "coaches"}`]
        .filter(Boolean)
        .join(" · ") || "No members yet",
    memberCount: (n) => (n === 0 ? "No members yet" : `${n} ${n === 1 ? "member" : "members"}`),
    youAre: (role) => (role === "admin" ? "You're an admin" : role === "player" ? "You're a player" : "You're a coach"),
    showMembers: (team) => `Show ${team}'s members`,
    hideMembers: (team) => `Hide ${team}'s members`,
    actionsFor: (name) => `Actions for ${name}`,
    deleteTeam: "Delete team…",
    teamEmpty: "No one is on this team yet.",
    inviteToTeam: "Invite to team",
    addFromClub: "Add from the club",
    removeFromTeam: "Remove from team",
    removedFromTeam: "Removed from the team",
    teamDeleted: "Team deleted",
    deleteTitle: (team) => `Delete “${team}”?`,
    deleteChecking: "Checking what this affects…",
    deleteWarning: ({ memberCount, sharedPlaylistCount, inviteLinkCount }) =>
      [
        sharedPlaylistCount > 0 &&
          `Players lose access to ${sharedPlaylistCount === 1 ? "1 playlist" : `${sharedPlaylistCount} playlists`} shared with this team.`,
        memberCount > 0 && `This removes ${memberCount === 1 ? "1 member" : `${memberCount} members`} from the team.`,
        inviteLinkCount > 0 &&
          `${inviteLinkCount === 1 ? "1 invite link stops" : `${inviteLinkCount} invite links stop`} working.`,
        "This can't be undone.",
      ]
        .filter(Boolean)
        .join(" "),
    deleteConfirm: "Delete team",

    role: { admin: "Admin", coach: "Coach", player: "Player" },
    roleGroup: { admin: "Admins", coach: "Coaches", player: "Players" },
    platformAdmin: "Platform admin",
    member: "Member",
    everyone: "Everyone",
    roleFilter: "Role",
    makeAdmin: "Make admin",
    nowAdmin: "Now an admin",
    removeFromClub: "Remove from club…",
    removedFromClub: (name) => `${name} removed from the club`,
    removeTitle: (name, org) => `Remove ${name} from ${org}?`,
    removeBody: "They lose access to the club's teams and shared playlists. You can invite them again later.",
    remove: "Remove",
    cancel: "Cancel",
    noMembers: "No members yet",
    noMembersBody: "Invite coaches and players to the club.",
    noOneFound: "No one found",
    noOneFoundBody: "No members match your search.",

    seatsUsed: (used, limit, role) => `${used} of ${limit} ${role === "player" ? "player" : "coach"} seats`,
    seatsJoin: " and ",
    seatsTail: " used.",
    seatsLeft: (left) => (left === 0 ? "none left" : `${left} left`),
    licenseUntil: (date) => `The license runs until ${date}.`,
    licenseExpiresIn: (d) => `The license expires in ${d} ${d === 1 ? "day" : "days"}.`,
    licenseExpired: "The license has expired.",
    requestRenewal: "Request renewal",
    renewalRequested: "Renewal requested",
    renewalToast: "Renewal requested. We'll be in touch.",
    renewalAlready: "Renewal already requested. We're on it.",
    graceNote:
      "Inviting new members is paused. Importing, sharing and team changes pause when the grace period ends. Members keep watching.",
    lockedNote:
      "Inviting, importing, sharing and team changes are paused until the license is renewed. Playlists stay watchable.",

    pendingTitle: "Pending invites",
    showFewer: "Show fewer",
    showAll: (n) => `Show all ${n}`,
    sentAgo: (ago) => `sent ${ago}`,
    noExpiry: "No expiry",
    expired: "Expired",
    expiresToday: "Expires today",
    expiresIn: (d) => `Expires in ${d} ${d === 1 ? "day" : "days"}`,
    resendInvite: "Resend invite",
    withdrawInvite: "Withdraw invite",
    resent: (email) => `Invite resent to ${email}`,
    withdrawn: (email) => `Invite to ${email} withdrawn`,

    inviteTitle: (org) => `Invite people to ${org}`,
    inviteBody: "Each person gets an email with a link to join. Coaches can invite players and other coaches themselves.",
    invitePausedCallout: "Inviting is paused until the license is renewed.",
    roleLabel: "Role",
    team: "Team",
    noTeam: "No specific team",
    emails: "Email addresses",
    clearAll: "Clear all",
    emailPlaceholder: "Paste a list or type an address",
    emailHint: "From a spreadsheet, an email or a file; or type an address and press Return.",
    removeInvalid: "Remove the ones that aren't valid",
    inviteSummary: (c) =>
      [
        `${c.new} to invite`,
        c.member > 0 && `${c.member} already ${c.member === 1 ? "a member" : "members"}`,
        c.invited > 0 && `${c.invited} already invited`,
        c.invalid > 0 && `${c.invalid} not valid`,
      ]
        .filter(Boolean)
        .join(" · "),
    skippedSummary: (c) =>
      `Skipped ${[
        c.member > 0 && `${c.member} already ${c.member === 1 ? "a member" : "members"}`,
        c.invited > 0 && `${c.invited} already invited`,
        c.invalid > 0 && `${c.invalid} not valid`,
      ]
        .filter(Boolean)
        .join(" · ")}`,
    overCap: (max) => `You can send up to ${max} invites at a time. Remove some, or send the rest afterwards.`,
    overSeats: (n, role, left, limit) =>
      `${n} ${role} invites, ${left} of ${limit} ${role} seats left. Invites past the limit can't be accepted until seats free up.`,
    orShareLink: "Or share a link",
    linkFor: (role, team) =>
      `${role === "admin" ? "Admin" : role === "player" ? "Player" : "Coach"} link${team ? ` to ${team}` : ""}`,
    code: "Code",
    gettingLink: "Getting the link…",
    noLink: "No link right now",
    neverExpires: "Never expires",
    linkSettings: "Settings",
    copyLink: "Copy link",
    copied: "Copied",
    linkSettingsTitle: "Invite link settings",
    linkSettingsBody: (org, role) => `Anyone with the link can join ${org} as ${role === "admin" ? "an admin" : `a ${role}`}.`,
    expiresAfter: "Expires after",
    days: (n) => `${n} days`,
    never: "Never",
    turnOffLink: "Turn off link",
    back: "Back",
    save: "Save",
    linkSaved: "Link settings saved",
    linkOff: "Invite link turned off",
    alreadyMember: "already a member",
    invited: "invited",
    resend: "Resend",
    invalidEdit: (email) => `${email} isn't a valid address; edit it`,
    removeEmail: (email) => `Remove ${email}`,
    sentToast: (n) => `${n} invite${n === 1 ? "" : "s"} sent`,
    noneSent: "No invites sent",
    sending: "Sending…",
    send: "Send",
    sendN: (n) => `Send ${n} invite${n === 1 ? "" : "s"}`,

    addTitle: (team) => `Add members to ${team}`,
    addBody: "Choose from the people already in the club.",
    everyoneOnTeam: "Everyone in the club is already on this team.",
    searchNameEmail: "Search by name or email",
    noMatch: (q) => `No one matches “${q}”.`,
    selectedN: (n) => `${n} selected`,
    add: "Add",
    addN: (n) => `Add ${n}`,
    added: (n, team) => `${n} member${n === 1 ? "" : "s"} added to ${team}`,

    newTeamTitle: "New team",
    newTeamBody: "Invites can name a team, so new members land in the right place.",
    name: "Name",
    season: "Season",
    optional: "Optional",
    createTeam: "Create team",
    teamCreated: "Team created",
  },
};

/** Whole days until an invite runs out: null when it never does, below 0 once it has. */
export function inviteDaysLeft(expiresAt: string | null, now: number = Date.now()): number | null {
  if (!expiresAt) return null;
  const msLeft = new Date(expiresAt).getTime() - now;
  return msLeft <= 0 ? -1 : Math.floor(msLeft / 86400000);
}

/** Counts per invite status, for `inviteSummary` and `skippedSummary`. */
export function inviteCounts(entries: Pick<InviteEntry, "status">[]): InviteCounts {
  const c: InviteCounts = { new: 0, member: 0, invited: 0, invalid: 0 };
  for (const e of entries) c[e.status] += 1;
  return c;
}

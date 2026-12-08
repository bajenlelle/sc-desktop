import type { Copy } from "@/lib/i18n";

/**
 * Copy for Profile and the cards and notices it shares with the rest of the
 * app (devices, plan, license, feedback, delete account), plus the Get the
 * app page and banner. Swedish first: most players are Swedish teenagers.
 */

/** "today", "yesterday" or a short date: when a device was last used. */
function recentDay(locale: string, today: string, yesterday: string) {
  return (value: string | number | Date): string => {
    const d = value instanceof Date ? value : new Date(value);
    const days = Math.floor((Date.now() - d.getTime()) / 86_400_000);
    if (days <= 0) return today;
    if (days === 1) return yesterday;
    return d.toLocaleDateString(locale, { day: "numeric", month: "short" });
  };
}

/** Swedish genitive: "Alviks", but "Sollentuna Basket Klubbs" and "Blackebergs" too; names ending in s, x or z take none. */
function svGenitive(name: string): string {
  return /[sxz]$/i.test(name) ? name : `${name}s`;
}

const sv = {
  locale: "sv-SE",
  title: "Profil",
  loadFailed: "Profilen kunde inte laddas",
  tryAgain: "Försök igen",
  changePhoto: "Byt bild",
  edit: "Ändra",
  role: (role: string | null | undefined, platformAdmin = false): string => {
    if (platformAdmin) return "Plattformsadmin";
    if (role === "admin") return "Admin";
    if (role === "coach") return "Tränare";
    if (role === "player") return "Spelare";
    return "Medlem";
  },
  number: (n: string) => `nr ${n}`,
  // Plan
  planHeader: "Plan",
  planPersonal: (plan: string) => `Du har ${plan}.`,
  planTrial: (plan: string) => `Du provar ${plan}.`,
  renews: (date: string) => `Förnyas ${date}.`,
  trialEnds: (date: string) => `Provperioden slutar ${date}.`,
  planClub: (plan: string, club: string) => `${plan} genom ${club}. Klubbens admin sköter planen.`,
  importsLifetime: (left: number, limit: number) => `${left} av ${limit} gratisimporter kvar.`,
  importsMonthly: (left: number, limit: number) => `${left} av ${limit} importer kvar den här månaden.`,
  lifetimeNote: "Raderade matcher ger inte tillbaka gratisimporter. Samma match kan du alltid importera igen gratis.",
  monthlyNote: "Nollställs den 1:a varje månad.",
  upgradePlayer: "Uppgradera till Pro…",
  upgradeCoach: "Uppgradera till Pro…",
  upgradePlayerHint: "Matcher från alla lag, utan vattenmärke",
  upgradeCoachHint: "Fler importer och export utan vattenmärke",
  manageSubscription: "Hantera prenumeration…",
  opening: "Öppnar…",
  portalFailed: "Betalportalen kunde inte öppnas",
  // Player games (sales on)
  gamesHeader: "Matcher i datorappen",
  seasonPass: (season: string) => `Säsongskort ${season}`,
  freeGames: "Gratismatcher",
  boughtGames: "Köpta matcher",
  left: (n: number) => `${n} kvar`,
  leftOf: (n: number, of: number) => `${n} av ${of} kvar`,
  purchase: (kind: "season_pass" | "single_game", quantity: number) =>
    kind === "season_pass" ? "Säsongskort" : quantity > 1 ? `${quantity} enstaka matcher` : "Enstaka match",
  addedByScoutable: "Tillagd av Scoutable",
  refunded: "Återbetald",
  receipt: "Kvitto",
  gamesFooter:
    "Köp en enstaka match i datorappen när du importerar eller exporterar, eller ta Pro för alla matcher. Samma match kan du alltid importera igen gratis.",
  // Club
  clubHeader: "Klubb",
  manage: "Hantera…",
  personalSpaceHeader: "Eget utrymme",
  moveToClub: "Flytta innehåll till en klubb",
  moveToClubBody: "Flytta matcher och spellistor från ditt eget utrymme till en klubb",
  chooseContent: "Välj innehåll…",
  // Personal info
  personalHeader: "Om dig",
  fullName: "Namn",
  namePlaceholder: "Ditt namn",
  photo: "Bild",
  photoHint: "Högst 5 MB",
  changePhotoButton: "Byt bild…",
  save: "Spara",
  saved: "Profilen är sparad",
  photoTooBig: "Bilden får vara högst 5 MB",
  // Account
  accountHeader: "Konto",
  email: "E-post",
  password: "Lösenord",
  passwordHint: "Vi mejlar en länk för att byta",
  changePassword: "Byt lösenord…",
  resetSent: "Vi har mejlat en länk för att byta lösenord",
  // Language and appearance
  displayHeader: "Språk och utseende",
  language: "Språk",
  appearance: "Utseende",
  appearanceHint: "Ljust, mörkt eller som systemet",
  system: "System",
  light: "Ljust",
  dark: "Mörkt",
  theme: "Tema",
  themeFooter: "Temat gäller direkt och följer med till dator- och mobilappen.",
  darkThemes: "Mörka",
  lightThemes: "Ljusa",
  // Help
  helpHeader: "Hjälp",
  sendFeedback: "Skicka feedback…",
  getDesktopApp: "Hämta datorappen",
  signOut: "Logga ut",
  signOutOf: (email: string) => `Logga ut från ${email}`,
  deleteHeader: "Radera kontot",
  deleteRow: "Radera kontot",
  deleteRowBody: "Raderar kontot och allt i det för gott.",
  deleteButton: "Radera…",
  // Your team
  teamHeader: "Ditt lag",
  change: "Byt…",
  chooseTeam: "Välj lag…",
  noTeam: "Inget lag än",
  unlisted: "Inte i en serie vi täcker än",
  roleLine: (role: "coach" | "player" | null): string | null =>
    role === "coach" ? "Du tränar laget" : role === "player" ? "Du spelar i laget" : null,
  usedIn: (single: boolean, places: string[]) => `${single ? "Används i" : "I"} ${listOf(places, "och")}`,
  personalSpace: "ditt eget utrymme",
  teamFooter: "Laget du tränar eller spelar i. Vi hittar dina matcher med det när du importerar.",
  // Marketing email
  marketingLabel: "Tips och erbjudanden via mejl",
  marketingBody: "Tips, erbjudanden och fler gratisimporter. Kontomejl, som spellistor som delas med dig, kommer ändå.",
  // Devices
  devicesHeader: "Enheter",
  inactiveHeader: "Inaktiva enheter",
  inactiveFooter: "Inte använda de senaste 30 dagarna, så de räknas inte mot gränsen.",
  signOutOthers: "Logga ut andra enheter",
  signedOutOthers: "Andra enheter är utloggade",
  signedOutOthersBody: "De loggas ut nästa gång de används.",
  signOutOthersFailed: "Andra enheter kunde inte loggas ut. Försök igen.",
  thisDevice: "Den här enheten",
  unknownDevice: "Okänd enhet",
  removeNamed: (name: string) => `Ta bort ${name}`,
  remove: "Ta bort…",
  removeTitle: "Ta bort enheten?",
  removeBody: (name: string | null) => `${name ?? "Enheten"} förlorar åtkomsten nästa gång den öppnar Scoutable.`,
  removeDevice: "Ta bort enheten",
  removeFailed: "Enheten kunde inte tas bort. Försök igen.",
  cancel: "Avbryt",
  appKind: (app: "web" | "desktop" | "mobile"): string => (app === "web" ? "Webbläsare" : app === "desktop" ? "Datorapp" : "Mobilapp"),
  lastActive: recentDay("sv-SE", "i dag", "i går"),
  lastActiveLine: (kind: string, when: string) => `${kind} · Senast aktiv ${when}`,
  // Device gate
  gateTitle: "Gränsen för enheter är nådd",
  gateBody: (n: number) =>
    `Kontot är inloggat på ${n} ${n === 1 ? "webbläsare eller enhet" : "webbläsare och enheter"}. Ta bort en du inte använder längre för att fortsätta här.`,
  gateBodyNone: "Kontot har nått gränsen för enheter. Ta bort en enhet du inte använder längre för att fortsätta här.",
  // License
  licenseExpired: (org: string) => `${svGenitive(org)} licens har gått ut`,
  licenseGrace: (date: string | null) => `Import, delning och inbjudningar pausas ${date ?? "snart"} om licensen inte förnyas.`,
  licenseLocked: "Import, delning och inbjudningar är pausade. Spellistorna går fortfarande att titta på.",
  askAdmin: " Fråga klubbens admin om att förnya.",
  requestRenewal: "Be om förnyelse",
  renewalRequested: "Förnyelse begärd",
  renewalRequestedToast: "Förnyelsen är begärd. Vi hör av oss.",
  renewalAlready: "Förnyelsen är redan begärd. Vi är på det.",
  // Upgrade celebration
  celebrateTitle: (plan: string) => `Du har ${plan}`,
  celebrateBody: "Tack för uppgraderingen. Det här är ditt nu:",
  perks: {
    rookie: ["Exportera spellistor som MP4", "6 matchimporter i månaden"],
    pro: ["Obegränsat med matchimporter", "Exportera spellistor som MP4"],
  },
  done: "Klar",
  // Plan badge
  badgeAtCap: "Gränsen nådd · uppgradera",
  badgeLeft: (left: number, limit: number) => `${left} av ${limit} importer kvar`,
  badgeManage: "Hantera plan",
  badgeLifetime: (left: number, limit: number) => `${left} av ${limit} gratisimporter kvar. Raderade matcher ger inte tillbaka dem.`,
  badgeMonthly: (left: number, limit: number) => `${left} av ${limit} importer kvar den här månaden · nollställs den 1:a`,
  badgeUpgrade: (title: string) => `${title} · uppgradera`,
  // Delete account
  deleteTitle: "Radera kontot?",
  deleteBodyBefore: "Det här raderar ",
  deleteBodyAfter:
    " med dina matcher, spellistor, delade länkar och tittarhistorik, och avslutar en eventuell prenumeration. Det går inte att ångra.",
  confirmWord: "RADERA",
  typeBefore: "Skriv ",
  typeAfter: " för att bekräfta.",
  deleteAccount: "Radera kontot",
  deleteSession: "Sessionen har gått ut. Logga in igen och försök på nytt.",
  deleteLastAdmin: (org: string | undefined) =>
    `Du är enda admin i ${org ?? "klubben"}. Gör någon annan till admin eller ta bort medlemmarna först.`,
  deleteFailed: "Kontot kunde inte raderas. Försök igen eller kontakta supporten.",
  deleteOffline: "Kontot kunde inte raderas. Kontrollera anslutningen och försök igen.",
  // Feedback
  feedbackTitle: "Skicka feedback",
  feedbackBody: "En bugg, en idé eller något som förvirrar. Sidan du är på skickas med.",
  feedbackLabel: "Vad hände?",
  feedbackPlaceholder: "Spellistan stannar efter andra klippet…",
  attachScreenshot: "Bifoga skärmbild…",
  changeScreenshot: "Byt skärmbild…",
  removeScreenshot: "Ta bort skärmbilden",
  screenshotOptional: "Valfritt, högst 2 MB",
  screenshotTooBig: "Skärmbilden får vara högst 2 MB",
  feedbackThanks: "Tack, vi har fått din feedback.",
  feedbackTooMany: "Du har skickat flera rapporter nyss. Vänta en stund innan du skickar fler.",
  feedbackFailed: "Rapporten kunde inte skickas. Försök igen.",
  sendFeedbackButton: "Skicka feedback",
};

function listOf(items: string[], and: string): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} ${and} ${items[items.length - 1]}`;
}

export const PROFILE_COPY: Copy<typeof sv> = {
  sv,
  en: {
    locale: "en-GB",
    title: "Profile",
    loadFailed: "Couldn't load your profile",
    tryAgain: "Try again",
    changePhoto: "Change photo",
    edit: "Edit",
    role: (role, platformAdmin = false) => {
      if (platformAdmin) return "Platform admin";
      if (role === "admin") return "Admin";
      if (role === "coach") return "Coach";
      if (role === "player") return "Player";
      return "Member";
    },
    number: (n) => `#${n}`,
    planHeader: "Plan",
    planPersonal: (plan) => `You're on ${plan}.`,
    planTrial: (plan) => `You're trying ${plan}.`,
    renews: (date) => `Renews ${date}.`,
    trialEnds: (date) => `Trial ends ${date}.`,
    planClub: (plan, club) => `${plan} through ${club}. Your club's admin manages the plan.`,
    importsLifetime: (left, limit) => `${left} of ${limit} free game imports left.`,
    importsMonthly: (left, limit) => `${left} of ${limit} game imports left this month.`,
    lifetimeNote: "Deleting games doesn't restore free imports. Re-importing the same game is always free.",
    monthlyNote: "Resets on the 1st of every month.",
    upgradePlayer: "Upgrade to Pro…",
    upgradeCoach: "Upgrade to Pro…",
    upgradePlayerHint: "Every team's games, no watermark",
    upgradeCoachHint: "More imports and exports without a watermark",
    manageSubscription: "Manage subscription…",
    opening: "Opening…",
    portalFailed: "Couldn't open the billing portal",
    gamesHeader: "Games in the desktop app",
    seasonPass: (season) => `Season pass ${season}`,
    freeGames: "Free games",
    boughtGames: "Bought games",
    left: (n) => `${n} left`,
    leftOf: (n, of) => `${n} of ${of} left`,
    purchase: (kind, quantity) =>
      kind === "season_pass" ? "Season pass" : quantity > 1 ? `${quantity} single games` : "Single game",
    addedByScoutable: "Added by Scoutable",
    refunded: "Refunded",
    receipt: "Receipt",
    gamesFooter:
      "Buy a single game in the desktop app when you import or export, or go Pro for every game. Re-importing a game is always free.",
    clubHeader: "Club",
    manage: "Manage…",
    personalSpaceHeader: "Personal space",
    moveToClub: "Move content to a club",
    moveToClubBody: "Move games and playlists from your personal space into a club",
    chooseContent: "Choose content…",
    personalHeader: "About you",
    fullName: "Name",
    namePlaceholder: "Your name",
    photo: "Photo",
    photoHint: "Up to 5 MB",
    changePhotoButton: "Change photo…",
    save: "Save",
    saved: "Profile saved",
    photoTooBig: "The photo must be under 5 MB",
    accountHeader: "Account",
    email: "Email",
    password: "Password",
    passwordHint: "We'll email you a reset link",
    changePassword: "Change password…",
    resetSent: "Password reset email sent",
    displayHeader: "Language and appearance",
    language: "Language",
    appearance: "Appearance",
    appearanceHint: "Light, dark, or follow the system",
    system: "System",
    light: "Light",
    dark: "Dark",
    theme: "Theme",
    themeFooter: "A theme applies right away and follows you to the desktop and mobile apps.",
    darkThemes: "Dark",
    lightThemes: "Light",
    helpHeader: "Help",
    sendFeedback: "Send feedback…",
    getDesktopApp: "Get the desktop app",
    signOut: "Sign out",
    signOutOf: (email) => `Sign out of ${email}`,
    deleteHeader: "Delete account",
    deleteRow: "Delete account",
    deleteRowBody: "Permanently erase your account and everything in it.",
    deleteButton: "Delete…",
    teamHeader: "Your team",
    change: "Change…",
    chooseTeam: "Choose team…",
    noTeam: "No team yet",
    unlisted: "Not in a league we cover yet",
    roleLine: (role) => (role === "coach" ? "You coach this team" : role === "player" ? "You play for this team" : null),
    usedIn: (single, places) => `${single ? "Used in" : "In"} ${listOf(places, "and")}`,
    personalSpace: "your personal space",
    teamFooter: "The team you coach or play for. It finds your games when you import.",
    marketingLabel: "Tips and offers by email",
    marketingBody: "Product tips, offers and free-import top-ups. Account emails, like playlists shared with you, arrive either way.",
    devicesHeader: "Devices",
    inactiveHeader: "Inactive devices",
    inactiveFooter: "Not used in the last 30 days, so they don't count toward your device limit.",
    signOutOthers: "Sign out everywhere else",
    signedOutOthers: "Signed out everywhere else",
    signedOutOthersBody: "Other devices will be logged out the next time they're used.",
    signOutOthersFailed: "Couldn't sign out other devices. Try again.",
    thisDevice: "This device",
    unknownDevice: "Unknown device",
    removeNamed: (name) => `Remove ${name}`,
    remove: "Remove…",
    removeTitle: "Remove this device?",
    removeBody: (name) => `${name ?? "This device"} loses access the next time it opens Scoutable.`,
    removeDevice: "Remove device",
    removeFailed: "Couldn't remove the device. Try again.",
    cancel: "Cancel",
    appKind: (app) => (app === "web" ? "Browser" : app === "desktop" ? "Desktop app" : "Mobile app"),
    lastActive: recentDay("en-GB", "today", "yesterday"),
    lastActiveLine: (kind, when) => `${kind} · Last active ${when}`,
    gateTitle: "Device limit reached",
    gateBody: (n) =>
      `Your account is signed in on ${n} ${n === 1 ? "browser or device" : "browsers and devices"}. Remove one you no longer use to continue in this browser.`,
    gateBodyNone: "Your account has reached its device limit. Remove a device you no longer use to continue in this browser.",
    licenseExpired: (org) => `${org}'s license has expired`,
    licenseGrace: (date) => `Importing, sharing and invites pause on ${date ?? "a date soon"} unless it's renewed.`,
    licenseLocked: "Importing, sharing and invites are paused. Existing playlists stay watchable.",
    askAdmin: " Ask your club's admin about renewing.",
    requestRenewal: "Request renewal",
    renewalRequested: "Renewal requested",
    renewalRequestedToast: "Renewal requested. We'll be in touch.",
    renewalAlready: "Renewal already requested. We're on it.",
    celebrateTitle: (plan) => `You're on ${plan}`,
    celebrateBody: "Thanks for upgrading. Here's what's yours now:",
    perks: {
      rookie: ["Export playlists as MP4", "6 game imports per month"],
      pro: ["Unlimited game imports", "Export playlists as MP4"],
    },
    done: "Done",
    badgeAtCap: "Limit reached · upgrade",
    badgeLeft: (left, limit) => `${left} of ${limit} imports left`,
    badgeManage: "Manage plan",
    badgeLifetime: (left, limit) => `${left} of ${limit} free game imports left. Deleting doesn't restore them.`,
    badgeMonthly: (left, limit) => `${left} of ${limit} imports left this month · resets on the 1st`,
    badgeUpgrade: (title) => `${title} · upgrade`,
    deleteTitle: "Delete your account?",
    deleteBodyBefore: "This deletes ",
    deleteBodyAfter:
      " with your games, playlists, shared links and watch history, and cancels any subscription. It can't be undone.",
    confirmWord: "DELETE",
    typeBefore: "Type ",
    typeAfter: " to confirm.",
    deleteAccount: "Delete account",
    deleteSession: "Your session expired. Sign in again and retry.",
    deleteLastAdmin: (org) =>
      `You're the only admin of ${org ?? "your club"}. Promote another admin or remove its members first.`,
    deleteFailed: "Couldn't delete your account. Try again, or contact support.",
    deleteOffline: "Couldn't delete your account. Check your connection and try again.",
    feedbackTitle: "Send feedback",
    feedbackBody: "A bug, an idea, something confusing: tell us. The page you're on is attached.",
    feedbackLabel: "What happened?",
    feedbackPlaceholder: "The playlist won't play past the second clip…",
    attachScreenshot: "Attach screenshot…",
    changeScreenshot: "Change screenshot…",
    removeScreenshot: "Remove screenshot",
    screenshotOptional: "Optional, up to 2 MB",
    screenshotTooBig: "Screenshot must be under 2 MB",
    feedbackThanks: "Thanks. We got your feedback.",
    feedbackTooMany: "You've sent a few reports recently. Wait a little before sending another.",
    feedbackFailed: "Couldn't send the report. Try again.",
    sendFeedbackButton: "Send feedback",
  },
};

const appSv = {
  metaTitle: "Skaffa appen — Scoutable",
  metaDescription: "Scoutable för spelare är en app för iPhone och Android.",
  title: "Klippen i mobilen",
  description: "Scoutable för spelare finns för iPhone och Android. Skanna koden med mobilen, eller öppna sidan där.",
  qrLabel: "QR-kod till nedladdningslänken",
  appStoreAlt: "Hämta i App Store",
  playStoreAlt: "Ladda ned på Google Play",
  bannerBody: "Dina spellistor, och en notis när tränaren delar en ny.",
  bannerAction: "Skaffa appen",
  dismiss: "Stäng",
};

/** The Get the app page and the banner that points there. */
export const GET_THE_APP_COPY: Copy<typeof appSv> = {
  sv: appSv,
  en: {
    metaTitle: "Get the app — Scoutable",
    metaDescription: "Scoutable for players is an app for iPhone and Android.",
    title: "Your clips on your phone",
    description: "Scoutable for players is an app for iPhone and Android. Scan the code with your phone, or open this page there.",
    qrLabel: "QR code for the app download link",
    appStoreAlt: "Download on the App Store",
    playStoreAlt: "Get it on Google Play",
    bannerBody: "Your playlists, and a notification when your coach shares a new one.",
    bannerAction: "Get the app",
    dismiss: "Dismiss",
  },
};

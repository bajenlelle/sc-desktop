import type { Copy } from "@/lib/i18n";
import type { InviteInvalidReason } from "@scoutable/shared/types/org";

/** Joining a club: by code (onboarding) and by an invite link (join/[code]). The web's JOIN_COPY wording. */
const sv = {
  codeTitle: "Gå med i ditt lag",
  codeSubtitle: "Skriv koden från din tränare, eller klistra in länken du fick.",
  codeLabel: "Kod eller länk",
  codePlaceholder: "ABC123",
  join: "Gå med",
  back: "Tillbaka",
  signOut: "Logga ut",
  checking: "Kollar inbjudan…",
  joiningClub: (club: string) => `Går med i ${club}…`,
  couldntJoin: "Det gick inte att gå med",
  failedBody: "Kolla koden och försök igen, eller be din tränare om en ny.",
  goPlaylists: "Till spellistorna",
  invalid: {
    expired_license: { title: "Klubbens licens har gått ut", body: "Nya medlemmar kan gå med när klubben har förnyat. Säg till din tränare." },
    expired_invite: { title: "Inbjudan har gått ut", body: "Be den som bjöd in dig om en ny länk." },
    exhausted: { title: "Länken är förbrukad", body: "Den har använts så många gånger den får. Be om en ny." },
    seat_limit_reached: { title: "Inga platser kvar", body: "Klubben har använt alla platser för den här rollen. Klubbens admin har fått veta det." },
    not_found: { title: "Inbjudan hittades inte", body: "Kolla länken, eller be om en ny." },
  } satisfies Record<InviteInvalidReason, { title: string; body: string }>,
};

const en: typeof sv = {
  codeTitle: "Join your team",
  codeSubtitle: "Enter the code from your coach, or paste the link you were sent.",
  codeLabel: "Code or link",
  codePlaceholder: "ABC123",
  join: "Join",
  back: "Back",
  signOut: "Sign out",
  checking: "Checking your invite…",
  joiningClub: (club) => `Joining ${club}…`,
  couldntJoin: "Couldn't join",
  failedBody: "Check the code and try again, or ask your coach for a new one.",
  goPlaylists: "Go to playlists",
  invalid: {
    expired_license: { title: "The club's licence has expired", body: "New members can join once the club renews. Let your coach know." },
    expired_invite: { title: "This invite has expired", body: "Ask whoever invited you for a new link." },
    exhausted: { title: "This link is used up", body: "It has been used as many times as allowed. Ask for a new one." },
    seat_limit_reached: { title: "No seats left", body: "The club has used every seat for this role. The club's admin has been told." },
    not_found: { title: "Invite not found", body: "Check the link, or ask for a new one." },
  },
};

export const JOIN_COPY: Copy<typeof sv> = { sv, en };

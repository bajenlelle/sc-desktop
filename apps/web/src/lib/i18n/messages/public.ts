import type { Copy } from "@/lib/i18n";

type Reason = "not_found" | "expired" | "revoked";
type SectionKind = "team" | "player" | "keys" | "actions" | "profile" | "games";
type TitleBody = { title: string; body: string };

const SV_MONTHS = ["jan", "feb", "mars", "apr", "maj", "juni", "juli", "aug", "sep", "okt", "nov", "dec"];
const EN_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-08…" → "8 dec 2026"; anything else as it came. */
function dateIn(months: string[]) {
  return (iso: string) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
    if (!m) return iso;
    return `${Number(m[3])} ${months[Number(m[2]) - 1] ?? m[2]} ${m[1]}`;
  };
}

/**
 * The pages anyone can open without an account (a shared highlight, a shared
 * scouting report, Stripe's return page, unsubscribe) and the app's status
 * screens (not found, errors).
 */
const sv = {
  goHome: "Till Scoutable",
  emailUs: "Mejla oss",
  notFound: {
    title: "Sidan finns inte",
    body: "Länken kan vara fel, eller så har sidan flyttat.",
  },
  error: {
    title: "Något gick fel",
    body: "Felet är rapporterat. Försök igen, eller ladda om sidan om det fortsätter.",
    retry: "Försök igen",
    reload: "Ladda om sidan",
  },
  highlight: {
    save: "Spara",
    share: "Dela",
    preparing: "Förbereder…",
    copied: "Länken kopierad",
    makeYourOwn: "Gör din egen med Scoutable",
    metaTitle: "Highlight",
    metaDescription: "En basket-highlight gjord med Scoutable. Varje klipp, varje match, automatiskt.",
    expired: {
      title: "Länken har gått ut",
      body: "Highlights delas i 30 dagar. Be om en ny länk.",
    } satisfies TitleBody,
    notFound: {
      title: "Highlighten finns inte",
      body: "Kolla att du fick med hela länken.",
    } satisfies TitleBody,
  },
  report: {
    kicker: "Scoutingrapport",
    savePdf: "Spara som PDF",
    madeWith: "Gjord med",
    sections: "Avsnitt",
    watchClips: "Se klippen",
    clipUnavailable: "Klippet går inte att visa",
    play: (label: string, when: string) => `Spela ${label}${when ? `, ${when}` : ""}`,
    playAll: "Spela alla",
    playOne: "Spela",
    closePlayer: "Stäng",
    nowPlaying: "Spelas nu",
    watched: "Sedd",
    noteA11y: (note: string) => `Tränarens anteckning: ${note}`,
    ofClips: (index: number, total: number) => `${index} av ${total}`,
    sectionDone: (n: number) => (n === 1 ? "Klippet är slut" : `Alla ${n} klipp sedda`),
    playAgain: "Spela igen",
    nextSection: (label: string) => `Nästa: ${label}`,
    date: dateIn(SV_MONTHS),
    prepared: (date: string) => `Gjord ${date}`,
    players: (n: number) => `${n} spelare`,
    clips: (n: number) => `${n} klipp`,
    empty: "Rapporten är tom än så länge.",
    number: "Nummer",
    playerNumber: (name: string, number: string) => `${name}, nummer ${number}`,
    withBall: "Med bollen",
    theyAllow: "De släpper till",
    home: "hemma mot",
    away: "borta mot",
    toPlay: "Ej spelad",
    sectionTitle: {
      team: "Laget",
      player: "Spelare",
      keys: "Nycklar",
      actions: "Deras spel",
      profile: "Så spelar de",
      games: "Deras matcher",
    } satisfies Record<SectionKind, string>,
    untitled: "Namnlöst avsnitt",
    statNames: {
      PTS: "Poäng",
      REB: "Returer",
      OREB: "Offensiva returer",
      DREB: "Defensiva returer",
      AST: "Assist",
      STL: "Bollvinster",
      BLK: "Blockar",
      FG: "Skott",
      FGM: "Träffade skott",
      "FG%": "Skottprocent",
      "3P": "Trepoängare",
      "3PM": "Träffade trepoängare",
      "3P%": "Trepoängsprocent",
      FT: "Straffkast",
      FTM: "Träffade straffkast",
      "FT%": "Straffprocent",
      MIN: "Minuter",
      "+/−": "Plus/minus",
      EFF: "Effektivitet",
      TO: "Bollförluster",
      PF: "Personliga fouls",
      GP: "Spelade matcher",
    } as Record<string, string>,
    unavailable: {
      not_found: {
        title: "Rapporten finns inte",
        body: "Kolla att du öppnade hela länken, eller be den som skickade den om en ny.",
      },
      expired: {
        title: "Rapporten har gått ut",
        body: "Rapporter delas i 30 dagar. Be den som skickade den om en ny länk.",
      },
      revoked: {
        title: "Rapporten delas inte längre",
        body: "Den som skickade den har slutat dela. Be om en ny länk.",
      },
    } satisfies Record<Reason, TitleBody>,
  },
  purchase: {
    metaTitle: "Köp",
    seasonReady: (season: string) => (season ? `Ditt säsongspass ${season} är klart` : "Ditt säsongspass är klart"),
    seasonBody: (team: string | null) =>
      team
        ? `Alla matcher med ${team} den här säsongen ingår. Gå tillbaka till Scoutable och importera dem.`
        : "Gå tillbaka till Scoutable och importera dina matcher.",
    gameReady: "Din match är klar",
    gameBody: "Gå tillbaka till Scoutable och importera den. Kvittot kommer på mejl.",
    processing: {
      title: "Betalningen behandlas",
      body: "Köpet syns i Scoutable så fort betalningen gått igenom. Du kan stänga sidan.",
    } satisfies TitleBody,
    canceled: {
      title: "Betalningen avbröts",
      body: "Inget drogs. Gå tillbaka till Scoutable och välj igen.",
    } satisfies TitleBody,
    unknown: {
      title: "Betalningen kunde inte bekräftas",
      body: "Har du betalat når köpet ditt konto inom några minuter. Frågor? hello@scoutable.se",
    } satisfies TitleBody,
  },
  unsubscribe: {
    metaTitle: "Avregistrera",
    ask: {
      title: "Sluta få tips och erbjudanden?",
      body: "Kontomejl, som spellistor som delas med dig, kommer fortfarande.",
    } satisfies TitleBody,
    action: "Avregistrera mig",
    working: "Avregistrerar…",
    done: {
      title: "Du är avregistrerad",
      body: "Du får inga fler tips eller erbjudanden. Du kan slå på dem igen i din profil.",
    } satisfies TitleBody,
    failed: {
      title: "Länken fungerar inte",
      body: "Stäng av tips och erbjudanden i din profil i stället, eller mejla hello@scoutable.se.",
    } satisfies TitleBody,
  },
};

export const PUBLIC_COPY: Copy<typeof sv> = {
  sv,
  en: {
    goHome: "Go to Scoutable",
    emailUs: "Email us",
    notFound: {
      title: "Page not found",
      body: "The link may be wrong, or the page has moved.",
    },
    error: {
      title: "Something went wrong",
      body: "The error has been reported. Try again, or reload the page if it keeps happening.",
      retry: "Try again",
      reload: "Reload page",
    },
    highlight: {
      save: "Save",
      share: "Share",
      preparing: "Preparing…",
      copied: "Link copied",
      makeYourOwn: "Make your own with Scoutable",
      metaTitle: "Highlight",
      metaDescription: "A basketball highlight made with Scoutable. Every clip, every game, automatically.",
      expired: {
        title: "This link has expired",
        body: "Highlights are shared for 30 days. Ask for a new link.",
      },
      notFound: {
        title: "Highlight not found",
        body: "Check that you have the full link.",
      },
    },
    report: {
      kicker: "Scouting report",
      savePdf: "Save as PDF",
      madeWith: "Made with",
      sections: "Sections",
      watchClips: "Watch the clips",
      clipUnavailable: "Clip unavailable",
      play: (label, when) => `Play ${label}${when ? `, ${when}` : ""}`,
      playAll: "Play all",
      playOne: "Play",
      closePlayer: "Close",
      nowPlaying: "Now playing",
      watched: "Watched",
      noteA11y: (note) => `Coach's note: ${note}`,
      ofClips: (index, total) => `${index} of ${total}`,
      sectionDone: (n) => (n === 1 ? "That's the clip" : `All ${n} clips watched`),
      playAgain: "Play again",
      nextSection: (label) => `Next: ${label}`,
      date: dateIn(EN_MONTHS),
      prepared: (date) => `Prepared ${date}`,
      players: (n) => `${n} ${n === 1 ? "player" : "players"}`,
      clips: (n) => `${n} ${n === 1 ? "clip" : "clips"}`,
      empty: "This report is empty so far.",
      number: "Number",
      playerNumber: (name, number) => `${name}, number ${number}`,
      withBall: "With the ball",
      theyAllow: "They allow",
      home: "vs",
      away: "at",
      toPlay: "To play",
      sectionTitle: {
        team: "Team",
        player: "Player",
        keys: "Keys",
        actions: "Their actions",
        profile: "How they play",
        games: "Their games",
      },
      untitled: "Untitled section",
      statNames: {
        PTS: "Points",
        REB: "Rebounds",
        OREB: "Offensive rebounds",
        DREB: "Defensive rebounds",
        AST: "Assists",
        STL: "Steals",
        BLK: "Blocks",
        FG: "Field goals",
        FGM: "Field goals made",
        "FG%": "Field goal percentage",
        "3P": "Three-pointers",
        "3PM": "Three-pointers made",
        "3P%": "Three-point percentage",
        FT: "Free throws",
        FTM: "Free throws made",
        "FT%": "Free throw percentage",
        MIN: "Minutes",
        "+/−": "Plus/minus",
        EFF: "Efficiency",
        TO: "Turnovers",
        PF: "Personal fouls",
        GP: "Games played",
      },
      unavailable: {
        not_found: {
          title: "Report not found",
          body: "Check that you opened the full link, or ask whoever sent it for a new one.",
        },
        expired: {
          title: "This report has expired",
          body: "Reports are shared for 30 days. Ask whoever sent it for a new link.",
        },
        revoked: {
          title: "This report is no longer shared",
          body: "Whoever sent it stopped sharing. Ask them for a new link.",
        },
      },
    },
    purchase: {
      metaTitle: "Purchase",
      seasonReady: (season) => (season ? `Your season pass ${season} is ready` : "Your season pass is ready"),
      seasonBody: (team) =>
        team
          ? `Every ${team} game this season is included. Go back to Scoutable to import them.`
          : "Go back to Scoutable to import your games.",
      gameReady: "Your game is ready",
      gameBody: "Go back to Scoutable to import it. A receipt is on its way to your email.",
      processing: {
        title: "Payment processing",
        body: "Your purchase shows up in Scoutable as soon as the payment goes through. You can close this page.",
      },
      canceled: {
        title: "Payment canceled",
        body: "Nothing was charged. Go back to Scoutable to choose again.",
      },
      unknown: {
        title: "This payment couldn't be confirmed",
        body: "If you paid, the purchase reaches your account within a few minutes. Questions? hello@scoutable.se",
      },
    },
    unsubscribe: {
      metaTitle: "Unsubscribe",
      ask: {
        title: "Stop tips and offers?",
        body: "You'll still get account emails, such as playlists shared with you.",
      },
      action: "Unsubscribe",
      working: "Unsubscribing…",
      done: {
        title: "You're unsubscribed",
        body: "You won't get tips or offers from Scoutable. Turn them back on in your profile.",
      },
      failed: {
        title: "This link doesn't work",
        body: "Turn off tips and offers in your profile instead, or email hello@scoutable.se.",
      },
    },
  },
};

export type PublicCopy = (typeof PUBLIC_COPY)["sv"];

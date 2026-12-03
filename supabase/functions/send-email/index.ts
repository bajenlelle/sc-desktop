// Scoutable — Transactional email Edge Function
// Called from Postgres triggers and RPCs via pg_net.
// Auth: caller must send the x-email-secret header matching EMAIL_NOTIFICATION_SECRET.

// Resend API key — prefer RESEND_API_KEY; fall back to the SMTP password (same key, different name)
const RESEND_API_KEY =
  Deno.env.get("RESEND_API_KEY") ?? Deno.env.get("RESEND_SMTP_PASSWORD") ?? "";
const EMAIL_SECRET = Deno.env.get("EMAIL_NOTIFICATION_SECRET") ?? "";
const APP_URL = (Deno.env.get("APP_URL") ?? "https://app.scoutable.se").replace(/\/$/, "");
const FROM = "Scoutable <noreply@scoutable.se>";

type TemplateId =
  | "playlist_shared"
  | "playlists_shared"
  | "playlist_reminder"
  | "license_expiry"
  | "license_expired"
  | "license_digest"
  | "renewal_requested"
  | "seat_limit_reached"
  | "added_to_team"
  | "user_joined_org"
  | "removed_from_org"
  | "promoted_to_admin"
  | "org_invite"
  | "free_refill"
  | "player_purchase"
  | "service_notice"
  | "welcome"
  | "onboarding_reminder";

import { normalizeLang, onboardingCopy, type Lang, type OnboardingKind } from "./onboarding.ts";

// Marketing templates (an offer, not a service notice) never go to anyone
// who unsubscribed (email_preferences, 20261001110000; the SQL caller checks).
// They must carry an unsubscribe_url, come from a replyable address, and send
// List-Unsubscribe headers (RFC 8058 one-click), or they aren't sent at all.
const MARKETING_TEMPLATES = new Set<TemplateId>(["free_refill", "onboarding_reminder"]);
const FROM_MARKETING = "Scoutable <hello@scoutable.se>";
// Transactional templates that still send from the replyable address.
// The welcome email is a service message (no unsubscribe) but a person-facing one.
const FROM_BY_TEMPLATE: Partial<Record<TemplateId, string>> = {
  welcome: FROM_MARKETING,
};

// One email ({to, data}) or a batch of up to BATCH_MAX that share a template
// ({batch}). A bulk invite sends one batch request instead of one request per
// address, so a 30-player paste doesn't trip Resend's per-second rate limit.
interface SendEmailRequest {
  to?: string;
  template: TemplateId;
  data?: Record<string, string>;
  batch?: Array<{ to: string; data?: Record<string, string> }>;
}

const BATCH_MAX = 100; // Resend's /emails/batch limit

// One retry on 429: Resend's limit is per second, so a short wait clears it.
async function postToResend(path: string, payload: unknown): Promise<Response> {
  const send = () =>
    fetch(`https://api.resend.com${path}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });
  const res = await send();
  if (res.status !== 429) return res;
  await new Promise((r) => setTimeout(r, 1100));
  return send();
}

// ---------------------------------------------------------------------------
// HTML building blocks (matches the existing confirm.html / reset.html style)
// ---------------------------------------------------------------------------

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function ctaButton(href: string, label: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
  <tr>
    <td style="border-radius:6px;background-color:#0096b1;">
      <a href="${esc(href)}" style="display:block;padding:14px 36px;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;letter-spacing:0.2px;">${esc(label)}</a>
    </td>
  </tr>
</table>`;
}

function wrapEmail(
  title: string,
  bodyHtml: string,
  footerNote: string,
  unsubscribeUrl?: string,
  lang: Lang = "en",
  unsubscribeLabel = "Unsubscribe from tips and offers",
): string {
  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="color-scheme" content="light">
  <title>${esc(title)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f3f4f6;font-family:Arial,Helvetica,sans-serif;-webkit-font-smoothing:antialiased;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
    <tr>
      <td align="center" style="padding:48px 16px;">
        <table role="presentation" width="540" cellpadding="0" cellspacing="0" style="max-width:540px;width:100%;border-radius:8px;overflow:hidden;box-shadow:0 1px 4px rgba(0,0,0,0.08);">

          <!-- Header -->
          <tr>
            <td style="background-color:#000408;padding:0;line-height:0;font-size:0;text-align:center;">
              <!-- The whole header is one opaque image (mark + wordmark on #000408).
                   Gmail's dark mode inverts the HTML colours but not images, so a
                   dark cell with a light transparent mark turned into a white header
                   with an invisible mark. Width/height attributes are for Outlook,
                   which ignores CSS sizing on images; the alt styling shows when
                   images are blocked. -->
              <img src="${APP_URL}/email/header.png" width="540" height="120" alt="SCOUTABLE" style="display:block;width:100%;max-width:540px;height:auto;border:0;outline:none;text-decoration:none;font-family:'Barlow Condensed',Impact,'Arial Narrow',Arial,sans-serif;font-size:20px;font-weight:700;line-height:120px;color:#ffffff;letter-spacing:3px;text-align:center;">
            </td>
          </tr>

          <!-- Body -->
          <tr>
            <td style="background-color:#ffffff;padding:40px 40px 36px 40px;">
              ${bodyHtml}
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="background-color:#f9fafb;padding:20px 40px;border-top:1px solid #f3f4f6;text-align:center;">
              <p style="margin:0;font-size:11px;line-height:1.5;color:#9ca3af;">${esc(footerNote)}</p>${
                unsubscribeUrl
                  ? `\n              <p style="margin:8px 0 0 0;font-size:11px;line-height:1.5;color:#9ca3af;"><a href="${esc(unsubscribeUrl)}" style="color:#6b7280;text-decoration:underline;">${esc(unsubscribeLabel)}</a></p>`
                  : ""
              }
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------

interface TemplateResult {
  subject: string;
  html: string;
}

function renderTemplate(
  template: TemplateId,
  data: Record<string, string>,
  appUrl: string,
): TemplateResult {
  const d = (key: string, fallback = "") => data[key] ?? fallback;

  switch (template) {
    case "playlist_shared": {
      const playlistName = d("playlist_name", "a playlist");
      const sharerName = d("sharer_name", "Your coach");
      const teamName = d("team_name", "your team");
      const playlistUrl = d("playlist_url", appUrl + "/my-playlists");
      // Direct shares go to one player, so the team-oriented copy would read
      // wrong ("shared with your team" when nobody else got it).
      const isDirect = data?.is_direct === true;
      return {
        subject: isDirect
          ? `${sharerName} shared a playlist with you: ${playlistName}`
          : `${sharerName} shared a playlist with ${teamName}: ${playlistName}`,
        html: wrapEmail(
          `New playlist: ${playlistName}`,
          `<h1 style="margin:0 0 12px 0;font-size:20px;font-weight:700;color:#111827;letter-spacing:-0.3px;">${
            isDirect ? "New playlist for you" : `New playlist for ${esc(teamName)}`
          }</h1>
<p style="margin:0 0 32px 0;font-size:14px;line-height:1.65;color:#6b7280;">
  <strong>${esc(sharerName)}</strong> shared <strong>${esc(playlistName)}</strong> ${
    isDirect ? "directly with you" : "with your team"
  }.
</p>
${ctaButton(playlistUrl, "Watch Clips")}`,
          isDirect
            ? "You received this because your coach shared a playlist with you."
            : "You received this because you are a member of this team.",
        ),
      };
    }

    // Several playlists shared with one person within a few minutes, sent as
    // one email by send_queued_share_notifications (20261203100000).
    case "playlists_shared": {
      const raw = data as unknown as Record<string, unknown>;
      const count = Number(raw.count) || 0;
      const names = Array.isArray(raw.playlist_names)
        ? (raw.playlist_names as unknown[]).map(String)
        : [];
      const more = Math.max(0, count - names.length);
      const sharerName = typeof raw.sharer_name === "string" ? raw.sharer_name : "";
      const teamName = typeof raw.team_name === "string" ? raw.team_name : "";
      const playlistUrl = d("playlist_url", appUrl + "/my-playlists");
      const subject = sharerName
        ? `${sharerName} shared ${count} playlists with ${teamName || "you"}`
        : `${count} new playlists to watch`;
      const list = names
        .map((n) => `<li style="margin:0 0 6px 0;">${esc(n)}</li>`)
        .join("");
      return {
        subject,
        html: wrapEmail(
          `${count} new playlists`,
          `<h1 style="margin:0 0 12px 0;font-size:20px;font-weight:700;color:#111827;letter-spacing:-0.3px;">${count} new playlists for ${
            teamName ? esc(teamName) : "you"
          }</h1>
<p style="margin:0 0 12px 0;font-size:14px;line-height:1.65;color:#6b7280;">
  ${sharerName ? `<strong>${esc(sharerName)}</strong> shared` : "Shared with you"}:
</p>
<ul style="margin:0 0 ${more ? "8px" : "32px"} 0;padding-left:20px;font-size:14px;line-height:1.5;color:#111827;">${list}</ul>
${more ? `<p style="margin:0 0 32px 0;font-size:14px;line-height:1.65;color:#6b7280;">and ${more} more.</p>` : ""}
${ctaButton(playlistUrl, "Watch Clips")}`,
          teamName
            ? "You received this because you are a member of this team."
            : "You received this because your coach shared playlists with you.",
        ),
      };
    }

    case "playlist_reminder": {
      const playlistName = d("playlist_name", "a playlist");
      const coachName = d("coach_name", "Your coach");
      const playlistUrl = d("playlist_url", appUrl + "/my-playlists");
      return {
        subject: `Reminder from ${coachName}: ${playlistName}`,
        html: wrapEmail(
          `Reminder: ${playlistName}`,
          `<h1 style="margin:0 0 12px 0;font-size:20px;font-weight:700;color:#111827;letter-spacing:-0.3px;">A nudge from ${esc(coachName)}</h1>
<p style="margin:0 0 32px 0;font-size:14px;line-height:1.65;color:#6b7280;">
  <strong>${esc(coachName)}</strong> asked you to watch <strong>${esc(playlistName)}</strong> — you have clips waiting.
</p>
${ctaButton(playlistUrl, "Watch Clips")}`,
          "You received this because your coach sent a reminder.",
        ),
      };
    }

    case "license_expiry": {
      const orgName = d("org_name", "your organization");
      const days = d("days_until_expiry", "soon");
      const expiresOn = d("expires_on");
      const manageUrl = d("manage_url", appUrl + "/organization");
      const dayLabel = days === "1" ? "tomorrow" : `in ${days} days`;
      return {
        subject: `Your Scoutable license expires ${dayLabel}`,
        html: wrapEmail(
          "License expiry warning",
          `<h1 style="margin:0 0 12px 0;font-size:20px;font-weight:700;color:#111827;letter-spacing:-0.3px;">Your license is expiring soon</h1>
<p style="margin:0 0 32px 0;font-size:14px;line-height:1.65;color:#6b7280;">
  The Scoutable license for <strong>${esc(orgName)}</strong> expires <strong>${esc(dayLabel)}</strong>${
    expiresOn ? ` (${esc(expiresOn)})` : ""
  }. Request a renewal to keep your team's access uninterrupted.
</p>
${ctaButton(manageUrl, "Request renewal")}`,
          "You received this because you are an admin or contact of this organization.",
        ),
      };
    }

    case "license_expired": {
      const orgName = d("org_name", "your organization");
      const graceUntil = d("grace_until");
      const manageUrl = d("manage_url", appUrl + "/organization");
      return {
        subject: `Your Scoutable license has expired`,
        html: wrapEmail(
          "License expired",
          `<h1 style="margin:0 0 12px 0;font-size:20px;font-weight:700;color:#111827;letter-spacing:-0.3px;">The license for ${esc(orgName)} has expired</h1>
<p style="margin:0 0 32px 0;font-size:14px;line-height:1.65;color:#6b7280;">
  Your team keeps full access${graceUntil ? ` until <strong>${esc(graceUntil)}</strong>` : " for a short grace period"}. After that, importing games, sharing playlists, creating teams, and inviting members pause until the license is renewed — existing playlists stay watchable.
</p>
${ctaButton(manageUrl, "Request renewal")}`,
          "You received this because you are an admin or contact of this organization.",
        ),
      };
    }

    case "license_digest": {
      const adminUrl = d("admin_url", appUrl + "/admin");
      const orgs = Array.isArray(data?.orgs)
        ? (data.orgs as unknown as Array<Record<string, string>>)
        : [];
      const rows = orgs
        .map(
          (o) => `<tr>
  <td style="padding:8px 12px 8px 0;font-size:13px;color:#111827;"><strong>${esc(o.org_name ?? "—")}</strong></td>
  <td style="padding:8px 12px 8px 0;font-size:13px;color:${o.status === "expired" ? "#dc2626" : "#b45309"};">${
    o.status === "expired" ? "Expired" : "Expires"
  } ${esc(o.expires_on ?? "")}</td>
  <td style="padding:8px 12px 8px 0;font-size:13px;color:#6b7280;">Coaches ${esc(o.coaches ?? "")} · Players ${esc(o.players ?? "")}</td>
  <td style="padding:8px 0;font-size:13px;color:#6b7280;">${esc(o.contact ?? "—")}</td>
</tr>`,
        )
        .join("");
      const count = orgs.length;
      return {
        subject: `License digest: ${count} organization${count === 1 ? "" : "s"} need${count === 1 ? "s" : ""} attention`,
        html: wrapEmail(
          "License digest",
          `<h1 style="margin:0 0 12px 0;font-size:20px;font-weight:700;color:#111827;letter-spacing:-0.3px;">Licenses expiring or recently expired</h1>
<p style="margin:0 0 20px 0;font-size:14px;line-height:1.65;color:#6b7280;">
  These organizations expire within 45 days or expired in the last week.
</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;margin:0 0 32px 0;">${rows}</table>
${ctaButton(adminUrl, "Open platform admin")}`,
          "You received this because you are a Scoutable platform admin.",
        ),
      };
    }

    case "renewal_requested": {
      const orgName = d("org_name", "an organization");
      const requesterName = d("requester_name", "An org admin");
      const requesterEmail = d("requester_email", "");
      const coaches = d("coaches", "—");
      const players = d("players", "—");
      const expiresOn = d("expires_on", "—");
      const orgAdminUrl = d("org_admin_url", appUrl + "/admin");
      return {
        subject: `Renewal requested: ${orgName}`,
        html: wrapEmail(
          `Renewal requested for ${orgName}`,
          `<h1 style="margin:0 0 12px 0;font-size:20px;font-weight:700;color:#111827;letter-spacing:-0.3px;">${esc(orgName)} wants to renew</h1>
<p style="margin:0 0 20px 0;font-size:14px;line-height:1.65;color:#6b7280;">
  <strong>${esc(requesterName)}</strong>${requesterEmail ? ` (${esc(requesterEmail)})` : ""} requested a license renewal.
</p>
<p style="margin:0 0 32px 0;font-size:14px;line-height:1.9;color:#6b7280;">
  Coach seats: <strong>${esc(coaches)}</strong><br>
  Player seats: <strong>${esc(players)}</strong><br>
  License expires: <strong>${esc(expiresOn)}</strong>
</p>
${ctaButton(orgAdminUrl, "Open organization")}`,
          "You received this because you are a Scoutable platform admin.",
        ),
      };
    }

    case "seat_limit_reached": {
      const orgName = d("org_name", "your organization");
      const role = d("role", "coach");
      const seatLimit = d("seat_limit", "");
      const orgUrl = d("org_url", appUrl + "/organization");
      return {
        subject: `Someone couldn't join ${orgName} — ${role} seats are full`,
        html: wrapEmail(
          "Seat limit reached",
          `<h1 style="margin:0 0 12px 0;font-size:20px;font-weight:700;color:#111827;letter-spacing:-0.3px;">All ${esc(role)} seats are in use</h1>
<p style="margin:0 0 32px 0;font-size:14px;line-height:1.65;color:#6b7280;">
  Someone tried to join <strong>${esc(orgName)}</strong> as a ${esc(role)}, but all${
    seatLimit ? ` <strong>${esc(seatLimit)}</strong>` : ""
  } ${esc(role)} seats are taken. Free a seat by removing an inactive member, or contact Scoutable to add more.
</p>
${ctaButton(orgUrl, "Manage members")}`,
          "You received this because you are an admin of this organization or a Scoutable platform admin.",
        ),
      };
    }

    case "added_to_team": {
      const teamName = d("team_name", "a team");
      const orgName = d("org_name", "your organization");
      return {
        subject: `You've been added to ${teamName} on Scoutable`,
        html: wrapEmail(
          `Added to ${teamName}`,
          `<h1 style="margin:0 0 12px 0;font-size:20px;font-weight:700;color:#111827;letter-spacing:-0.3px;">You've been added to a team</h1>
<p style="margin:0 0 32px 0;font-size:14px;line-height:1.65;color:#6b7280;">
  You're now a member of <strong>${esc(teamName)}</strong> in <strong>${esc(orgName)}</strong> on Scoutable.
</p>
${ctaButton(appUrl, "Open Scoutable")}`,
          "You received this because you were added to a team.",
        ),
      };
    }

    case "user_joined_org": {
      const userName = d("user_name", "A new user");
      const orgName = d("org_name", "your organization");
      const orgUrl = d("org_url", appUrl + "/organization");
      return {
        subject: `${userName} has joined ${orgName}`,
        html: wrapEmail(
          `${userName} joined ${orgName}`,
          `<h1 style="margin:0 0 12px 0;font-size:20px;font-weight:700;color:#111827;letter-spacing:-0.3px;">New member joined</h1>
<p style="margin:0 0 32px 0;font-size:14px;line-height:1.65;color:#6b7280;">
  <strong>${esc(userName)}</strong> has joined <strong>${esc(orgName)}</strong> on Scoutable.
</p>
${ctaButton(orgUrl, "See Members")}`,
          "You received this because you are an admin of this organization.",
        ),
      };
    }

    case "removed_from_org": {
      const orgName = d("org_name", "your organization");
      return {
        subject: `Your access to ${orgName} has been removed`,
        html: wrapEmail(
          "Access removed",
          `<h1 style="margin:0 0 12px 0;font-size:20px;font-weight:700;color:#111827;letter-spacing:-0.3px;">You've been removed from ${esc(orgName)}</h1>
<p style="margin:0 0 0 0;font-size:14px;line-height:1.65;color:#6b7280;">
  Your access to <strong>${esc(orgName)}</strong> on Scoutable has been removed. If you believe this was a mistake, contact your team administrator.
</p>`,
          "If you have questions, contact your organization administrator.",
        ),
      };
    }

    case "promoted_to_admin": {
      const orgName = d("org_name", "your organization");
      return {
        subject: `You're now an admin of ${orgName} on Scoutable`,
        html: wrapEmail(
          "Admin promotion",
          `<h1 style="margin:0 0 12px 0;font-size:20px;font-weight:700;color:#111827;letter-spacing:-0.3px;">You've been promoted to admin</h1>
<p style="margin:0 0 32px 0;font-size:14px;line-height:1.65;color:#6b7280;">
  You're now an admin of <strong>${esc(orgName)}</strong> on Scoutable. You can now manage team members, create teams, and share playlists.
</p>
${ctaButton(appUrl + "/organization", "Manage Organization")}`,
          "You received this because your role was updated by an admin.",
        ),
      };
    }

    case "org_invite": {
      const orgName = d("org_name", "an organization");
      const role = d("role", "coach");
      const inviteUrl = d("invite_url", appUrl + "/join");
      const roleLabel = role.charAt(0).toUpperCase() + role.slice(1);
      // Optional: older callers send neither.
      const teamName = d("team_name");
      const inviterName = d("inviter_name");
      const where = teamName
        ? `<strong>${esc(orgName)}</strong> (${esc(teamName)})`
        : `<strong>${esc(orgName)}</strong>`;
      const lead = inviterName
        ? `${esc(inviterName)} invited you to join ${where}`
        : `You've been invited to join ${where}`;
      // Players live in the mobile app, but the account comes first: the
      // button creates it on the web, which then sends them to the store.
      const appLine = role === "player"
        ? " Scoutable for players is an app for iPhone and Android: accept first, then install it."
        : "";
      return {
        subject: inviterName
          ? `${inviterName} invited you to join ${orgName} on Scoutable`
          : `You've been invited to join ${orgName} on Scoutable`,
        html: wrapEmail(
          `Join ${orgName} on Scoutable`,
          `<h1 style="margin:0 0 12px 0;font-size:20px;font-weight:700;color:#111827;letter-spacing:-0.3px;">You're invited to join ${esc(orgName)}</h1>
<p style="margin:0 0 32px 0;font-size:14px;line-height:1.65;color:#6b7280;">
  ${lead} on Scoutable as a <strong>${esc(roleLabel)}</strong>.${appLine} Click below to accept your invitation.
</p>
${ctaButton(inviteUrl, "Accept Invitation")}`,
          "This invitation expires in 7 days. If you weren't expecting this, you can ignore this email.",
        ),
      };
    }

    case "free_refill": {
      const name = d("name");
      const amount = d("amount", "2");
      const expiresOn = d("expires_on");
      const pricingUrl = d("pricing_url", "https://scoutable.se/pricing");
      const games = amount === "1" ? "1 free game" : `${amount} free games`;
      return {
        subject: `We've added ${games} to your Scoutable account`,
        html: wrapEmail(
          `${games} added`,
          `<h1 style="margin:0 0 12px 0;font-size:20px;font-weight:700;color:#111827;letter-spacing:-0.3px;">${
            name ? `${esc(name)}, you` : "You"
          } have ${esc(games)} to import</h1>
<p style="margin:0 0 16px 0;font-size:14px;line-height:1.65;color:#6b7280;">
  You used all your free game imports, so we've topped you up. Open the Scoutable desktop app and import your next game${
    expiresOn ? `. They're yours until <strong>${esc(expiresOn)}</strong>` : ""
  }.
</p>
<p style="margin:0 0 32px 0;font-size:14px;line-height:1.65;color:#6b7280;">
  ${
    d("offer") === "passes"
      ? "Want more games? In the desktop app you can buy a single game for 129 kr, with MP4 export included, or go Pro for every game from 399 kr a month."
      : "Want to stop counting games? Pro has no limit at all, from 399 kr a month."
  }
</p>
${ctaButton(pricingUrl, "See plans")}`,
          "You received this because you have a Scoutable account.",
          d("unsubscribe_url"),
        ),
      };
    }

    case "player_purchase": {
      // Sent once per purchase by fulfill_player_purchase. It confirms that
      // access started at once, which ends the right of withdrawal for
      // digital content (distansavtalslagen 2 kap. 11 §) — the confirmation
      // has to say so.
      const isPass = d("kind") === "season_pass";
      const season = d("season_label");
      const team = d("team_name");
      const amount = d("amount");
      const currency = d("currency", "SEK");
      const receiptUrl = d("receipt_url");
      const title = isPass ? `Your season pass${season ? ` ${season}` : ""} is ready` : "Your game is ready";
      const lead = isPass
        ? `Every ${team ? esc(team) : "team"} game this season is included, playoffs too. Open the Scoutable desktop app and import your games.`
        : "Open the Scoutable desktop app and import your game. Export is open for all your games.";
      return {
        subject: isPass ? `Your Scoutable season pass${season ? ` ${season}` : ""}` : "Your Scoutable game",
        html: wrapEmail(
          title,
          `<h1 style="margin:0 0 12px 0;font-size:20px;font-weight:700;color:#111827;letter-spacing:-0.3px;">${esc(title)}</h1>
<p style="margin:0 0 16px 0;font-size:14px;line-height:1.65;color:#6b7280;">${lead}</p>
<p style="margin:0 0 16px 0;font-size:14px;line-height:1.65;color:#6b7280;">
  Paid: <strong>${esc(amount)} ${esc(currency)}</strong>, VAT included.${
    receiptUrl ? ` <a href="${esc(receiptUrl)}" style="color:#0096b1;">View receipt</a>` : ""
  }
</p>
<p style="margin:0;font-size:12px;line-height:1.6;color:#9ca3af;">
  You asked for access right away, so your right of withdrawal ended when access started. Questions about your purchase: hello@scoutable.se
</p>`,
          "You received this because you bought something from Scoutable.",
        ),
      };
    }

    // A one-off message to a user about their own account or data (an issue
    // we found, an apology). Written per send, so every field arrives in
    // `data`; body paragraphs are separated by a blank line. A service
    // notice, not marketing: no unsubscribe link.
    case "service_notice": {
      const heading = d("heading", "A note from Scoutable");
      const paragraphs = d("body")
        .split(/\n{2,}/)
        .map((p) => p.trim())
        .filter(Boolean);
      const ctaUrl = d("cta_url");
      const ctaLabel = d("cta_label", "Open Scoutable");
      const bodyHtml = paragraphs
        .map((p, i) => {
          const last = i === paragraphs.length - 1;
          const margin = last && !ctaUrl ? "0" : last ? "0 0 32px 0" : "0 0 16px 0";
          return `<p style="margin:${margin};font-size:14px;line-height:1.65;color:#6b7280;">${esc(p).replace(/\n/g, "<br>")}</p>`;
        })
        .join("\n");
      return {
        subject: d("subject", heading),
        html: wrapEmail(
          heading,
          `<h1 style="margin:0 0 12px 0;font-size:20px;font-weight:700;color:#111827;letter-spacing:-0.3px;">${esc(heading)}</h1>
${bodyHtml}${ctaUrl ? `\n${ctaButton(ctaUrl, ctaLabel)}` : ""}`,
          d("footer", "You received this because you have a Scoutable account."),
        ),
      };
    }

    // Sent by the welcome queue (10 min after signup) and the 48 h+ reminder.
    // Data: {lang, role, first_name, mac_url, win_url, unsubscribe_url?}.
    case "welcome":
    case "onboarding_reminder": {
      const lang = normalizeLang(d("lang"));
      const copy = onboardingCopy(
        template as OnboardingKind,
        lang,
        d("role") || undefined,
        d("first_name") || undefined,
      );
      const p = (text: string, margin: string) =>
        `<p style="margin:${margin};font-size:14px;line-height:1.65;color:#6b7280;">${esc(text)}</p>`;
      return {
        subject: copy.subject,
        html: wrapEmail(
          copy.heading,
          `${copy.greeting ? p(copy.greeting, "0 0 12px 0") + "\n" : ""}<h1 style="margin:0 0 12px 0;font-size:20px;font-weight:700;color:#111827;letter-spacing:-0.3px;">${esc(copy.heading)}</h1>
${p(copy.body, "0 0 16px 0")}
${p(copy.roleLine, "0 0 32px 0")}
${ctaButton(d("mac_url"), copy.mac)}
<div style="height:12px;line-height:12px;font-size:0;">&nbsp;</div>
${ctaButton(d("win_url"), copy.windows)}`,
          copy.footer,
          template === "onboarding_reminder" ? d("unsubscribe_url") : undefined,
          lang,
          copy.unsubscribe,
        ),
      };
    }

    default:
      throw new Error(`Unknown template: ${template}`);
  }
}

// ---------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "POST",
        "Access-Control-Allow-Headers": "content-type, x-email-secret",
      },
    });
  }

  if (req.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  // Verify shared secret. Fail closed: this function is reachable from the
  // public internet and sends from noreply@scoutable.se — a missing secret
  // must never mean "no auth".
  if (!EMAIL_SECRET) {
    console.error(
      "[send-email] EMAIL_NOTIFICATION_SECRET is not configured — refusing all requests",
    );
    return new Response("Server misconfigured", { status: 500 });
  }
  if ((req.headers.get("x-email-secret") ?? "") !== EMAIL_SECRET) {
    return new Response("Unauthorized", { status: 401 });
  }

  let body: SendEmailRequest;
  try {
    body = await req.json();
  } catch {
    return new Response("Invalid JSON", { status: 400 });
  }

  const { to, template, data, batch } = body;
  const json = (status: number, payload: unknown) =>
    new Response(JSON.stringify(payload), {
      status,
      headers: { "Content-Type": "application/json" },
    });

  const messages = batch ?? (to ? [{ to, data }] : []);
  if (!template || messages.length === 0 || messages.some((m) => !m?.to)) {
    return json(400, { error: "Missing required fields: template and to (or batch[].to)" });
  }
  if (messages.length > BATCH_MAX) {
    return json(400, { error: `A batch holds at most ${BATCH_MAX} emails` });
  }

  // Skip actual sending if no API key (local dev without Resend)
  if (!RESEND_API_KEY) {
    console.log(
      `[send-email] No API key configured — skipping ${messages.length} email(s) (template: ${template})`,
    );
    return json(200, { ok: true, skipped: true });
  }

  const marketing = MARKETING_TEMPLATES.has(template as TemplateId);
  if (marketing && messages.some((m) => !m.data?.unsubscribe_url)) {
    return json(400, { error: "Marketing emails need data.unsubscribe_url" });
  }

  let emails: Array<{
    from: string;
    to: string[];
    subject: string;
    html: string;
    headers?: Record<string, string>;
  }>;
  try {
    emails = messages.map((m) => {
      const result: TemplateResult = renderTemplate(template as TemplateId, m.data ?? {}, APP_URL);
      if (!marketing) return { from: FROM_BY_TEMPLATE[template as TemplateId] ?? FROM, to: [m.to], subject: result.subject, html: result.html };
      // One-click unsubscribe posts to the API route next to the page link.
      const oneClick = m.data!.unsubscribe_url.replace("/unsubscribe?", "/api/unsubscribe?");
      return {
        from: FROM_MARKETING,
        to: [m.to],
        subject: result.subject,
        html: result.html,
        headers: {
          "List-Unsubscribe": `<${oneClick}>, <mailto:hello@scoutable.se?subject=unsubscribe>`,
          "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        },
      };
    });
  } catch (e) {
    return json(400, { error: String(e) });
  }

  const resendRes = batch
    ? await postToResend("/emails/batch", emails)
    : await postToResend("/emails", emails[0]);

  if (!resendRes.ok) {
    const errText = await resendRes.text();
    console.error(
      `[send-email] Resend error for ${batch ? `a batch of ${emails.length}` : to} (template: ${template}):`,
      errText,
    );
    return new Response(JSON.stringify({ error: errText }), {
      status: 502,
      headers: { "Content-Type": "application/json" },
    });
  }

  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
});

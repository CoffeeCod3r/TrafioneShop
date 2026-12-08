/**
 * The "your gift ideas" e-mail: plain HTML with tables and inline CSS (Gmail, phones), plus a text version.
 * Pure (relative imports only): links, operator data and the sign-up links come in as arguments.
 */
import type { EmailMessage } from "../services/email.ts";
import { formatPln, type SavedResult } from "./content.ts";

export type OperatorInfo = { name: string | null; address: string | null; contactEmail: string; siteUrl: string };

/** Present only when the visitor ticked the reminder box: double opt-in link and the way out. */
export type ReminderLinks = { confirmUrl: string; unsubscribeUrl: string; oneClickUrl: string };

export const AFFILIATE_NOTICE = "Linki do sklepów to w części linki partnerskie: przy zakupie dostajemy prowizję, cena się dla Ciebie nie zmienia.";

const INK = "#2b1b2e";
const MUTED = "#6b6470";
const ACCENT = "#c2185b";
const FONT = "font-family:Arial,Helvetica,sans-serif";

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

function itemRow(item: SavedResult["items"][number], position: number): string {
  return `<tr><td style="padding:16px 0;border-top:1px solid #eadfe6">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td width="96" valign="top" style="width:96px;padding-right:14px"><a href="${escapeHtml(item.href)}"><img src="${escapeHtml(item.imageUrl)}" width="96" height="96" alt="${escapeHtml(item.imageAlt || item.name)}" style="display:block;width:96px;height:96px;object-fit:contain;border:0;border-radius:10px;background:#ffffff"></a></td>
<td valign="top" style="${FONT};color:${INK}">
<div style="font-size:16px;font-weight:bold;line-height:1.35">${position}. ${escapeHtml(item.name)}</div>
<div style="font-size:15px;line-height:1.6"><strong>${escapeHtml(formatPln(item.pricePln))}</strong> <span style="color:${MUTED}">· ${escapeHtml(item.shop)}</span></div>
${item.reason ? `<div style="font-size:14px;line-height:1.45;color:${MUTED}">Dlaczego pasuje: ${escapeHtml(item.reason)}</div>` : ""}
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:10px"><tr><td bgcolor="${ACCENT}" style="border-radius:8px"><a href="${escapeHtml(item.href)}" style="display:inline-block;padding:10px 18px;${FONT};font-size:14px;font-weight:bold;color:#ffffff;text-decoration:none">Zobacz w sklepie</a></td></tr></table>
</td></tr></table>
</td></tr>`;
}

export function resultsEmail(input: {
  to: string;
  content: SavedResult;
  operator: OperatorInfo;
  reminder?: ReminderLinks | null;
}): EmailMessage {
  const { to, content, operator, reminder = null } = input;
  const subject = `Twoje propozycje prezentów dla: ${content.recipient}`;
  const privacyUrl = new URL("/prywatnosc", operator.siteUrl).toString();
  const operatorLine = [operator.name, operator.address, operator.contactEmail].filter(Boolean).join(", ");
  const oneOff = reminder
    ? "Wysyłamy tę wiadomość na Twoją prośbę. Przypomnienia zaczną przychodzić dopiero po potwierdzeniu zapisu."
    : "Wysyłamy tę wiadomość jednorazowo na Twoją prośbę. Adresu nie zapisujemy w naszej bazie i nie użyjemy go ponownie.";

  const dedications = content.dedications.length
    ? `<tr><td style="padding:16px 0;border-top:1px solid #eadfe6;${FONT};color:${INK}"><div style="font-size:18px;font-weight:bold;padding-bottom:6px">Dedykacje na kartkę</div>${content.dedications
        .map((text) => `<p style="margin:8px 0;font-size:15px;line-height:1.5">„${escapeHtml(text)}”</p>`)
        .join("")}</td></tr>`
    : "";
  const confirm = reminder
    ? `<tr><td style="padding:16px;border:2px solid ${ACCENT};border-radius:10px;${FONT};color:${INK};font-size:15px;line-height:1.5">Chcesz dostawać przypomnienia przed kolejnymi okazjami? Potwierdź zapis (link ważny 7 dni):<br><a href="${escapeHtml(reminder.confirmUrl)}" style="color:${ACCENT};font-weight:bold">Potwierdzam przypomnienia</a></td></tr>`
    : "";

  const html = `<!doctype html>
<html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:#fff6f9">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#fff6f9"><tr><td align="center" style="padding:20px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px">
<tr><td style="${FONT};color:${INK};padding-bottom:12px"><div style="font-size:14px;font-weight:bold;color:${ACCENT}">Prezentoskop</div><h1 style="margin:6px 0 0;font-size:22px;line-height:1.3">${escapeHtml(subject)}</h1></td></tr>
${content.items.map((item, index) => itemRow(item, index + 1)).join("\n")}
${dedications}
<tr><td style="padding:16px 0;border-top:1px solid #eadfe6;${FONT};font-size:15px"><a href="${escapeHtml(content.resultUrl)}" style="color:${ACCENT};font-weight:bold">Otwórz stronę z wynikiem</a></td></tr>
${confirm}
<tr><td style="padding-top:18px;${FONT};font-size:12px;line-height:1.6;color:${MUTED}">
<p style="margin:0 0 8px">${escapeHtml(AFFILIATE_NOTICE)} Ceny mogły się zmienić od chwili sprawdzenia.</p>
<p style="margin:0 0 8px">${escapeHtml(oneOff)}</p>
<p style="margin:0 0 8px">Prezentoskop – ${escapeHtml(operatorLine)}</p>
<p style="margin:0"><a href="${escapeHtml(privacyUrl)}" style="color:${MUTED}">Polityka prywatności</a>${
    reminder ? ` · <a href="${escapeHtml(reminder.unsubscribeUrl)}" style="color:${MUTED}">Wypisz się</a>` : ""
  }</p>
</td></tr>
</table>
</td></tr></table>
</body></html>`;

  const text = [
    subject,
    "",
    ...content.items.flatMap((item, index) => [
      `${index + 1}. ${item.name}`,
      `${formatPln(item.pricePln)} · ${item.shop}`,
      ...(item.reason ? [`Dlaczego pasuje: ${item.reason}`] : []),
      `Zobacz w sklepie: ${item.href}`,
      "",
    ]),
    ...(content.dedications.length ? ["Dedykacje na kartkę:", ...content.dedications.map((line) => `„${line}”`), ""] : []),
    `Strona z wynikiem: ${content.resultUrl}`,
    ...(reminder ? ["", `Potwierdź przypomnienia (link ważny 7 dni): ${reminder.confirmUrl}`] : []),
    "",
    "—",
    AFFILIATE_NOTICE,
    oneOff,
    `Prezentoskop – ${operatorLine}`,
    `Polityka prywatności: ${privacyUrl}`,
    ...(reminder ? [`Wypisz się: ${reminder.unsubscribeUrl}`] : []),
  ].join("\n");

  return {
    to,
    subject,
    text,
    html,
    ...(reminder
      ? { headers: { "List-Unsubscribe": `<${reminder.oneClickUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } }
      : {}),
  };
}

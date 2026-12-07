/**
 * Email templates — plain functions returning {subject, html, text}.
 *
 * Deliberately no template engine: the messages are short, brand
 * styling is inline (email clients strip <style>), and a function per
 * message keeps every variable explicit and type-checked. Colours come
 * from Truekeeps-Brand-Kit: Paper ground, Indigo headings, one Rose 600
 * button. The logo is a hosted PNG because many email clients won't
 * render SVG. No emoji (brand rule).
 */

import { finishName, formatPKR } from "@shared/pricing";
import { config } from "../config";
import { SUPPORT_WHATSAPP } from "@shared/payments";

const BRAND = {
  paper: "#FBF6F0",
  indigo: "#2A1E5C",
  /** Ink 400, solid stand-in for the kit's Ink at 85% */
  body: "#404442",
  /** Indigo 400 */
  soft: "#595080",
  /** Rose 600, the kit's button colour */
  button: "#CA3A58",
  /** Rose 700, for small Rose text */
  roseText: "#A5324A",
  /** Mist 300 */
  line: "#DEE2E1",
};

/**
 * The frame every email shares (owner, 2026-11-22: "can we make it more
 * professional"): an Indigo band with the white logo and, for order mail, the
 * order number; a white card; a footer with help hours and the policies.
 * Tables, inline styles and a hosted PNG logo, because email clients strip
 * <style> and many won't show SVG. Exported for server/notify/templates.ts.
 */
export function emailFrame(title: string, bodyHtml: string, opts: { reference?: string; preheader?: string } = {}): string {
  const app = config.appUrl;
  const pre = opts.preheader
    ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(opts.preheader)}</div>`
    : "";
  return `<!doctype html><html><body style="margin:0;background:${BRAND.paper};font-family:Figtree,Helvetica,Arial,sans-serif;color:${BRAND.body}">${pre}
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${BRAND.paper};padding:32px 16px">
<tr><td align="center">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#fff;border-radius:14px;overflow:hidden">
<tr><td style="background:${BRAND.indigo};padding:22px 28px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr>
<td><img src="${app}/email-logo-white.png" width="140" height="28" alt="truekeeps" style="display:block;border:0"></td>
${opts.reference ? `<td align="right" style="color:#D9D6E2;font-size:13px;font-weight:600">${escapeHtml(opts.reference)}</td>` : ""}
</tr></table></td></tr>
<tr><td style="padding:28px 28px 8px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0">
<tr><td style="font-size:22px;line-height:30px;font-weight:800;color:${BRAND.indigo};padding:0 0 10px">${title}</td></tr>
${bodyHtml}
</table></td></tr>
<tr><td style="padding:18px 28px 24px;border-top:1px solid ${BRAND.line};font-size:12.5px;line-height:20px;color:${BRAND.soft}">
Help: WhatsApp ${SUPPORT_WHATSAPP.display}, Monday to Friday, 10am to 6pm<br>
<a href="${app}/policies/shipping" style="color:${BRAND.soft}">Shipping</a> · <a href="${app}/policies/refund-and-reprint" style="color:${BRAND.soft}">Refund and reprint</a> · <a href="${app}/policies/cancellation" style="color:${BRAND.soft}">Cancellation</a> · <a href="${app}" style="color:${BRAND.soft}">thetruekeeps.com</a>
</td></tr>
</table></td></tr></table></body></html>`;
}

function shell(title: string, bodyHtml: string, opts: { reference?: string; preheader?: string } = {}): string {
  return emailFrame(title, bodyHtml, opts);
}

/** Label / value rows, value on the right: the order details and bank details. */
function factTable(rows: Array<[string, string]>): string {
  const tr = rows
    .map(
      ([k, v], i) =>
        `<tr><td style="padding:9px 0;font-size:14px;color:${BRAND.soft};${i ? `border-top:1px solid ${BRAND.line};` : ""}">${escapeHtml(k)}</td><td align="right" style="padding:9px 0;font-size:14px;font-weight:700;color:${BRAND.indigo};${i ? `border-top:1px solid ${BRAND.line};` : ""}">${escapeHtml(v)}</td></tr>`,
    )
    .join("");
  return `<tr><td style="padding:6px 0 10px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid ${BRAND.line};border-radius:10px;padding:2px 14px">${tr}</table></td></tr>`;
}

/** The delivery promise, the same everywhere (shipping policy). */
const DELIVERY_LINE = "Most books reach you in 4 to 7 working days after your payment is confirmed.";

function button(href: string, label: string): string {
  return `<tr><td style="padding:18px 0"><a href="${href}" style="display:inline-block;background:${BRAND.button};color:#fff;text-decoration:none;font-weight:700;padding:14px 24px;border-radius:999px">${label}</a></td></tr>`;
}

function para(text: string): string {
  return `<tr><td style="font-size:16px;line-height:26px;padding:4px 0">${text}</td></tr>`;
}

export function magicLinkEmail(params: { url: string; expiresMinutes: number }) {
  const { url, expiresMinutes } = params;
  return {
    subject: "Your TrueKeeps sign-in link",
    html: shell(
      "Sign in to TrueKeeps",
      para("Tap the button below to sign in. This link works once and expires in " + expiresMinutes + " minutes.") +
        button(url, "Sign in") +
        para(`<span style="color:${BRAND.soft};font-size:14px">If you didn't request this, you can ignore it. Nothing happens unless the link is opened.</span>`),
    ),
    text: `Sign in to TrueKeeps\n\nOpen this link to sign in (expires in ${expiresMinutes} minutes):\n${url}\n\nIf you didn't request this, ignore this email.`,
  };
}

export function orderConfirmedEmail(params: {
  orderNumber: string;
  title: string;
  totalMinor: number;
  qty: number;
  binding: string;
  finish: string;
  orderUrl: string;
  /** sandbox payment — say so plainly so nobody expects a book */
  testMode: boolean;
}) {
  const { orderNumber, title, totalMinor, qty, binding, finish, orderUrl, testMode } = params;
  const total = formatPKR(totalMinor);
  const bindingName = binding.charAt(0).toUpperCase() + binding.slice(1);
  const details = `${qty} × ${bindingName}, 12×12 in, ${finishName(finish).toLowerCase()} finish`;
  const testNote = testMode
    ? para(`<b style="color:${BRAND.roseText}">Test order.</b> This was paid in Safepay's sandbox, so no money moved and nothing will be printed.`)
    : "";
  return {
    subject: `${testMode ? "[TEST] " : ""}Order ${orderNumber} confirmed: printing now`,
    html: shell(
      "Thank you. Your book is going to print.",
      testNote +
        para(`We've received your payment of <b>${total}</b>. Here's what you ordered:`) +
        factTable([
          ["Book", title],
          ["Details", details],
          ["Paid", total],
        ]) +
        para(`${DELIVERY_LINE} We'll email you again when it's on its way.`) +
        button(orderUrl, "See your order"),
      { reference: `Order ${orderNumber}`, preheader: `Payment received. ${DELIVERY_LINE}` },
    ),
    text:
      (testMode ? "TEST ORDER: paid in Safepay's sandbox, so nothing will be printed.\n\n" : "") +
      `Thank you. Your book is going to print.\n\nOrder ${orderNumber}\n${title}: ${details}\nPaid: ${total}\n\n${DELIVERY_LINE}\nWe'll email you when it's on its way.\nSee your order: ${orderUrl}`,
  };
}

/**
 * An email in the owner's own words (Admin › Notifications › Customer
 * messages, docs/adr/025), already filled in for one order.
 *
 * Approach: the message is plain text written for WhatsApp, so it is laid
 * out the way it reads there. A short first line ("Hey Sara!") becomes the
 * heading, blank lines start new paragraphs, single line breaks stay (the
 * bank details are one line each), and web addresses become links.
 * Everything is escaped first, so whatever the owner types can never become
 * markup. One button closes the email (the customer's order page, or
 * WhatsApp for the bank transfer screenshot).
 */
export function ownerWordsEmail(params: {
  subject: string;
  text: string;
  /** "Order TK-301126-100", top right of the band */
  reference: string;
  button?: { href: string; label: string };
  /** a quieter text link under the button */
  link?: { href: string; label: string };
  /** sandbox payment: say so plainly so nobody expects a book */
  testMode?: boolean;
}) {
  const { subject, text, reference, button: btn, link, testMode } = params;
  const paras = text
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  const first = paras[0] ?? "";
  const headingFromText = first.length <= 60 && !first.includes("\n");
  const heading = headingFromText ? first : subject;
  const rest = headingFromText ? paras.slice(1) : paras;
  const linkify = (escaped: string) => escaped.replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}" style="color:${BRAND.indigo}">${u}</a>`);
  const testNote = testMode
    ? para(`<b style="color:${BRAND.roseText}">Test order.</b> This was paid in Safepay's sandbox, so no money moved and nothing will be printed.`)
    : "";
  const html = emailFrame(
    escapeHtml(heading),
    testNote +
      rest.map((p) => para(linkify(escapeHtml(p)).replace(/\n/g, "<br>"))).join("") +
      (btn ? button(escapeHtml(btn.href), escapeHtml(btn.label)) : "") +
      (link ? para(`<a href="${escapeHtml(link.href)}" style="color:${BRAND.indigo}">${escapeHtml(link.label)}</a>`) : ""),
    { reference, preheader: (rest[0] ?? "").replace(/\s+/g, " ").slice(0, 120) },
  );
  return {
    subject: `${testMode ? "[TEST] " : ""}${subject}`,
    html,
    text:
      (testMode ? "TEST ORDER: paid in Safepay's sandbox, so nothing will be printed.\n\n" : "") +
      paras.join("\n\n") +
      (btn ? `\n\n${btn.label}: ${btn.href}` : "") +
      (link ? `\n${link.label}: ${link.href}` : ""),
  };
}

/**
 * New-review alert for the team (ADMIN_EMAILS). Everything the customer
 * typed is escaped: this mail renders their words, so they must never become
 * markup. Line breaks are kept so longer messages stay readable.
 */
export function feedbackReceivedEmail(params: {
  topic: string;
  rating: string | null;
  message: string;
  name: string | null;
  contact: string | null;
  orderNumber: string | null;
  adminUrl: string;
}) {
  const { topic, rating, message, name, contact, orderNumber, adminUrl } = params;
  const rows: Array<[string, string | null]> = [
    ["About", topic],
    ["How it went", rating],
    ["From", name],
    ["Reply to", contact],
    ["Order", orderNumber],
  ];
  const facts = rows
    .filter(([, v]) => v)
    .map(([k, v]) => `<b>${k}:</b> ${escapeHtml(v!)}`)
    .join("<br>");
  const body = escapeHtml(message).replace(/\n/g, "<br>");
  return {
    subject: `New review: ${topic}${rating ? ` (${rating})` : ""}`,
    html: shell(
      "New review",
      para(facts) +
        `<tr><td style="font-size:16px;line-height:26px;padding:14px 16px;margin-top:8px;background:${BRAND.paper};border-radius:10px">${body}</td></tr>` +
        button(adminUrl, "Open reviews"),
    ),
    text:
      `New review\n\n` +
      rows.filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join("\n") +
      `\n\n${message}\n\nOpen reviews: ${adminUrl}`,
  };
}

/**
 * A review arrived on /review and waits for the team to publish it
 * (docs/adr/031). Customer text is escaped.
 */
export function reviewReceivedEmail(params: { name: string; rating: number; body: string; files: number; orderNumber: string | null; adminUrl: string }) {
  const { name, rating, body, files, orderNumber, adminUrl } = params;
  const stars = `${rating} of 5`;
  const rows: Array<[string, string | null]> = [
    ["From", name],
    ["Stars", stars],
    ["Photos or videos", files ? String(files) : null],
    ["Order", orderNumber],
  ];
  const facts = rows
    .filter(([, v]) => v)
    .map(([k, v]) => `<b>${k}:</b> ${escapeHtml(v!)}`)
    .join("<br>");
  const text = escapeHtml(body).replace(/\n/g, "<br>");
  return {
    subject: `New review to approve: ${stars} from ${name}`,
    html: shell(
      "New review to approve",
      para(facts) +
        `<tr><td style="font-size:16px;line-height:26px;padding:14px 16px;margin-top:8px;background:${BRAND.paper};border-radius:10px">${text}</td></tr>` +
        para("It shows on the website only after you publish it.") +
        button(adminUrl, "Open reviews"),
    ),
    text:
      `New review to approve\n\n` +
      rows.filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join("\n") +
      `\n\n${body}\n\nIt shows on the website only after you publish it.\nOpen reviews: ${adminUrl}`,
  };
}

/**
 * An affiliate was added (Admin › Affiliates): their link, what they earn and
 * where to see their numbers (docs/adr/022).
 */
export function affiliateWelcomeEmail(params: { name: string; link: string; commission: string; partnersUrl: string; windowDays: number; payoutDay: number }) {
  const { name, link, commission, partnersUrl, windowDays, payoutDay } = params;
  const first = escapeHtml(name.split(/\s+/)[0] || name);
  return {
    subject: "Your TrueKeeps partner link",
    html: shell(
      `Welcome, ${first}`,
      para("Here is your TrueKeeps link. Share it anywhere: a post, a story, a WhatsApp group.") +
        factTable([
          ["Your link", link],
          ["You earn", commission],
          ["Paid", `on the ${payoutDay}th of each month`],
        ]) +
        para(`Anyone who taps your link and orders a book within ${windowDays} days counts for you. They pay the normal price.`) +
        button(partnersUrl, "See your numbers") +
        para(`<span style="color:${BRAND.soft};font-size:14px">Sign in with this email address to see visitors, orders and payouts.</span>`),
    ),
    text: `Welcome, ${name}\n\nYour TrueKeeps link: ${link}\nYou earn: ${commission}\nPaid on the ${payoutDay}th of each month.\n\nAnyone who taps your link and orders a book within ${windowDays} days counts for you.\n\nSee your numbers: ${partnersUrl} (sign in with this email).`,
  };
}

/** The owner marked a monthly payout paid: the amount, the reference, the month. */
export function affiliatePaidEmail(params: { name: string; amount: string; month: string; method: string; reference: string; partnersUrl: string }) {
  const { name, amount, month, method, reference, partnersUrl } = params;
  return {
    subject: `TrueKeeps has paid you ${amount}`,
    html: shell(
      `${amount} is on its way`,
      para(`Hi ${escapeHtml(name.split(/\s+/)[0] || name)}, your commission for ${escapeHtml(month)} has been sent.`) +
        factTable([
          ["Amount", amount],
          ["Sent by", method],
          ["Reference", reference],
        ]) +
        button(partnersUrl, "See the orders it covers"),
    ),
    text: `Hi ${name}, your commission for ${month} has been sent: ${amount} by ${method}, reference ${reference}.\n\nDetails: ${partnersUrl}`,
  };
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

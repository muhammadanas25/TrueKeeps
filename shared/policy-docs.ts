/**
 * The policy documents from Aamir (brand and content), 29 November 2026:
 * Privacy, Cancellation, and Refund and Reprint. Handoff folder
 * "truekeeps-policy-pages" (content/*.md, pages/*.html, css/policy.css).
 *
 * What: each policy's words, kept as the exact Markdown Aamir sent, plus a
 * small parser that turns that Markdown into the designed page's parts
 * (indigo band, sections, tables, contact box). Rendered by
 * client/src/features/landing/policy-doc.tsx.
 *
 * Why Markdown, kept verbatim: "These are legal policies. Use the text in
 * content/*.md exactly." Keeping his file as it is means the words can't
 * drift in a port, and an update is a paste: replace the string, nothing
 * else. The parser only knows the few shapes these files use:
 *
 *   # Title                                   -> eyebrow + <title>
 *   Last updated: <date>                      -> the date line
 *   > Page headline: <h1>  (brush-stroke phrase: "<words>")
 *   first paragraph                           -> the lead under the h1
 *   ## At a glance (top band)                 -> the key points in the band,
 *     - **Point title** point text               one per list item
 *   ## Heading, paragraphs, "- " lists, "| a | b |" tables -> the body
 *   ## Contact us (the last section)          -> the indigo contact box;
 *     a paragraph that is all **bold** is a strong line there
 * Inline: **bold** and [text](/link) only.
 *
 * Placeholders: "[WhatsApp number]" and "[email]" were not final (README:
 * "Remove the number … from the live pages until Aamir confirms").
 * POLICY_FILLS swaps them in, in one place, as each is confirmed. The owner
 * confirmed the number on 2026-12-10 (+92 319 4742419, SUPPORT_WHATSAPP)
 * and the inbox on 2026-12-15 (SUPPORT_EMAIL).
 */

import { SUPPORT_EMAIL, SUPPORT_WHATSAPP } from "./payments";

/** Values for the placeholders in Aamir's files, filled as each is confirmed. */
export const POLICY_FILLS: Record<string, string> = { "[WhatsApp number]": SUPPORT_WHATSAPP.display, "[email]": SUPPORT_EMAIL };

export const PRIVACY_MD = `# Privacy Policy

Last updated: 29 November 2026

> Page headline: Your photos, kept private.  (brush-stroke phrase: "private")

Your photos hold your loved ones' memories. We treat them that way.

## At a glance (top band)

- **Encrypted all the way** Your photos are locked with AES-256 encryption, from your phone to our print partner.
- **Location removed** We remove all hidden info from every photo: location, date and camera details.
- **Private by default** Your photos are only used for one thing: printing your album.
- **Printed by a trusted partner** They use your photos only to print, then delete them within a few days.
- **Never sold** We never sell your photos or details. The courier only gets what it needs to deliver.
- **Deleted after 30 days** Photos go 30 days after printing. Drafts go 30 days after your last edit.

## Who we are

The Truekeeps is a Pakistan-based brand that prints personalised photo albums. We are based in Karachi, Pakistan. In this policy, "we", "us" and "our" mean The Truekeeps. "You" means anyone who visits thetruekeeps.com or orders an album from us.

This policy explains what information we collect, why we need it, how we keep it safe, and when we delete it. By using our website, you agree to this policy.

## What information we collect

We only collect what we need to make and deliver your album.

| What we collect | Why we need it | When we ask for it |
| --- | --- | --- |
| Your photos | To build and print your album | When you upload them in the album builder |
| Album details (title, font style, layout style, cover) | To print the album you approved | While you make your book |
| Name, phone number and email | To create your account, send order updates and tracking | When you create an account, before payment |
| Delivery address | To deliver your album | At checkout |
| Payment receipt (bank transfer) | To match and confirm your payment | When you pay |
| Bank account details | To send you a refund | Only if a refund is due |

You can look around our website and try the album builder without signing up. We ask you to create an account before you enter payment details.

For now, we only take payment by bank transfer, so we never ask for your card details. When we add card payments in the future, we will update this policy before we start. We do not collect your CNIC or any other government ID.

## How we protect your photos

**Encrypted from your phone to our print partner.** Your photos are protected with AES-256 encryption while they travel to us, while they are stored with us, and when we send them to our print partner. In simple words, encryption scrambles your files so that nobody without the key can open or see them.

**Location and hidden details removed.** Every photo carries hidden information, like where it was taken, the date and the camera or phone used. We remove all of it from every photo you upload.

**Printed by our trusted print partner.** We work with one trusted print partner. We send them your photos securely, only to print your album. They delete the files within a few days of printing.

**Only seen to be printed.** Only our print partner handles your photo files, and only to print your album. Nobody looks at your photos for any other reason.

**Never used for marketing without your clear permission.** We never post your photos or album on our website or social media unless you clearly say yes first. For example, if you send us an unboxing video, we will ask before we share it.

## How long we keep things

| What | How long we keep it |
| --- | --- |
| Photos in an ordered album | 30 days after printing, then deleted |
| Photos in an unfinished draft | 30 days after you last edited it, then deleted. Each edit starts the 30 days again |
| Your account | Until you ask us to delete it |
| Order records (name, phone, address, what you ordered, payment receipt) | As long as we need them for tax and accounts |
| Bank details for refunds | Only as long as needed to send your refund and keep it on record |

**Why 30 days after printing?** It gives you time to check your album and report any problem. If there is a print fault or damage, we can reprint it from your saved photos. After 30 days your photos are gone, so a reprint is no longer possible. Please report any problem quickly (see our [Refund and Reprint Policy](/policies/refund-and-reprint)).

## Who we share with

We never sell your photos or your details to anyone. We share only what is needed to print and deliver your album:

- **Our print partner:** your photos and album design, sent securely and encrypted, only to print your album. They delete the files within a few days of printing. They never get your phone number, email or payment details.
- **Couriers (TCS and Leopards):** your name, phone number and delivery address, so they can deliver your parcel. They never get your photos.
- **The law:** if Pakistani law or a court order requires it, we may have to share information with the authorities.

For gift orders, we deliver to the person you choose. We do not put the price or invoice inside the parcel.

## Messages we send

**Order messages.** We send you messages about your order: payment confirmation, printing updates and your tracking number. These are part of your order, so you will always get them.

**Offers and news.** We may also send you offers and news, like new occasions or discounts, by email or WhatsApp. Every offer message lets you unsubscribe. You can also ask us to stop at any time at [email].

## Cookies and tracking

We do not use any tracking or advertising tools on our website right now. That means no Google Analytics and no Facebook (Meta) Pixel.

We only use small files called cookies that the website needs to work, like keeping you logged in and remembering your draft. If we ever add tracking tools in the future, we will update this policy first.

## Your choices and rights

You are in control of your photos and your details. You can ask us to:

- **Delete your photos early.** We will delete them before the 30 days are up. Once your photos are deleted, we cannot reprint your album.
- **Delete your account.** We will delete your account and your saved drafts. We may still keep order records we need for tax and accounts.
- **See or correct your details.** We will tell you what details we hold about you, and fix anything that is wrong.
- **Stop offer messages.** Unsubscribe from any offer message, or tell us at [email].

To make any of these requests, email us at [email] from the email address on your account.

## Changes to this policy

If we change this policy, we will update it on this page and change the date at the top. For big changes, we will also tell you by email.

## Contact us

Questions about your privacy, or a request to delete your photos or account?

**Email: [email]**

The Truekeeps, Karachi, Pakistan
`;

export const CANCELLATION_MD = `# Cancellation Policy

Last updated: 29 November 2026

> Page headline: Changed your mind? Tell us.  (brush-stroke phrase: "Tell us")

If your album has not started printing yet, you can cancel it for a full refund, or change your order. Just tell us as soon as you can.

## At a glance (top band)

- **Tell us any way** Call, WhatsApp or email us. Your request is confirmed when we reply.
- **Not printed yet?** Your choice: a full refund, or change your order.
- **The sooner, the better** We start printing quickly. Once printing starts, it cannot be cancelled.
- **Full refund** Back to your bank account in 3 to 7 working days.

## Why sooner is better

Every Truekeeps album is made only for you, with your own photos. Once printing starts, nobody else can use it, so it cannot be cancelled. We start printing quickly, so please contact us as early as you can.

## How to cancel or change your order

Contact us any way you like: a phone call, WhatsApp or email.

Your request is only confirmed once we reply to you. Until we reply, your order carries on as normal.

- **Phone and WhatsApp:** [WhatsApp number]
- **Email:** [email]
- **Support hours:** Monday to Friday, 10am to 6pm

## What happens next

We check your album with our print partner as soon as we see your request during support hours. What we find decides what you can do:

| Your album | What you can do |
| --- | --- |
| Printing has not started | Your choice: a full refund, or change your order |
| Printing has started | It cannot be cancelled or changed, and no refund is given |

## Your refund

If you choose a refund, you get your full payment back. Refunds are sent by bank transfer within 3 to 7 working days. We will ask you for your bank account details.

## When Truekeeps may cancel your order

We may cancel an order in these cases:

- **Payment not confirmed.** If you paid by bank transfer, please send a clear payment screenshot. If we cannot match your payment within 24 hours, the order is cancelled.
- **Content we cannot print.** We do not print illegal or offensive content.
- **A problem on our side.** If we are unable to print your album for any reason.

If we cancel your order, you always get a full refund.

## Contact us

Changed your mind? Tell us as soon as you can.

**Phone and WhatsApp: [WhatsApp number]**

**Email: [email]**

Monday to Friday, 10am to 6pm
`;

export const REFUND_MD = `# Refund and Reprint Policy

Last updated: 29 November 2026

> Page headline: Something wrong? We reprint it.  (brush-stroke phrase: "We reprint it")

If your album has a print fault, or is lost or damaged on the way, we reprint it. Money refunds are only given when an order is cancelled before printing.

## At a glance (top band)

- **Print fault** Free reprint.
- **Damaged by the courier** Free reprint with an unboxing video. Without a video, 40% off.
- **Lost by the courier** Free reprint.
- **Tell us within 48 hours** On WhatsApp or by email, with your order number and photos.

## Why we reprint instead of refund

Your album holds your loved ones' memories, so what matters most is getting the right album in your hands. And because every album is personal, we cannot resell it or take it back into stock. Money refunds are only given when an order is cancelled before printing.

## What you get in each case

| What happened | What you get |
| --- | --- |
| Print fault (colour printing error, binding problem, missing or cut pages) | Free reprint |
| Damaged by the courier, with an unboxing video | Free reprint |
| Damaged by the courier, without an unboxing video | Reprint at 40% off the album price |
| Parcel lost by the courier | Free reprint |
| A mistake in what you chose or approved | No free reprint or refund. You can order a corrected copy at 10% off |
| You cancelled before printing started | Full refund, or a change to your order |
| We cancelled your order | Full refund |

## What you choose is what we print

Before you order, you see a full preview of your album and approve it. We print exactly what you approve. This is true even when our tools arranged the album for you, because you are the one who checked and approved it.

These are not print faults, and are not covered:

- Spelling or text mistakes you typed
- Photos you used after our low-quality warning was shown
- Small colour differences between your phone screen and paper. Screens glow, paper does not, so prints always look slightly different
- Wrong photos, layout or design that you chose

If you would like a corrected copy, you can place a new order at 10% off.

## How to report a problem

Please contact us on WhatsApp or by email within **48 hours of delivery**. Send us:

- Your order number
- Clear photos of the problem
- A photo of the parcel or box
- An unboxing video, if the album was damaged in delivery

We check every report and reply as soon as we can during support hours.

## Sending the album back

For a reprint, please send the faulty or damaged album back to us using any courier. We pay you back the courier charge.

## Reprint delivery

Free reprints are delivered free. For a reprint at 40% off, or a corrected copy at 10% off, the normal delivery charge applies.

**Please report quickly.** We keep your photos for 30 days after printing, then delete them for your privacy. Reprints are only possible within this time.

## How refunds are paid

Refunds are sent by bank transfer only, within 3 to 7 working days. We will ask you for your bank account details.

## Contact us

Something wrong with your album? Tell us within 48 hours of delivery.

**WhatsApp: [WhatsApp number]**

**Email: [email]**

Monday to Friday, 10am to 6pm
`;

/* ── Parser ─────────────────────────────────────────────────────── */

/** A body block. `text` and list items keep their inline Markdown (**bold**, [link](href)). */
export type DocBlock =
  | { kind: "p"; text: string; strong: boolean }
  | { kind: "list"; items: string[] }
  | { kind: "table"; head: string[]; rows: string[][] };

export interface PolicyDoc {
  title: string;
  updated: string;
  /** the h1 in three parts: the brush stroke goes behind `brush` */
  headline: { before: string; brush: string; after: string };
  lead: string;
  points: Array<{ title: string; text: string }>;
  sections: Array<{ h: string; blocks: DocBlock[] }>;
  /** the last section ("Contact us"), drawn as the indigo box */
  contact: { h: string; blocks: DocBlock[] };
}

const cells = (row: string) =>
  row
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());

/**
 * Markdown (the shapes above) -> PolicyDoc.
 *  1. Fill the placeholders that have values.
 *  2. Split into blank-line separated chunks.
 *  3. Walk them: the title, the date and the headline set fields; a "##"
 *     opens a section; the first paragraph before any section is the lead.
 *  4. The "At a glance" section becomes the points; the last section is the
 *     contact box. Throws on a shape it doesn't know, so a bad paste fails
 *     the build (prerender) instead of quietly dropping words.
 */
export function parsePolicyDoc(md: string): PolicyDoc {
  let text = md;
  for (const [k, v] of Object.entries(POLICY_FILLS)) text = text.split(k).join(v);
  const chunks = text.replace(/\r\n/g, "\n").split(/\n\s*\n/).map((c) => c.trim()).filter(Boolean);

  let title = "";
  let updated = "";
  let headline: PolicyDoc["headline"] | null = null;
  let lead = "";
  const sections: Array<{ h: string; blocks: DocBlock[] }> = [];

  for (const chunk of chunks) {
    if (chunk.startsWith("# ")) {
      title = chunk.slice(2).trim();
    } else if (chunk.startsWith("Last updated:")) {
      updated = chunk.slice("Last updated:".length).trim();
    } else if (chunk.startsWith("> Page headline:")) {
      const m = /^> Page headline:\s*(.+?)\s+\(brush-stroke phrase: "(.+)"\)\s*$/.exec(chunk);
      if (!m) throw new Error(`policy headline not understood: ${chunk}`);
      const at = m[1].indexOf(m[2]);
      if (at < 0) throw new Error(`brush phrase "${m[2]}" not in headline`);
      headline = { before: m[1].slice(0, at), brush: m[2], after: m[1].slice(at + m[2].length) };
    } else if (chunk.startsWith("## ")) {
      sections.push({ h: chunk.slice(3).trim(), blocks: [] });
    } else if (!sections.length) {
      if (lead) throw new Error(`policy text before the first section: ${chunk}`);
      lead = chunk;
    } else {
      const blocks = sections[sections.length - 1].blocks;
      const lines = chunk.split("\n");
      if (lines.every((l) => l.startsWith("- "))) {
        blocks.push({ kind: "list", items: lines.map((l) => l.slice(2).trim()) });
      } else if (lines.every((l) => l.trim().startsWith("|"))) {
        if (lines.length < 3 || !/^[\s|:-]+$/.test(lines[1])) throw new Error(`policy table not understood: ${lines[0]}`);
        blocks.push({ kind: "table", head: cells(lines[0]), rows: lines.slice(2).map(cells) });
      } else {
        const p = lines.join(" ");
        blocks.push({ kind: "p", text: p, strong: /^\*\*[^*]+\*\*$/.test(p) });
      }
    }
  }

  if (!title || !updated || !headline || !lead) throw new Error(`policy "${title}" is missing its title, date, headline or lead`);
  const glance = sections.findIndex((s) => s.h.startsWith("At a glance"));
  if (glance < 0) throw new Error(`policy "${title}" has no "At a glance" section`);
  const points = sections[glance].blocks.flatMap((b) => (b.kind === "list" ? b.items : [])).map((li) => {
    const m = /^\*\*(.+?)\*\*\s*(.*)$/.exec(li);
    if (!m) throw new Error(`key point not understood: ${li}`);
    return { title: m[1], text: m[2] };
  });
  const body = sections.filter((_, k) => k !== glance);
  const contact = body.pop();
  if (!contact || contact.h !== "Contact us") throw new Error(`policy "${title}" must end with "Contact us"`);
  return { title, updated, headline, lead, points, sections: body, contact };
}

/** One inline run: plain text, **bold**, or a [link](href). */
export type InlineRun = { t: "text"; v: string } | { t: "b"; v: string } | { t: "a"; v: string; href: string };

/** Splits inline Markdown into runs (only **bold** and [text](href) are used). */
export function inlineRuns(s: string): InlineRun[] {
  const out: InlineRun[] = [];
  const re = /\*\*(.+?)\*\*|\[([^\]]+)\]\(([^)\s]+)\)/g;
  let last = 0;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    if (m.index > last) out.push({ t: "text", v: s.slice(last, m.index) });
    out.push(m[1] !== undefined ? { t: "b", v: m[1] } : { t: "a", v: m[2], href: m[3] });
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push({ t: "text", v: s.slice(last) });
  return out;
}

/** Inline Markdown as plain words (search descriptions, tests). */
export const plainText = (s: string) => inlineRuns(s).map((r) => r.v).join("");

export const PRIVACY_DOC = parsePolicyDoc(PRIVACY_MD);
export const CANCELLATION_DOC = parsePolicyDoc(CANCELLATION_MD);
export const REFUND_DOC = parsePolicyDoc(REFUND_MD);

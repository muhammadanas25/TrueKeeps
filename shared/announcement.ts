/**
 * The announcement bar: the thin dark pink strip above the top bar on every
 * public page, written in Admin › Announcement bar (owner, 2026-12-10: "need
 * to add an announcement which needs to be handled through the dashboard";
 * canvas "Truekeeps: Home reviews, announcement bar, cover adjust", boards
 * 1 to 3; Ops may edit it too; dark pink, Rose 600, at the owner's request).
 *
 * What: one settings value (app_settings key "announcement", so no
 * migration): the bar on or off, how many seconds each message shows, and
 * the messages in order, each with its words, an optional link, and its own
 * on/off. Shared so the admin form and the server check the same limits.
 *
 * The public endpoint sends only what should show: nothing when the bar is
 * off, and only the messages that are on.
 */

import { z } from "zod";

export const ANNOUNCEMENT_KEY = "announcement";

/** Short enough for one line on a phone. */
export const ANNOUNCEMENT_TEXT_MAX = 90;
export const ANNOUNCEMENT_MAX_MESSAGES = 10;
export const ANNOUNCEMENT_SECONDS = { min: 3, max: 20, default: 6 } as const;

/**
 * A link is a page of this site ("/photo-books", "/review#reviews") or a
 * full https address. Nothing else, so a typo can't make a broken or unsafe
 * link (no "javascript:", no "//other-site").
 */
export const isSafeAnnouncementLink = (href: string) => /^\/(?!\/)[^\s]*$/.test(href) || /^https:\/\/[^\s]+$/.test(href);

const message = z.object({
  id: z.string().min(1).max(40),
  text: z
    .string()
    .trim()
    .min(1, "Write the message")
    .max(ANNOUNCEMENT_TEXT_MAX, `Keep it under ${ANNOUNCEMENT_TEXT_MAX} letters so it fits a phone`),
  href: z
    .string()
    .trim()
    .max(300)
    .nullish()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || isSafeAnnouncementLink(v), "A link starts with / (a page of this site) or https://"),
  on: z.boolean(),
});

/** The stored value, and the body of PUT /api/admin/announcement. */
export const announcementSchema = z.object({
  enabled: z.boolean(),
  seconds: z.number().int().min(ANNOUNCEMENT_SECONDS.min).max(ANNOUNCEMENT_SECONDS.max),
  messages: z.array(message).max(ANNOUNCEMENT_MAX_MESSAGES),
});

export type Announcement = z.infer<typeof announcementSchema>;
export type AnnouncementMessage = Announcement["messages"][number];

export const EMPTY_ANNOUNCEMENT: Announcement = { enabled: false, seconds: ANNOUNCEMENT_SECONDS.default, messages: [] };

/** What GET /api/announcement sends: only what should show now. */
export interface PublicAnnouncement {
  seconds: number;
  messages: Array<{ id: string; text: string; href: string | null }>;
}

/** The stored value (or anything unreadable) → what the website shows. */
export function publicAnnouncement(stored: unknown): PublicAnnouncement {
  const parsed = announcementSchema.safeParse(stored);
  const a = parsed.success ? parsed.data : EMPTY_ANNOUNCEMENT;
  return {
    seconds: a.seconds,
    messages: a.enabled ? a.messages.filter((m) => m.on).map(({ id, text, href }) => ({ id, text, href })) : [],
  };
}

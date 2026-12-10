/**
 * Asking a customer for sharper photos, then for approval (ADR 038; owner's
 * flow, design canvas "Photo QA and re-approval flow", 2026-12-10).
 *
 * The flow:
 *   1. Staff: "Ask for sharper photos" on an order whose Print check lists
 *      blurry spots (ADR 036). The order waits and cannot print.
 *   2. Customer, from a private link (/photos/<token>): replaces each spot's
 *      photo, or keeps it ("No original? Keep it"), then sends. Or keeps all
 *      of them, with one confirm: the order goes on as it was.
 *   3. Staff: the new photos go into the spots they replace, framing kept;
 *      staff check the whole book in the editor and "Send for approval".
 *   4. Customer: sees the updated album and approves. Only then does it
 *      replace the ordered book (the old one is kept as a version) and the
 *      print files rebuild.
 *   Staff can "Print as is" at any point; it is logged.
 *
 * Reminders go out by themselves after 2 and 4 days. The delivery date is
 * paused while the order waits and moves by the time waited.
 *
 * This file holds what both sides need: states, spot names, reply shapes and
 * request bodies.
 */
import { z } from "zod";

export const PHOTO_REQUEST_STATES = [
  /** asked; the customer hasn't sent anything yet */
  "waiting",
  /** the customer sent new photos (and/or kept some); staff to update the book */
  "received",
  /** staff sent the updated book; the customer to approve */
  "review",
  /** the customer approved the updated book; it is the order's book now */
  "approved",
  /** the customer kept every photo as it was */
  "kept",
  /** staff chose to print without waiting */
  "as_is",
] as const;
export type PhotoRequestState = (typeof PHOTO_REQUEST_STATES)[number];

/** While one of these, the order is on hold: no printing. */
export const OPEN_STATES: readonly PhotoRequestState[] = ["waiting", "received", "review"];
export const isOpen = (state: string): boolean => (OPEN_STATES as readonly string[]).includes(state);

/**
 * Orders staff may open in the editor or ask about: paid, and printed or
 * delivered too, for a reprint (owner, 2026-12-11, order TK-041226-100).
 */
export const EDITABLE_STATUSES = ["paid", "in_production", "shipped", "delivered"] as const;
export const isEditableStatus = (status: string): boolean => (EDITABLE_STATUSES as readonly string[]).includes(status);

/** Days after asking when the automatic reminders go out (owner, 2026-12-10: "message automatically"). */
export const REMIND_AFTER_DAYS = [2, 4] as const;

/** What staff read for each state. */
export const PHOTO_STATE_LABEL: Record<PhotoRequestState, string> = {
  waiting: "Waiting for photos",
  received: "Photos received",
  review: "Waiting for approval",
  approved: "Customer approved the update",
  kept: "Customer kept their photos",
  as_is: "Printing as is",
};

/** One spot the customer is asked about: the front cover, or a photo on a page. */
export interface PhotoSpot {
  /** "cover" or "p<page>s<slot>", stable for the request */
  key: string;
  where: "cover" | number;
  slot: number;
  photoId: string;
  /** its dpi when asked */
  dpi: number;
  /** how many photos the page holds, for the name ("Page 17, photo 1") */
  of?: number;
}

export const spotKey = (where: "cover" | number, slot: number) => (where === "cover" ? "cover" : `p${where}s${slot}`);

/** "Front cover", "Page 1", "Page 17, photo 2" */
export function spotLabel(s: Pick<PhotoSpot, "where" | "slot" | "of">): string {
  if (s.where === "cover") return "Front cover";
  return `Page ${s.where + 1}${s.of && s.of > 1 ? `, photo ${s.slot + 1}` : ""}`;
}

/** The customer's answer for one spot. */
export type SpotReply = { photoId: string; w?: number; h?: number; name?: string; at: string } | { kept: true; at: string };
export type SpotReplies = Record<string, SpotReply>;

export const isKept = (r: SpotReply | undefined): r is { kept: true; at: string } => Boolean(r && "kept" in r);

/* ── request bodies ─────────────────────────────────────────────── */

/** POST /api/photos/:token/presign: where to put one new photo. */
export const photoPresignSchema = z.object({
  filename: z.string().min(1).max(255),
  contentType: z.enum(["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"]),
  sizeBytes: z.number().int().positive().max(50 * 1024 * 1024),
});

/** POST /api/photos/:token/spots/:spot: the new photo is up. */
export const photoReplySchema = z.object({
  key: z.string().min(1).max(400),
  filename: z.string().min(1).max(255),
  /** measured by the browser; the server checks the original later */
  width: z.number().int().positive().max(40000).optional(),
  height: z.number().int().positive().max(40000).optional(),
});

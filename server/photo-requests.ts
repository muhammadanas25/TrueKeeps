/**
 * Asking a customer for sharper photos, and their re-approval (ADR 038).
 *
 * What: the server side of the flow in shared/photo-request.ts. Each step is
 * one function here; server/routes/photo-requests.ts only checks who is
 * asking and calls these.
 *
 *   askForPhotos     staff: the spots the Print check finds blurry, a private
 *                    link, the "Ask" email, the order on hold
 *   replyToSpot /    customer: a new photo for a spot, or "keep it"
 *   keepSpot
 *   sendReplies      customer: done; staff are told; reminders stop
 *   keepAll          customer: keep every photo; the order goes on as it was
 *   buildDraft       staff: the order's book with each new photo in the spot
 *                    it replaces, framing kept (the editor starts from this)
 *   sendForApproval  staff: the customer gets the "ready to check" email
 *   approve          customer: the draft becomes the order's book, the old one
 *                    is kept as a version, the print files rebuild
 *   printAsIs        staff: stop waiting, logged
 *
 * The hold: while a request is open (shared/photo-request.ts OPEN_STATES)
 * the order cannot be marked sent to the printer, and the time it waits is
 * added to orders.held_ms when it closes, which moves the delivery date.
 *
 * Reminders: the "photos.remind" job runs every hour and emails customers
 * whose request is still "waiting" 2 and 4 days after the ask.
 */
import { randomBytes } from "crypto";
import { and, desc, eq, inArray, lte, sql } from "drizzle-orm";
import { orderRevisions, orders, photoRequests, type Order, type PhotoRequest } from "@shared/schema";
import { builderDocumentSchema, type BuilderDocument } from "@shared/document";
import { DELIVERY_PROMISE_DAYS } from "@shared/ops";
import { OPEN_STATES, REMIND_AFTER_DAYS, isEditableStatus, isKept, isOpen, spotKey, type PhotoRequestState, type PhotoSpot, type SpotReplies } from "@shared/photo-request";
import type { BookPage, BuilderPhoto } from "../client/src/features/builder/data";
import { blurrySpots } from "../client/src/features/builder/print";
import { opsDb, requireOpsDb } from "./ops/db";
import { storage } from "./storage";
import { config } from "./config";
import { log } from "./logger";
import { register, schedule } from "./jobs";
import { notifyEvent, orderVars } from "./notify/outbox";
import { photoEmail, photoMessage, type PhotoVars } from "./notify/manual";
import { startPrintJob } from "./print/pipeline";
import { pushToProject } from "./orders/book-update";

const DAY = 86_400_000;

/** The customer's page for a request. */
export const photosLink = (token: string) => `${config.appUrl}/photos/${token}`;

/** The order's open request (waiting, received or review), if any. */
export async function openRequest(orderId: string): Promise<PhotoRequest | undefined> {
  const db = requireOpsDb();
  const [r] = await db
    .select()
    .from(photoRequests)
    .where(and(eq(photoRequests.orderId, orderId), inArray(photoRequests.state, OPEN_STATES as PhotoRequestState[])))
    .orderBy(desc(photoRequests.createdAt))
    .limit(1);
  return r;
}

/** The order's open request, or undefined without the ops database (in-memory dev). */
export async function openRequestIfAny(orderId: string): Promise<PhotoRequest | undefined> {
  return opsDb() ? openRequest(orderId) : undefined;
}

/** The order's latest request, open or not. */
export async function latestRequest(orderId: string): Promise<PhotoRequest | undefined> {
  const db = requireOpsDb();
  const [r] = await db.select().from(photoRequests).where(eq(photoRequests.orderId, orderId)).orderBy(desc(photoRequests.createdAt)).limit(1);
  return r;
}

export async function requestByToken(token: string): Promise<PhotoRequest | undefined> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return undefined;
  const db = requireOpsDb();
  const [r] = await db.select().from(photoRequests).where(eq(photoRequests.token, token)).limit(1);
  return r;
}

/** The pages and photos of a saved book, typed for the client's print rules. */
const bookOf = (doc: BuilderDocument) => ({ pages: doc.pages as unknown as BookPage[], photos: doc.photos as unknown as BuilderPhoto[] });

/** The spots of a book that will print blurry (client print.ts, ADR 036), as request spots. */
export function blurrySpotsOf(doc: BuilderDocument): PhotoSpot[] {
  const { pages, photos } = bookOf(doc);
  const cover = { photoId: doc.coverPhotoId ?? photos[0]?.id ?? null, style: doc.coverStyle, frame: (doc.coverFrame ?? null) as BookPage["slots"][number] | null };
  return blurrySpots(pages, photos, cover).map((s) => ({
    key: spotKey(s.where, s.slotIndex),
    where: s.where,
    slot: s.slotIndex,
    photoId: s.photoId,
    dpi: Math.round(s.dpi),
    of: s.where === "cover" ? undefined : pages[s.where]?.slots.length,
  }));
}

/** What the order's book records as warned about: the blurry spots (ADR 036 `flagged`). */
const flaggedOf = (doc: BuilderDocument) => blurrySpotsOf(doc).map((s) => ({ id: s.photoId, flag: "blurry" as const, where: s.where, dpi: s.dpi }));

/** Spots the customer hasn't answered yet. */
export const unanswered = (r: Pick<PhotoRequest, "spots" | "replies">) => (r.spots as PhotoSpot[]).filter((s) => !(r.replies as SpotReplies)[s.key]);

/** When the next reminder is due after `sent` reminders, or null when none is left. */
const nextReminder = (askedAt: Date, sent: number) => (sent < REMIND_AFTER_DAYS.length ? new Date(askedAt.getTime() + REMIND_AFTER_DAYS[sent] * DAY) : null);

/**
 * When the order should arrive: the promise from payment, plus the time it
 * waited for photos. Null while it waits (the date is paused) or before payment.
 */
export function deliverByOf(o: Pick<Order, "paidAt" | "heldMs">, waitingSince?: Date | null): Date | null {
  if (!o.paidAt || waitingSince) return null;
  return new Date(o.paidAt.getTime() + DELIVERY_PROMISE_DAYS * DAY + (o.heldMs ?? 0));
}

/** Queue one photo email to the customer (owner's words) or a staff alert. */
async function tell(event: "photos_asked" | "photos_reminder" | "photos_ready" | "photos_received" | "photos_approved", o: Order, r: PhotoRequest, key: string, extra: Record<string, string> = {}) {
  const p: PhotoVars = { photosLink: photosLink(r.token), count: Math.max(1, unanswered(r).length) };
  const msgKey = event === "photos_asked" ? "photos_ask" : event === "photos_reminder" ? "photos_remind" : event === "photos_ready" ? "photos_ready" : null;
  const customerEmail = msgKey ? await photoEmail(msgKey, o, p).catch(() => null) : null;
  await notifyEvent(event, {
    key,
    orderId: o.id,
    vars: { ...orderVars(o), photosLink: p.photosLink, photosCount: `${p.count} ${p.count === 1 ? "photo" : "photos"}`, ...extra },
    // staff alerts go to staff only: no customer address at all
    customer: msgKey ? { email: o.contactEmail, phone: o.contactPhone } : null,
    customerEmail,
  });
}

/** A step the customer sees on their order's timeline. */
const timeline = (orderId: string, note: string, actor: "admin" | "user" | "system") => storage.addOrderEvent({ orderId, kind: "note", actor, note });

/** Close a request: its state, who, and the time the order waited added to the delivery date. */
async function close(r: PhotoRequest, state: PhotoRequestState, by: string) {
  const db = requireOpsDb();
  const now = new Date();
  const waited = Math.max(0, now.getTime() - r.askedAt.getTime());
  const [done] = await db
    .update(photoRequests)
    .set({ state, resolvedAt: now, resolvedBy: by, nextReminderAt: null })
    .where(and(eq(photoRequests.id, r.id), inArray(photoRequests.state, OPEN_STATES as PhotoRequestState[])))
    .returning();
  if (!done) return null;
  await db.update(orders).set({ heldMs: sql`${orders.heldMs} + ${waited}` }).where(eq(orders.id, r.orderId));
  return done;
}

export class PhotoFlowError extends Error {
  constructor(
    message: string,
    public status = 409,
  ) {
    super(message);
  }
}

/* ── staff ─────────────────────────────────────────────────────── */

/** Staff: ask for sharper photos. For a paid (or printed, for a reprint) order with blurry spots and no open request. */
export async function askForPhotos(o: Order, by: string): Promise<PhotoRequest> {
  if (!isEditableStatus(o.status)) throw new PhotoFlowError("Only a paid order can be asked about");
  if (await openRequest(o.id)) throw new PhotoFlowError("This order is already waiting for photos");
  const spots = blurrySpotsOf(o.documentSnapshot as BuilderDocument);
  if (!spots.length) throw new PhotoFlowError("No spot in this book prints blurry");
  const db = requireOpsDb();
  const askedAt = new Date();
  const [r] = await db
    .insert(photoRequests)
    .values({ orderId: o.id, token: randomBytes(24).toString("base64url"), state: "waiting", spots, replies: {}, askedBy: by, askedAt, nextReminderAt: nextReminder(askedAt, 0) })
    .returning();
  await timeline(o.id, "We asked for sharper copies of a few photos. Your order waits for them.", "admin");
  await tell("photos_asked", o, r, r.id);
  return r;
}

/**
 * Staff: edit the book without asking the customer first (owner, 2026-12-11:
 * staff may already have the original, as with TK-041226-100). Opens a request
 * as "received" with no message to the customer; they hear from us only when
 * staff send the updated album for approval. An open request is reused.
 */
export async function startStaffEdit(o: Order, by: string): Promise<PhotoRequest> {
  if (!isEditableStatus(o.status)) throw new PhotoFlowError("Only a paid order can be edited");
  const open = await openRequest(o.id);
  if (open) return open;
  const db = requireOpsDb();
  const [r] = await db
    .insert(photoRequests)
    .values({ orderId: o.id, token: randomBytes(24).toString("base64url"), state: "received", spots: blurrySpotsOf(o.documentSnapshot as BuilderDocument), replies: {}, askedBy: by, nextReminderAt: null })
    .returning();
  return r;
}

/** Staff: print with the photos as they are. Logged. */
export async function printAsIs(o: Order, by: string): Promise<PhotoRequest> {
  const r = await openRequest(o.id);
  if (!r) throw new PhotoFlowError("This order isn't waiting for photos");
  const done = await close(r, "as_is", by);
  if (!done) throw new PhotoFlowError("The request changed meanwhile. Reload and try again");
  await timeline(o.id, "We're printing your album with the photos as they are.", "admin");
  return done;
}

/** Customer's replacements applied to a book: each new photo in the spot it replaces, framing kept. */
export async function applyReplies(doc: BuilderDocument, r: PhotoRequest): Promise<BuilderDocument> {
  const replies = r.replies as SpotReplies;
  const next: BuilderDocument = structuredClone(doc);
  const have = new Set(next.photos.map((p) => p.id));
  for (const s of r.spots as PhotoSpot[]) {
    const rep = replies[s.key];
    if (!rep || isKept(rep)) continue;
    // the server's own measurement of the original, once the derivative job has run
    const row = await storage.getUploadedPhoto(rep.photoId);
    if (!row) continue;
    if (!have.has(rep.photoId)) {
      next.photos.push({
        id: rep.photoId,
        label: (rep.name ?? "New photo").replace(/\.[^.]+$/, "").slice(0, 120),
        shade: 0,
        url: row.previewUrl ?? row.url ?? undefined,
        w: row.width ?? rep.w,
        h: row.height ?? rep.h,
        hd: true,
      });
      have.add(rep.photoId);
    }
    if (s.where === "cover") {
      next.coverPhotoId = rep.photoId;
      next.coverAuto = false;
      if (next.coverFrame) next.coverFrame = { ...next.coverFrame, photoId: rep.photoId };
    } else {
      const slot = next.pages[s.where]?.slots[s.slot];
      // only if the spot still holds the photo we asked about
      if (slot && slot.photoId === s.photoId) slot.photoId = rep.photoId;
    }
  }
  return next;
}

/** Staff: the book to edit. Made once from the order's book and the customer's photos; kept after that. */
export async function buildDraft(o: Order, by: string): Promise<{ request: PhotoRequest; draft: BuilderDocument }> {
  const r = await openRequest(o.id);
  if (!r) throw new PhotoFlowError("This order isn't waiting for photos");
  if (r.draft) return { request: r, draft: r.draft as BuilderDocument };
  const draft = await applyReplies(o.documentSnapshot as BuilderDocument, r);
  const db = requireOpsDb();
  const [u] = await db.update(photoRequests).set({ draft, draftBy: by, draftAt: new Date() }).where(eq(photoRequests.id, r.id)).returning();
  return { request: u, draft };
}

/** Staff: save the edited book. */
export async function saveDraft(o: Order, doc: unknown, by: string): Promise<PhotoRequest> {
  const r = await openRequest(o.id);
  if (!r) throw new PhotoFlowError("This order isn't waiting for photos");
  if (r.state === "review") throw new PhotoFlowError("This version was sent to the customer. Discard it to make another");
  const parsed = builderDocumentSchema.safeParse(doc);
  if (!parsed.success) throw new PhotoFlowError("That book doesn't look right: " + parsed.error.issues[0]?.message, 400);
  const db = requireOpsDb();
  const [u] = await db.update(photoRequests).set({ draft: parsed.data, draftBy: by, draftAt: new Date() }).where(eq(photoRequests.id, r.id)).returning();
  return u;
}

/** Staff: throw the draft away (and take it back from the customer if it was sent). */
export async function discardDraft(o: Order): Promise<PhotoRequest> {
  const r = await openRequest(o.id);
  if (!r) throw new PhotoFlowError("This order isn't waiting for photos");
  const db = requireOpsDb();
  const back = (r.state === "review" ? (r.receivedAt ? "received" : "waiting") : r.state) as PhotoRequestState;
  const [u] = await db.update(photoRequests).set({ draft: null, draftBy: null, draftAt: null, state: back, sentAt: null }).where(eq(photoRequests.id, r.id)).returning();
  return u;
}

/** Staff: send the edited book to the customer to approve. */
export async function sendForApproval(o: Order, by: string): Promise<PhotoRequest> {
  const r = await openRequest(o.id);
  if (!r) throw new PhotoFlowError("This order isn't waiting for photos");
  if (!r.draft) throw new PhotoFlowError("Open the book and make the changes first");
  const db = requireOpsDb();
  const [u] = await db.update(photoRequests).set({ state: "review", sentAt: new Date(), nextReminderAt: null, draftBy: by }).where(eq(photoRequests.id, r.id)).returning();
  await timeline(o.id, "Your updated album is ready to check.", "admin");
  await tell("photos_ready", o, u, `${u.id}:${u.sentAt!.getTime()}`);
  return u;
}

/* ── customer ──────────────────────────────────────────────────── */

const openOrThrow = (r: PhotoRequest, states: PhotoRequestState[] = ["waiting", "received"]) => {
  if (!states.includes(r.state as PhotoRequestState)) throw new PhotoFlowError(isOpen(r.state) ? "Your updated album is waiting for you to check" : "This is already done. Thank you!");
};

async function saveReplies(r: PhotoRequest, replies: SpotReplies): Promise<PhotoRequest> {
  const db = requireOpsDb();
  // a new photo after staff started editing: put it straight into their draft,
  // in the spot it replaces, keeping every other change they made
  // only the spots whose answer just changed, so nothing staff moved since is undone
  const before = r.replies as SpotReplies;
  const changed: SpotReplies = Object.fromEntries(Object.entries(replies).filter(([k, v]) => JSON.stringify(before[k]) !== JSON.stringify(v)));
  const draft = r.draft && r.state !== "review" && Object.keys(changed).length ? await applyReplies(r.draft as BuilderDocument, { ...r, replies: changed }) : undefined;
  const [u] = await db.update(photoRequests).set({ replies, ...(draft ? { draft } : null) }).where(eq(photoRequests.id, r.id)).returning();
  return u;
}

/** Customer: the new photo for one spot is uploaded (its row already made). */
export async function replyToSpot(r: PhotoRequest, spot: string, reply: { photoId: string; w?: number; h?: number; name?: string }): Promise<PhotoRequest> {
  openOrThrow(r);
  if (!(r.spots as PhotoSpot[]).some((s) => s.key === spot)) throw new PhotoFlowError("Unknown photo", 404);
  return saveReplies(r, { ...(r.replies as SpotReplies), [spot]: { ...reply, at: new Date().toISOString() } });
}

/** Customer: keep one spot's photo as it is (or undo a reply with keep = false). */
export async function keepSpot(r: PhotoRequest, spot: string, keep: boolean): Promise<PhotoRequest> {
  openOrThrow(r);
  if (!(r.spots as PhotoSpot[]).some((s) => s.key === spot)) throw new PhotoFlowError("Unknown photo", 404);
  const replies = { ...(r.replies as SpotReplies) };
  if (keep) replies[spot] = { kept: true, at: new Date().toISOString() };
  else delete replies[spot];
  return saveReplies(r, replies);
}

/** Customer: keep every photo as it is. No new approval: the order goes on as it was ordered. */
export async function keepAll(r: PhotoRequest): Promise<PhotoRequest> {
  openOrThrow(r);
  const o = await storage.getOrder(r.orderId);
  if (!o) throw new PhotoFlowError("Order not found", 404);
  const done = await close(r, "kept", "customer");
  if (!done) throw new PhotoFlowError("This changed meanwhile. Reload the page");
  await timeline(o.id, "You kept your photos as they are. We're printing your album.", "user");
  await tell("photos_received", o, done, `${done.id}:kept`, { what: "The customer kept every photo as it is. The order goes on; print it as ordered." });
  return done;
}

/** Customer: "Send to TrueKeeps". Unanswered spots stay as they are. */
export async function sendReplies(r: PhotoRequest): Promise<PhotoRequest> {
  openOrThrow(r, ["waiting"]);
  const replies = r.replies as SpotReplies;
  const sent = Object.values(replies).filter((x) => !isKept(x)).length;
  if (!sent) return keepAll(r);
  const o = await storage.getOrder(r.orderId);
  if (!o) throw new PhotoFlowError("Order not found", 404);
  const db = requireOpsDb();
  const [u] = await db.update(photoRequests).set({ state: "received", receivedAt: new Date(), nextReminderAt: null }).where(eq(photoRequests.id, r.id)).returning();
  const kept = (r.spots as PhotoSpot[]).length - sent;
  await timeline(o.id, `Thank you! We got ${sent === 1 ? "your new photo" : `your ${sent} new photos`}. We'll send you the updated album to check.`, "user");
  await tell("photos_received", o, u, `${u.id}:received`, {
    what: `The customer sent ${sent} new ${sent === 1 ? "photo" : "photos"}${kept ? ` and kept ${kept} as ${kept === 1 ? "it is" : "they are"}` : ""}.`,
  });
  return u;
}

/**
 * Customer: approve the updated album. It becomes the order's book (the
 * old one is kept as a version), the request closes, the print files rebuild.
 */
export async function approve(r: PhotoRequest): Promise<PhotoRequest> {
  openOrThrow(r, ["review"]);
  if (!r.draft) throw new PhotoFlowError("Nothing to approve yet");
  const o = await storage.getOrder(r.orderId);
  if (!o) throw new PhotoFlowError("Order not found", 404);
  const db = requireOpsDb();
  const draft = r.draft as BuilderDocument;
  const approved: BuilderDocument = { ...draft, flagged: flaggedOf(draft) };
  const versions = await db.select({ version: orderRevisions.version }).from(orderRevisions).where(eq(orderRevisions.orderId, o.id));
  const last = versions.reduce((m, v) => Math.max(m, v.version), 0);
  // the book as first ordered becomes version 1 the first time it is replaced
  if (!last) await db.insert(orderRevisions).values({ orderId: o.id, version: 1, document: o.documentSnapshot, note: "As ordered", createdAt: o.paidAt ?? o.createdAt });
  const version = (last || 1) + 1;
  await db.insert(orderRevisions).values({ orderId: o.id, version, document: approved, note: `Updated by ${r.draftBy ?? "staff"} with sharper photos, approved by the customer` });
  const done = await close(r, "approved", "customer");
  if (!done) throw new PhotoFlowError("This changed meanwhile. Reload the page");
  await db.update(orders).set({ documentSnapshot: approved, updatedAt: new Date() }).where(eq(orders.id, o.id));
  // the customer's own book becomes the approved album too, so what they open
  // is what we print and any edit they make next builds on it
  // (unless they changed their own copy since; then theirs stays and the
  // order page says so: book-update.ts customerCopyOf)
  await pushToProject(o.projectId, approved, o.documentSnapshot as BuilderDocument);
  await timeline(o.id, "You approved your updated album. We're printing it.", "user");
  await tell("photos_approved", o, done, `${done.id}:approved`);
  // the print files were made from the old book
  void startPrintJob(o.id, { force: true, requestedBy: "customer approval" }).catch((err) => log.error({ err, orderId: o.id }, "[photos] print rebuild failed to start"));
  return done;
}

/* ── reminders ─────────────────────────────────────────────────── */

/** Email every customer whose request still waits past a reminder day. */
export async function remindDue(): Promise<void> {
  const db = requireOpsDb();
  const due = await db
    .select()
    .from(photoRequests)
    .where(and(eq(photoRequests.state, "waiting"), lte(photoRequests.nextReminderAt, new Date())))
    .limit(100);
  for (const r of due) {
    const sent = r.remindersSent + 1;
    const [u] = await db
      .update(photoRequests)
      .set({ remindersSent: sent, nextReminderAt: nextReminder(r.askedAt, sent) })
      .where(and(eq(photoRequests.id, r.id), eq(photoRequests.remindersSent, r.remindersSent)))
      .returning();
    if (!u) continue; // another worker got it
    const o = await storage.getOrder(r.orderId);
    if (o) await tell("photos_reminder", o, u, `${u.id}:${sent}`);
  }
  if (due.length) log.info({ reminded: due.length }, "[photos] reminders sent");
}

register("photos.remind", remindDue, { retryLimit: 1 });
schedule("photos.remind", "15 * * * *", 60 * 60_000);

/* ── the admin order page ──────────────────────────────────────── */

/**
 * The order page's "Waiting for photos" card: the latest request with each
 * spot's answer, its messages ready to WhatsApp or email, and the book's
 * versions. Null when the order was never asked.
 */
export async function adminPhotoView(o: Order) {
  const db = requireOpsDb();
  const [r, versions] = await Promise.all([
    latestRequest(o.id),
    db.select({ version: orderRevisions.version, note: orderRevisions.note, createdAt: orderRevisions.createdAt }).from(orderRevisions).where(eq(orderRevisions.orderId, o.id)).orderBy(orderRevisions.version),
  ]);
  if (!r) return versions.length ? { request: null, versions } : null;
  const replies = r.replies as SpotReplies;
  const spots = await Promise.all(
    (r.spots as PhotoSpot[]).map(async (s) => {
      const rep = replies[s.key];
      if (!rep) return { ...s, answer: "waiting" as const };
      if (isKept(rep)) return { ...s, answer: "kept" as const };
      const row = await storage.getUploadedPhoto(rep.photoId);
      return { ...s, answer: "new" as const, px: { w: row?.width ?? rep.w ?? 0, h: row?.height ?? rep.h ?? 0 } };
    }),
  );
  const p: PhotoVars = { photosLink: photosLink(r.token), count: Math.max(1, unanswered(r).length) };
  const messages = await Promise.all((["photos_ask", "photos_remind", "photos_ready"] as const).map((k) => photoMessage(k, o, p)));
  return {
    request: {
      state: r.state,
      link: p.photosLink,
      askedAt: r.askedAt,
      askedBy: r.askedBy,
      remindersSent: r.remindersSent,
      nextReminderAt: r.nextReminderAt,
      receivedAt: r.receivedAt,
      sentAt: r.sentAt,
      resolvedAt: r.resolvedAt,
      resolvedBy: r.resolvedBy,
      hasDraft: Boolean(r.draft),
      draftBy: r.draftBy,
      draftAt: r.draftAt,
      spots,
      messages,
    },
    versions,
  };
}

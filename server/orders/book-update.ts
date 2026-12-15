/**
 * Keeping the customer's book and their order's book in step after ordering
 * (owner, 2026-12-15: "once approved and we edit again it should keep the
 * changes, then allow user to apply any edits after uploading new photos").
 *
 * Two copies of a book exist once it is ordered:
 *  - the customer's working copy, projects.document, which the builder and
 *    the editor save to;
 *  - the order's copy, orders.document_snapshot, which admin, the Print
 *    check and the print files read. It was frozen at checkout.
 *
 * What this module does:
 *  1. pushToProject: when an updated album is approved (ADR 038), the
 *     customer's working copy becomes that album too, new photos included, so
 *     the book they open is the one we print and their next edits build on it.
 *     Not when they changed their own copy since: theirs is kept (ADR 042).
 *  2. bookStatus / applyCustomerEdits: when the customer edits their book after
 *     ordering, step 6 offers "Update my order". Applying it makes their book
 *     the order's book (the previous one kept as a version) and rebuilds the
 *     print files. Allowed only while the order hasn't gone to the printer,
 *     with the same number of printed pages (the price), every photo's
 *     original uploaded, and no update from us waiting for them.
 *
 *  3. customerCopyOf / useCustomerCopy / keepAsOrdered (ADR 042): the admin
 *     order page shows when the customer's copy differs from the order's book
 *     (what changed, and what step 6 told them), side by side, and staff can
 *     put it on the order, even at the printer, or keep the order as it is.
 *     Without this a customer's later changes were invisible to staff.
 *
 * Why not apply every autosave by itself: the editor saves every second, and
 * each apply rebuilds print files; and a customer half-way through changes
 * shouldn't have half a book printed. "Update my order" is their "done".
 */
import { eq } from "drizzle-orm";
import { orderRevisions, orders, photoRequests, type Order } from "@shared/schema";
import type { BuilderDocument } from "@shared/document";
import { printedPageCount } from "@shared/pricing";
import { bookChanges, printableOf, sameBook } from "@shared/book-diff";
import { createHash } from "crypto";
import { storage } from "../storage";
import { opsDb } from "../ops/db";
import { log } from "../logger";
import { photosWithoutOriginals } from "./service";
import { startPrintJob } from "../print/pipeline";
import { blurrySpotsOf, openRequestIfAny } from "../photo-requests";
import { notifyEvent, orderVars } from "../notify/outbox";

export { sameBook };

/**
 * The customer's working copy becomes `doc`, but only while it is still the
 * book the order had before (`previous`): if they changed their own copy
 * since, theirs is kept, and the order page tells staff (customerCopyOf).
 * (2026-12-15: an approval used to replace a customer's own later changes.)
 * Retries once if they saved at the same moment. Returns whether it changed.
 */
export async function pushToProject(projectId: string, doc: BuilderDocument, previous?: BuilderDocument): Promise<boolean> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const project = await storage.getProject(projectId);
    if (!project || project.deletedAt) return false;
    const theirs = project.document as BuilderDocument | null;
    if (theirs && previous && !sameBook(theirs, previous) && !sameBook(theirs, doc)) {
      log.info({ projectId }, "[book-update] the customer changed their own book; kept it");
      return false;
    }
    const r = await storage.updateProjectDocument(projectId, doc, project.documentVersion);
    if (r.ok) return true;
  }
  log.warn({ projectId }, "[book-update] couldn't update the customer's book after approval");
  return false;
}

export type BookStatus =
  | { changed: false }
  | { changed: true; canApply: true }
  | { changed: true; canApply: false; reason: string };

/** Has the customer changed their book since the order's copy, and may it go to the order now? */
export async function bookStatus(o: Order): Promise<BookStatus & { doc?: BuilderDocument }> {
  const project = await storage.getProject(o.projectId);
  const doc = project?.document as BuilderDocument | null | undefined;
  if (!doc || sameBook(doc, o.documentSnapshot as BuilderDocument)) return { changed: false };
  const no = (reason: string) => ({ changed: true as const, canApply: false as const, reason, doc });
  // not paid yet (a bank transfer on its way) changes nothing printed either
  if (o.status !== "paid" && o.status !== "pending_payment") return no("Your album is already with the printer, so these changes won't be printed. Message us on WhatsApp if something must change.");
  const open = await openRequestIfAny(o.id);
  if (open && open.state !== "waiting") return no("We're preparing your updated album. Please check it from the link we sent you.");
  if (printedPageCount(doc.pages) !== printedPageCount((o.documentSnapshot as BuilderDocument).pages)) {
    return no("Adding or removing pages changes the price. Message us on WhatsApp and we'll sort it out.");
  }
  if ((await photosWithoutOriginals(o.projectId, doc)).length) return no("Some photos are still uploading. Keep this page open until they finish.");
  return { changed: true, canApply: true, doc };
}

/** "Update my order": the customer's book becomes the order's book. */
export async function applyCustomerEdits(o: Order): Promise<BookStatus> {
  const s = await bookStatus(o);
  if (!s.changed || !s.canApply || !s.doc) return s;
  const ok = await putOnOrder(o, s.doc, {
    revision: "Changed by the customer after ordering",
    timeline: "You updated your album after ordering. We'll print the new version.",
    actor: "user",
    resolvedBy: "customer (edited the book)",
  });
  if (!ok) return { changed: true, canApply: false, reason: "Please try again in a moment." };
  return { changed: false };
}

/**
 * Make `book` the order's book: the old one kept as a version, an open
 * "send sharper photos" ask that is still waiting answered by it, the team
 * told, the print files rebuilt (once paid). Shared by "Update my order" and
 * staff's "Use their version".
 */
async function putOnOrder(
  o: Order,
  book: BuilderDocument,
  how: { revision: string; timeline: string; actor: "user" | "admin"; resolvedBy: string; by?: string },
): Promise<boolean> {
  const db = opsDb();
  if (!db) return false;
  const doc: BuilderDocument = { ...book, flagged: blurrySpotsOf(book).map((x) => ({ id: x.photoId, flag: "blurry" as const, where: x.where, dpi: x.dpi })) };
  const versions = await db.select({ version: orderRevisions.version }).from(orderRevisions).where(eq(orderRevisions.orderId, o.id));
  const last = versions.reduce((m, v) => Math.max(m, v.version), 0);
  if (!last) await db.insert(orderRevisions).values({ orderId: o.id, version: 1, document: o.documentSnapshot, note: "As ordered", createdAt: o.paidAt ?? o.createdAt });
  await db.insert(orderRevisions).values({ orderId: o.id, version: (last || 1) + 1, document: doc, note: how.revision });
  // the title and page count are kept beside the book for lists, emails and file names
  await db.update(orders).set({ documentSnapshot: doc, title: doc.title.trim() || o.title, pageCount: doc.pages.length, updatedAt: new Date() }).where(eq(orders.id, o.id));
  // fixing it themselves answers an open "send sharper photos" ask
  const open = await openRequestIfAny(o.id);
  if (open?.state === "waiting") {
    const waited = Math.max(0, Date.now() - open.askedAt.getTime());
    await db.update(photoRequests).set({ state: "approved", resolvedAt: new Date(), resolvedBy: how.resolvedBy, nextReminderAt: null }).where(eq(photoRequests.id, open.id));
    await db.update(orders).set({ heldMs: (o.heldMs ?? 0) + waited }).where(eq(orders.id, o.id));
  }
  await storage.addOrderEvent({ orderId: o.id, kind: "note", actor: how.actor, note: how.timeline });
  const paid = o.status !== "pending_payment";
  void notifyEvent("photos_received", {
    key: `${o.id}:edit:${Date.now()}`,
    orderId: o.id,
    vars: {
      ...orderVars(o),
      what: how.by
        ? `${how.by} put the customer's own changes on the order.${paid ? " The print file is rebuilding from the new version." : ""}`
        : `The customer changed their album after ordering.${paid ? " The print file is rebuilding from the new version." : ""}`,
    },
  });
  // nothing to print until it's paid; marking it paid builds the file then
  if (paid) void startPrintJob(o.id, { force: true, requestedBy: how.by ? `${how.by} (customer's changes)` : "customer edit" }).catch((err) => log.error({ err, orderId: o.id }, "[book-update] print rebuild failed to start"));
  return true;
}

/* ── staff: the customer's own copy (owner, 2026-12-15) ────────────── */

/** Orders whose book can still change: not shipped, not closed. */
const OPEN_FOR_CHANGES = new Set(["pending_payment", "paid", "in_production"]);

/** The app_settings key that remembers "Keep as ordered" for one order. */
const keptKey = (orderId: string) => `customer-copy-kept:${orderId}`;

/** A short fingerprint of one copy, so "Keep as ordered" lasts only until it changes again. */
const fingerprint = (doc: BuilderDocument) => createHash("sha256").update(printableOf(doc)).digest("hex").slice(0, 32);

/** What the order page says about the customer's own copy. */
export type CustomerCopy = {
  /** when they last saved it */
  editedAt: string;
  /** "Cover", "Page 6", "Style", "2 pages added" (shared/book-diff.ts) */
  changes: string[];
  pagesBefore: number;
  pagesAfter: number;
  /** printed pages differ, so the price would too */
  priceChanges: boolean;
  /** what step 6 tells them instead of "Update my order", if anything */
  customerTold: string | null;
  /** staff chose "Keep as ordered" for exactly this copy */
  kept: boolean;
};

/**
 * Has the customer changed their own copy since the order's book was set?
 * Null when it's the same, or the order can no longer change.
 */
export async function customerCopyOf(o: Order): Promise<CustomerCopy | null> {
  if (!OPEN_FOR_CHANGES.has(o.status)) return null;
  const project = await storage.getProject(o.projectId);
  const theirs = project?.document as BuilderDocument | null | undefined;
  const ordered = o.documentSnapshot as BuilderDocument;
  if (!project || project.deletedAt || !theirs || sameBook(theirs, ordered)) return null;
  const status = await bookStatus(o);
  const kept = (await storage.getSetting(keptKey(o.id))) === fingerprint(theirs);
  return {
    editedAt: project.updatedAt.toISOString(),
    changes: bookChanges(ordered, theirs),
    pagesBefore: ordered.pages.length,
    pagesAfter: theirs.pages.length,
    priceChanges: printedPageCount(theirs.pages) !== printedPageCount(ordered.pages),
    customerTold: status.changed && !status.canApply ? status.reason : null,
    kept,
  };
}

/** Both copies, for the side-by-side view. */
export async function customerCopyBooks(o: Order): Promise<{ ordered: BuilderDocument; theirs: BuilderDocument } | null> {
  const project = await storage.getProject(o.projectId);
  const theirs = project?.document as BuilderDocument | null | undefined;
  if (!project || project.deletedAt || !theirs) return null;
  return { ordered: o.documentSnapshot as BuilderDocument, theirs };
}

export class CustomerCopyError extends Error {
  constructor(message: string, public status = 409) {
    super(message);
  }
}

/**
 * Staff: "Use their version". Unlike "Update my order" this works at the
 * printer too (a reprint is staff's call) and with a different page count
 * (the page asks first; any price difference is settled by hand).
 */
export async function useCustomerCopy(o: Order, by: string): Promise<void> {
  if (!OPEN_FOR_CHANGES.has(o.status)) throw new CustomerCopyError("This order has shipped or closed, so its book can't change");
  const books = await customerCopyBooks(o);
  if (!books || sameBook(books.theirs, books.ordered)) throw new CustomerCopyError("The order already has the customer's version");
  const open = await openRequestIfAny(o.id);
  if (open && open.state !== "waiting") throw new CustomerCopyError("An updated album is with the customer or being prepared. Discard it on the Photos card first");
  if ((await photosWithoutOriginals(o.projectId, books.theirs)).length) throw new CustomerCopyError("Some of the customer's photos are still uploading. Try again once they finish");
  const ok = await putOnOrder(o, books.theirs, {
    revision: `Changed by the customer after ordering, put on the order by ${by}`,
    timeline: "We updated your order with the changes you made to your album.",
    actor: "admin",
    resolvedBy: `${by} (the customer's own changes)`,
    by,
  });
  if (!ok) throw new CustomerCopyError("Please try again in a moment", 503);
}

/** Staff: "Keep as ordered". Hides the notice until the customer changes something again. */
export async function keepAsOrdered(o: Order, staffId: string | null): Promise<void> {
  const books = await customerCopyBooks(o);
  if (!books) return;
  await storage.setSetting(keptKey(o.id), fingerprint(books.theirs), staffId);
}

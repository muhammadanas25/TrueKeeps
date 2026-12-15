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
 *  2. bookStatus / applyCustomerEdits: when the customer edits their book after
 *     ordering, step 6 offers "Update my order". Applying it makes their book
 *     the order's book (the previous one kept as a version) and rebuilds the
 *     print files. Allowed only while the order hasn't gone to the printer,
 *     with the same number of printed pages (the price), every photo's
 *     original uploaded, and no update from us waiting for them.
 *
 * Why not apply every autosave by itself: the editor saves every second, and
 * each apply rebuilds print files; and a customer half-way through changes
 * shouldn't have half a book printed. "Update my order" is their "done".
 */
import { eq } from "drizzle-orm";
import { orderRevisions, orders, photoRequests, type Order } from "@shared/schema";
import type { BuilderDocument } from "@shared/document";
import { printedPageCount } from "@shared/pricing";
import { storage } from "../storage";
import { opsDb } from "../ops/db";
import { log } from "../logger";
import { photosWithoutOriginals } from "./service";
import { startPrintJob } from "../print/pipeline";
import { blurrySpotsOf, openRequestIfAny } from "../photo-requests";
import { notifyEvent, orderVars } from "../notify/outbox";

/** Fields that change without the printed book changing. */
const IGNORED = new Set(["flagged", "customized"]);

/** The book as printed, in a form two copies can be compared by. */
function printable(doc: BuilderDocument): string {
  const canonical = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(canonical);
    if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      return Object.keys(o)
        .filter((k) => !IGNORED.has(k) && o[k] !== undefined && o[k] !== null)
        .sort()
        .reduce<Record<string, unknown>>((out, k) => ((out[k] = canonical(o[k])), out), {});
    }
    return v;
  };
  return JSON.stringify(canonical(doc));
}

export const sameBook = (a: BuilderDocument, b: BuilderDocument) => printable(a) === printable(b);

/**
 * The customer's working copy becomes `doc`. Retries once if they saved at the
 * same moment; their open editor picks the new copy up on its next save
 * (a version conflict makes it adopt the server's copy) or next visit.
 */
export async function pushToProject(projectId: string, doc: BuilderDocument): Promise<void> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const project = await storage.getProject(projectId);
    if (!project || project.deletedAt) return;
    const r = await storage.updateProjectDocument(projectId, doc, project.documentVersion);
    if (r.ok) return;
  }
  log.warn({ projectId }, "[book-update] couldn't update the customer's book after approval");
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
  if (o.status !== "paid") return no("Your album is already with the printer, so these changes won't be printed. Message us on WhatsApp if something must change.");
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
  const db = opsDb();
  if (!db) return { changed: true, canApply: false, reason: "Please try again in a moment." };
  const doc: BuilderDocument = { ...s.doc, flagged: blurrySpotsOf(s.doc).map((x) => ({ id: x.photoId, flag: "blurry" as const, where: x.where, dpi: x.dpi })) };
  const versions = await db.select({ version: orderRevisions.version }).from(orderRevisions).where(eq(orderRevisions.orderId, o.id));
  const last = versions.reduce((m, v) => Math.max(m, v.version), 0);
  if (!last) await db.insert(orderRevisions).values({ orderId: o.id, version: 1, document: o.documentSnapshot, note: "As ordered", createdAt: o.paidAt ?? o.createdAt });
  await db.insert(orderRevisions).values({ orderId: o.id, version: (last || 1) + 1, document: doc, note: "Changed by the customer after ordering" });
  await db.update(orders).set({ documentSnapshot: doc, updatedAt: new Date() }).where(eq(orders.id, o.id));
  // fixing it themselves answers an open "send sharper photos" ask
  const open = await openRequestIfAny(o.id);
  if (open?.state === "waiting") {
    const waited = Math.max(0, Date.now() - open.askedAt.getTime());
    await db.update(photoRequests).set({ state: "approved", resolvedAt: new Date(), resolvedBy: "customer (edited the book)", nextReminderAt: null }).where(eq(photoRequests.id, open.id));
    await db.update(orders).set({ heldMs: (o.heldMs ?? 0) + waited }).where(eq(orders.id, o.id));
  }
  await storage.addOrderEvent({ orderId: o.id, kind: "note", actor: "user", note: "You updated your album after ordering. We'll print the new version." });
  void notifyEvent("photos_received", {
    key: `${o.id}:edit:${Date.now()}`,
    orderId: o.id,
    vars: { ...orderVars(o), what: "The customer changed their album after ordering. The print file is rebuilding from the new version." },
  });
  void startPrintJob(o.id, { force: true, requestedBy: "customer edit" }).catch((err) => log.error({ err, orderId: o.id }, "[book-update] print rebuild failed to start"));
  return { changed: false };
}

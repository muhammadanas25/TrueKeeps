/**
 * Routes for asking a customer for sharper photos (ADR 038). The work is in
 * server/photo-requests.ts; these check who is asking.
 *
 * Staff (behind the /api/admin gate in routes.ts):
 *   POST   /api/admin/ops/orders/:id/photos/ask      ask; the order waits
 *   POST   /api/admin/ops/orders/:id/photos/edit     staff edit without asking first (no message)
 *   POST   /api/admin/ops/orders/:id/photos/draft    the book to edit (made once)
 *   PUT    /api/admin/ops/orders/:id/photos/draft    save the edited book
 *   DELETE /api/admin/ops/orders/:id/photos/draft    throw it away
 *   POST   /api/admin/ops/orders/:id/photos/send     send it to the customer to approve
 *   POST   /api/admin/ops/orders/:id/photos/as-is    print without waiting (logged)
 *
 * Customer, by the private link's token (no sign-in: the link comes by
 * WhatsApp or email and is opened on a phone; 32 random bytes):
 *   GET    /api/photos/:token                        what to show
 *   POST   /api/photos/:token/presign                where to upload one photo
 *   PUT    /api/photos/:token/bytes/*                (local media store only)
 *   POST   /api/photos/:token/spots/:spot            the new photo is up
 *   POST   /api/photos/:token/spots/:spot/keep       keep this one / undo
 *   POST   /api/photos/:token/send | keep-all | approve
 *   GET    /api/photos/:token/media/*                the book's photos, for this page only
 *
 * Staff use the same customer page to upload photos the customer sent on
 * WhatsApp ("Upload photos for them").
 */
import express, { Router, type Request, type Response } from "express";
import { z } from "zod";
import type { BuilderDocument } from "@shared/document";
import type { Order, PhotoRequest } from "@shared/schema";
import { isKept, isOpen, photoPresignSchema, photoReplySchema, spotLabel, type PhotoSpot, type SpotReplies } from "@shared/photo-request";
import { firstNameOf } from "@shared/messages";
import { whatsappLink } from "@shared/payments";
import { storage } from "../storage";
import { buildPhotoKey, isSafeKey, LocalDiskMediaStore, mediaStore, mediaUrl } from "../media";
import { enqueue } from "../jobs";
import { audit } from "../ops/audit";
import { uploadLimiter, writeLimiter } from "../middleware/rate-limit";
import { asyncHandler, parse } from "./helpers";
import {
  PhotoFlowError,
  approve,
  askForPhotos,
  buildDraft,
  deliverByOf,
  discardDraft,
  keepAll,
  keepSpot,
  printAsIs,
  replyToSpot,
  requestByToken,
  saveDraft,
  sendForApproval,
  sendReplies,
  startStaffEdit,
} from "../photo-requests";

export const photoRequestsRouter = Router();

const who = (req: Request) => req.staff?.name || req.staff?.email || "staff";

/** Run a flow step; its PhotoFlowError becomes a plain answer. */
const step = (fn: (req: Request, res: Response) => Promise<unknown>) =>
  asyncHandler(async (req, res) => {
    try {
      const out = await fn(req, res);
      if (!res.headersSent) res.json(out ?? { ok: true });
    } catch (err) {
      if (err instanceof PhotoFlowError) return res.status(err.status).json({ error: err.message });
      throw err;
    }
  });

async function orderOr404(req: Request, res: Response): Promise<Order | null> {
  const o = await storage.getOrder(req.params.id);
  if (!o) res.status(404).json({ error: "Order not found" });
  return o ?? null;
}

/* ── staff ─────────────────────────────────────────────────────── */

photoRequestsRouter.post(
  "/api/admin/ops/orders/:id/photos/ask",
  writeLimiter,
  step(async (req, res) => {
    const o = await orderOr404(req, res);
    if (!o) return;
    const r = await askForPhotos(o, who(req));
    void audit(req, "order.photos.ask", { type: "order", id: o.id }, { spots: (r.spots as PhotoSpot[]).length });
    return { ok: true };
  }),
);

photoRequestsRouter.post(
  "/api/admin/ops/orders/:id/photos/edit",
  writeLimiter,
  step(async (req, res) => {
    const o = await orderOr404(req, res);
    if (!o) return;
    await startStaffEdit(o, who(req));
    void audit(req, "order.photos.edit", { type: "order", id: o.id });
    return { ok: true };
  }),
);

photoRequestsRouter.post(
  "/api/admin/ops/orders/:id/photos/draft",
  writeLimiter,
  step(async (req, res) => {
    const o = await orderOr404(req, res);
    if (!o) return;
    const { request, draft } = await buildDraft(o, who(req));
    return { draft, state: request.state, spots: request.spots, replies: request.replies, orderNumber: o.orderNumber };
  }),
);

photoRequestsRouter.put(
  "/api/admin/ops/orders/:id/photos/draft",
  express.json({ limit: "8mb" }),
  writeLimiter,
  step(async (req, res) => {
    const o = await orderOr404(req, res);
    if (!o) return;
    await saveDraft(o, (req.body as { document?: unknown })?.document, who(req));
    return { ok: true };
  }),
);

photoRequestsRouter.delete(
  "/api/admin/ops/orders/:id/photos/draft",
  writeLimiter,
  step(async (req, res) => {
    const o = await orderOr404(req, res);
    if (!o) return;
    await discardDraft(o);
    void audit(req, "order.photos.discard", { type: "order", id: o.id });
    return { ok: true };
  }),
);

photoRequestsRouter.post(
  "/api/admin/ops/orders/:id/photos/send",
  writeLimiter,
  step(async (req, res) => {
    const o = await orderOr404(req, res);
    if (!o) return;
    await sendForApproval(o, who(req));
    void audit(req, "order.photos.send", { type: "order", id: o.id });
    return { ok: true };
  }),
);

photoRequestsRouter.post(
  "/api/admin/ops/orders/:id/photos/as-is",
  writeLimiter,
  step(async (req, res) => {
    const o = await orderOr404(req, res);
    if (!o) return;
    await printAsIs(o, who(req));
    void audit(req, "order.photos.as_is", { type: "order", id: o.id });
    return { ok: true };
  }),
);

/* ── customer, by token ────────────────────────────────────────── */

/** A request page stays readable for 30 days after it closes (the "thank you" view), then the link goes dark. */
const READABLE_FOR_MS = 30 * 86_400_000;

async function byToken(req: Request, res: Response): Promise<{ r: PhotoRequest; o: Order } | null> {
  const r = await requestByToken(req.params.token);
  const o = r ? await storage.getOrder(r.orderId) : undefined;
  if (!r || !o || (r.resolvedAt && Date.now() - r.resolvedAt.getTime() > READABLE_FOR_MS)) {
    res.status(404).json({ error: "This link has expired. Message us on WhatsApp and we'll help." });
    return null;
  }
  return { r, o };
}

/** "/media/<key>" → this page's own media route, so the customer needs no sign-in to see their photos. */
const viaToken = (token: string, url: string | null | undefined) => (url && url.startsWith("/media/") ? `/api/photos/${token}/media/${url.slice(7)}` : (url ?? undefined));

/** A book with every photo URL pointed at this page's media route. */
function bookVia(token: string, doc: BuilderDocument): BuilderDocument {
  return { ...doc, photos: doc.photos.map((p) => ({ ...p, url: viaToken(token, p.url) })) };
}

/** What the customer's page shows. */
async function view(r: PhotoRequest, o: Order) {
  const doc = o.documentSnapshot as BuilderDocument;
  const photos = new Map(doc.photos.map((p) => [p.id, p]));
  const replies = r.replies as SpotReplies;
  const spots = await Promise.all(
    (r.spots as PhotoSpot[]).map(async (s) => {
      const p = photos.get(s.photoId);
      const rep = replies[s.key];
      let reply: { kept: true } | { url?: string; w?: number; h?: number; name?: string } | null = null;
      if (rep && isKept(rep)) reply = { kept: true };
      else if (rep) {
        const row = await storage.getUploadedPhoto(rep.photoId);
        reply = { url: viaToken(r.token, row?.thumbUrl ?? row?.previewUrl ?? row?.url), w: row?.width ?? rep.w, h: row?.height ?? rep.h, name: rep.name };
      }
      return { key: s.key, label: spotLabel(s), dpi: s.dpi, photo: { url: viaToken(r.token, p?.url), w: p?.w, h: p?.h }, reply };
    }),
  );
  const waited = isOpen(r.state) ? Date.now() - r.askedAt.getTime() : 0;
  const ifApproved = deliverByOf({ paidAt: o.paidAt, heldMs: (o.heldMs ?? 0) + waited });
  return {
    orderNumber: o.orderNumber,
    title: o.title,
    firstName: firstNameOf(o.contactName ?? (o.shippingAddress as { fullName?: string } | null)?.fullName),
    state: r.state,
    spots,
    // the updated album, while it waits for approval
    book: r.state === "review" && r.draft ? bookVia(r.token, r.draft as BuilderDocument) : null,
    // which spots changed, for "Your album is updated"
    changes:
      r.state === "review"
        ? (r.spots as PhotoSpot[]).map((s) => ({ label: spotLabel(s), updated: Boolean(replies[s.key] && !isKept(replies[s.key])) }))
        : [],
    deliverBy: ifApproved ? ifApproved.toISOString() : null,
    whatsapp: whatsappLink(`Hi, about my album ${o.orderNumber} and the photos.`),
  };
}

photoRequestsRouter.get(
  "/api/photos/:token",
  writeLimiter,
  step(async (req, res) => {
    const t = await byToken(req, res);
    if (!t) return;
    return view(t.r, t.o);
  }),
);

/** In the local store the "presigned" PUT is our own route; send it to the token's, which needs no sign-in. */
photoRequestsRouter.post(
  "/api/photos/:token/presign",
  uploadLimiter,
  step(async (req, res) => {
    const t = await byToken(req, res);
    if (!t) return;
    if (!isOpen(t.r.state)) throw new PhotoFlowError("This is already done. Thank you!");
    const body = parse(photoPresignSchema, req.body, res);
    if (!body) return;
    const key = buildPhotoKey(t.o.projectId, body.filename);
    const signed = await mediaStore.presignUpload(key, body.contentType);
    return mediaStore.kind === "local" ? { ...signed, uploadUrl: `/api/photos/${t.r.token}/bytes/${key}` } : signed;
  }),
);

const keyOk = (o: Order, key: string) => isSafeKey(key) && key.startsWith(`projects/${o.projectId}/`);

if (mediaStore.kind === "local") {
  const local = mediaStore as LocalDiskMediaStore;
  photoRequestsRouter.put(
    "/api/photos/:token/bytes/*",
    uploadLimiter,
    express.raw({ type: () => true, limit: 50 * 1024 * 1024 }),
    step(async (req, res) => {
      const t = await byToken(req, res);
      if (!t) return;
      const key = (req.params as Record<string, string>)[0] ?? "";
      if (!keyOk(t.o, key) || !isOpen(t.r.state)) return res.status(400).json({ error: "Invalid media key" });
      await local.put(key, req.body as Buffer, req.headers["content-type"] || "application/octet-stream");
      return { key };
    }),
  );
}

photoRequestsRouter.post(
  "/api/photos/:token/spots/:spot",
  uploadLimiter,
  step(async (req, res) => {
    const t = await byToken(req, res);
    if (!t) return;
    const body = parse(photoReplySchema, req.body, res);
    if (!body) return;
    if (!keyOk(t.o, body.key)) return res.status(400).json({ error: "That upload doesn't belong to this album" });
    const size = await mediaStore.sizeOf(body.key);
    if (!size) return res.status(409).json({ error: "The photo hasn't arrived yet. Try again" });
    const row = await storage.createUploadedPhoto({
      userId: t.o.userId,
      projectId: t.o.projectId,
      url: mediaUrl(body.key),
      originalFilename: body.filename,
      storageKey: body.key,
      sizeBytes: size,
      width: body.width ?? null,
      height: body.height ?? null,
      originalUploadedAt: new Date(),
    });
    // the display copies and the server's own measurement of the photo
    enqueue("media.derivatives", { photoId: row.id, storageKey: body.key });
    const r = await replyToSpot(t.r, req.params.spot, { photoId: row.id, w: body.width, h: body.height, name: body.filename });
    return view(r, t.o);
  }),
);

photoRequestsRouter.post(
  "/api/photos/:token/spots/:spot/keep",
  writeLimiter,
  step(async (req, res) => {
    const t = await byToken(req, res);
    if (!t) return;
    const body = parse(z.object({ keep: z.boolean() }), req.body, res);
    if (!body) return;
    return view(await keepSpot(t.r, req.params.spot, body.keep), t.o);
  }),
);

for (const [path, fn] of [
  ["send", sendReplies],
  ["keep-all", keepAll],
  ["approve", approve],
] as const) {
  photoRequestsRouter.post(
    `/api/photos/:token/${path}`,
    writeLimiter,
    step(async (req, res) => {
      const t = await byToken(req, res);
      if (!t) return;
      const r = await fn(t.r);
      const o = (await storage.getOrder(t.o.id)) ?? t.o;
      return view(r, o);
    }),
  );
}

/** The album's photos for this page: only keys inside the order's own project. */
photoRequestsRouter.get(
  "/api/photos/:token/media/*",
  asyncHandler(async (req, res) => {
    const r = await requestByToken(req.params.token);
    const o = r ? await storage.getOrder(r.orderId) : undefined;
    const key = (req.params as Record<string, string>)[0] ?? "";
    if (!r || !o || !keyOk(o, key) || (r.resolvedAt && Date.now() - r.resolvedAt.getTime() > READABLE_FOR_MS)) return res.status(404).end();
    if (mediaStore.kind === "local") {
      res.setHeader("Cache-Control", "private, max-age=3600");
      return res.sendFile((mediaStore as LocalDiskMediaStore).absolutePath(key), (err) => {
        if (err && !res.headersSent) res.status(404).end();
      });
    }
    const signed = await mediaStore.signedRead(key);
    res.setHeader("Cache-Control", `private, max-age=${signed.maxAge}`);
    res.redirect(302, signed.url);
  }),
);

/**
 * Public reviews: sending, showing and moderating (docs/adr/031, shared/reviews.ts).
 *
 *   POST   /api/reviews/uploads            anyone: signed upload links for photos/videos
 *   POST   /api/reviews                    anyone: send a review (arrives `pending`)
 *   GET    /api/reviews?home=1             anyone: published reviews (home: only those marked for it)
 *   GET    /api/reviews/:id/media/:n       a file of a published review (staff: any review)
 *                                          ?v=thumb | display (images) for the smaller copies
 *   GET    /api/admin/reviews?status=      staff: every review, newest first
 *   PATCH  /api/admin/reviews/:id          staff: publish / hide / back to waiting, home page on/off
 *   DELETE /api/admin/reviews/:id          staff: delete a review and its files (spam)
 *
 * Approach:
 *  1. Uploads go from the browser straight to private storage, like the
 *     builder's photos: the server hands out signed PUT links for keys it
 *     makes up (`reviews/incoming/<uuid>.<ext>`), checking each file's type
 *     and declared size. A signed PUT can't enforce the size, so step 2
 *     measures every file again and refuses one that is too big.
 *  2. Sending checks the words with the form's own schema, then checks each
 *     file: a key we hand out (the prefix), really uploaded, an accepted
 *     type, within its limit. A filled honeypot gets the normal reply and is
 *     dropped. The review is stored `pending`; nothing shows until the team
 *     publishes it (owner: "approve review for it to be shown on website").
 *  3. Photos get a 1600 px and a 600 px WebP copy in the background (job
 *     `review.media`), so the page never sends a 20 MB original. Videos are
 *     served as sent; they never autoplay.
 *  4. Files are private. The public list carries links to
 *     /api/reviews/:id/media/:n, which answer only for a published review
 *     (or for staff, so Admin › Reviews can see what it is approving), and
 *     redirect to a short-lived signed link.
 *  5. The team is emailed about each new review, best effort.
 *  6. Moderation is audited (review.publish / review.hide / review.home /
 *     review.delete). Only a published review can be on the home page;
 *     hiding one takes it off the home page too.
 */

import { randomUUID } from "crypto";
import express, { Router, type Request, type Response } from "express";
import sharp from "sharp";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import {
  createReviewSchema,
  displayName,
  maxBytesFor,
  mb,
  mediaKindOf,
  REVIEW_MAX_FILES,
  REVIEW_STATUSES,
  REVIEW_VIDEO_MAX_BYTES,
  reviewUploadSchema,
  updateReviewSchema,
  type PublicReview,
  type ReviewMedia,
  type ReviewStatus,
} from "@shared/reviews";
import type { Review } from "@shared/schema";
import { storage } from "../storage";
import { config } from "../config";
import { log } from "../logger";
import { emailProvider } from "../email";
import { reviewReceivedEmail } from "../email/templates";
import { isSafeKey, LocalDiskMediaStore, mediaStore } from "../media";
import { enqueue, register } from "../jobs";
import { optionalUser } from "../middleware/auth";
import { isElevatedStaff, requireStaff } from "../middleware/staff";
import { feedbackLimiter, writeLimiter } from "../middleware/rate-limit";
import { audit } from "../ops/audit";
import { asyncHandler, parse } from "./helpers";

export const reviewsRouter = Router();

const INCOMING = "reviews/incoming/";

const EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
};

/** Upload links: 6 requests (up to 6 files each) per visitor per 10 minutes. */
const reviewUploadLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 6,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  keyGenerator: (req) => `rvup:${ipKeyGenerator(req.ip ?? "unknown")}`,
  message: { error: "Too many uploads. Please wait a few minutes." },
});

/** The public list is cached by the browser for a minute; it changes only when the team moderates. */
const publicLimiter = rateLimit({ windowMs: 60 * 1000, limit: 120, standardHeaders: "draft-7", legacyHeaders: false });

/* ── sending ───────────────────────────────────────────────────── */

reviewsRouter.post(
  "/api/reviews/uploads",
  reviewUploadLimiter,
  asyncHandler(async (req, res) => {
    const body = parse(reviewUploadSchema, req.body, res);
    if (!body) return;
    for (const f of body.files) {
      const kind = mediaKindOf(f.contentType);
      if (!kind) return res.status(415).json({ error: "Please send photos (JPEG, PNG, HEIC) or videos (MP4, MOV)." });
      if (f.bytes > maxBytesFor(kind)) {
        return res.status(413).json({
          error: kind === "video" ? `Videos can be up to ${mb(REVIEW_VIDEO_MAX_BYTES)} here. Send a bigger one on WhatsApp.` : `Photos can be up to ${mb(maxBytesFor(kind))} each.`,
        });
      }
    }
    const uploads = await Promise.all(
      body.files.map(async (f) => {
        const key = `${INCOMING}${randomUUID()}.${EXT[f.contentType]}`;
        const signed = await mediaStore.presignUpload(key, f.contentType);
        // the local dev store's upload route is project-scoped; reviews have their own
        return mediaStore.kind === "local" ? { ...signed, uploadUrl: `/api/review-media/${key}` } : signed;
      }),
    );
    res.json({ uploads });
  }),
);

/** Tell the team. Never throws: the review is saved whatever happens here. */
async function notifyTeam(row: Review): Promise<void> {
  const to = config.auth.adminEmails;
  if (!to.length) return;
  const media = row.media as ReviewMedia[];
  const tpl = reviewReceivedEmail({
    name: displayName(row),
    rating: row.rating,
    body: row.body,
    files: media.length,
    orderNumber: row.orderNumber,
    adminUrl: `${config.appUrl}/admin/reviews`,
  });
  await Promise.all(
    to.map((email) =>
      emailProvider
        .send({ to: email, ...tpl, idempotencyKey: `review-${row.id}-${email}` })
        .catch((err) => log.error({ err, reviewId: row.id }, "[reviews] team email failed")),
    ),
  );
}

reviewsRouter.post(
  "/api/reviews",
  optionalUser,
  feedbackLimiter,
  asyncHandler(async (req, res) => {
    const body = parse(createReviewSchema, req.body, res);
    if (!body) return;
    if (body.website) {
      log.warn({ ip: req.ip }, "[reviews] honeypot filled, dropped");
      return res.status(201).json({ ok: true });
    }

    // every file: one of ours, really there, an accepted type, within its limit
    const media: ReviewMedia[] = [];
    for (const key of Array.from(new Set(body.media)).slice(0, REVIEW_MAX_FILES)) {
      if (!key.startsWith(INCOMING) || !isSafeKey(key)) return res.status(400).json({ error: "That upload isn't one of ours. Please add it again." });
      const ext = key.split(".").pop() ?? "";
      const contentType = Object.keys(EXT).find((t) => EXT[t] === ext);
      const kind = contentType ? mediaKindOf(contentType) : null;
      const bytes = await mediaStore.sizeOf(key);
      if (!contentType || !kind || bytes === null) return res.status(400).json({ error: "One of your files didn't finish uploading. Please add it again." });
      if (bytes > maxBytesFor(kind)) {
        await mediaStore.delete(key).catch(() => undefined);
        return res.status(413).json({ error: `That file is too big (over ${mb(maxBytesFor(kind))}). Send it on WhatsApp instead.` });
      }
      media.push({ key, kind, contentType, bytes });
    }

    const row = await storage.createReview({
      userId: req.user?.id ?? null,
      name: body.anonymous ? null : body.name,
      anonymous: body.anonymous,
      rating: body.rating,
      body: body.body,
      media,
      orderNumber: body.orderNumber,
      fromPath: body.from,
    });
    log.info({ reviewId: row.id, rating: row.rating, files: media.length }, "[reviews] received");
    if (media.some((m) => m.kind === "image")) enqueue("review.media", { reviewId: row.id });
    void notifyTeam(row);
    res.status(201).json({ ok: true });
  }),
);

/* Local dev only: the upload target the dev store's signed links point at. */
if (mediaStore.kind === "local") {
  const local = mediaStore as LocalDiskMediaStore;
  reviewsRouter.put(
    "/api/review-media/*",
    writeLimiter,
    express.raw({ type: () => true, limit: REVIEW_VIDEO_MAX_BYTES }),
    asyncHandler(async (req, res) => {
      const key = (req.params as Record<string, string>)[0] ?? "";
      const type = String(req.headers["content-type"] ?? "");
      if (!key.startsWith(INCOMING) || !isSafeKey(key) || !mediaKindOf(type)) return res.status(400).json({ error: "Invalid upload" });
      await local.put(key, req.body as Buffer, type);
      res.status(200).json({ key });
    }),
  );
}

/* ── photo copies (background) ─────────────────────────────────── */

/**
 * Make each photo's 1600 px and 600 px WebP copies, turned upright and with
 * the EXIF (and any location in it) left behind. A photo sharp can't read
 * (some HEIC files) keeps no copies; the page then uses the original.
 */
register("review.media", async (payload) => {
  const { reviewId } = payload as { reviewId: string };
  const row = await storage.getReview(reviewId);
  if (!row) return;
  const media = (row.media as ReviewMedia[]).map((m) => ({ ...m }));
  let changed = false;
  for (const m of media) {
    if (m.kind !== "image" || m.displayKey) continue;
    try {
      const base = sharp(await mediaStore.get(m.key)).rotate();
      const meta = await base.metadata();
      const [display, thumb] = await Promise.all([
        base.clone().resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true }).webp({ quality: 82 }).toBuffer({ resolveWithObject: true }),
        base.clone().resize({ width: 600, height: 600, fit: "inside", withoutEnlargement: true }).webp({ quality: 78 }).toBuffer(),
      ]);
      const stem = m.key.replace(/\.[a-z0-9]+$/, "");
      await Promise.all([mediaStore.put(`${stem}.display.webp`, display.data, "image/webp"), mediaStore.put(`${stem}.thumb.webp`, thumb, "image/webp")]);
      m.displayKey = `${stem}.display.webp`;
      m.thumbKey = `${stem}.thumb.webp`;
      m.w = display.info.width;
      m.h = display.info.height;
      if (!meta.width) log.warn({ reviewId }, "[reviews] photo without size");
      changed = true;
    } catch (err) {
      log.warn({ err, reviewId, key: m.key }, "[reviews] photo copy failed; the original will be used");
    }
  }
  if (changed) await storage.updateReview(reviewId, { media });
});

/* ── showing ───────────────────────────────────────────────────── */

/** A review as the public page sees it: the shown name, and links instead of keys. */
function toPublic(r: Review): PublicReview {
  const media = r.media as ReviewMedia[];
  return {
    id: r.id,
    name: displayName(r),
    rating: r.rating,
    body: r.body,
    createdAt: r.createdAt.toISOString(),
    onHome: r.onHome,
    media: media.map((m, n) => ({
      kind: m.kind,
      url: `/api/reviews/${r.id}/media/${n}${m.kind === "image" ? "?v=display" : ""}`,
      thumbUrl: `/api/reviews/${r.id}/media/${n}${m.kind === "image" ? "?v=thumb" : ""}`,
      w: m.w,
      h: m.h,
    })),
  };
}

reviewsRouter.get(
  "/api/reviews",
  publicLimiter,
  asyncHandler(async (req, res) => {
    const rows = await storage.listReviews({ status: "published", onHome: req.query.home === "1" ? true : undefined, limit: 200 });
    res.setHeader("Cache-Control", "public, max-age=60");
    res.json(rows.map(toPublic));
  }),
);

reviewsRouter.get(
  "/api/reviews/:id/media/:n",
  publicLimiter,
  asyncHandler(async (req: Request, res: Response) => {
    const row = await storage.getReview(req.params.id);
    const m = row ? (row.media as ReviewMedia[])[Number(req.params.n)] : undefined;
    if (!row || !m) return res.status(404).end();
    const shown = row.status === "published";
    if (!shown && !(await isElevatedStaff(req))) return res.status(404).end();
    const key = req.query.v === "thumb" ? m.thumbKey ?? m.displayKey ?? m.key : req.query.v === "display" ? m.displayKey ?? m.key : m.key;
    // a published file may sit in shared caches briefly; one under review never does
    const cache = shown ? "public, max-age=300" : "private, no-store";
    if (mediaStore.kind === "local") {
      res.setHeader("Cache-Control", cache);
      res.type(key.endsWith(".webp") ? "image/webp" : m.contentType);
      return res.sendFile((mediaStore as LocalDiskMediaStore).absolutePath(key), (err) => {
        if (err && !res.headersSent) res.status(404).end();
      });
    }
    const signed = await mediaStore.signedRead(key);
    res.setHeader("Cache-Control", cache);
    res.redirect(302, signed.url);
  }),
);

/* ── moderating ────────────────────────────────────────────────── */

/** The admin's view: everything, plus links that work while a review waits. */
function toAdmin(r: Review) {
  return {
    ...toPublic(r),
    givenName: r.name,
    anonymous: r.anonymous,
    status: r.status as ReviewStatus,
    orderNumber: r.orderNumber,
    fromPath: r.fromPath,
    reviewedBy: r.reviewedBy,
    publishedAt: r.publishedAt?.toISOString() ?? null,
    files: (r.media as ReviewMedia[]).map((m) => ({ kind: m.kind, bytes: m.bytes, contentType: m.contentType })),
  };
}

reviewsRouter.get(
  "/api/admin/reviews",
  requireStaff(),
  asyncHandler(async (req, res) => {
    const status = REVIEW_STATUSES.includes(req.query.status as ReviewStatus) ? (req.query.status as ReviewStatus) : undefined;
    const rows = await storage.listReviews({ status, limit: 500 });
    res.setHeader("Cache-Control", "no-store");
    res.json(rows.map(toAdmin));
  }),
);

reviewsRouter.patch(
  "/api/admin/reviews/:id",
  requireStaff(),
  writeLimiter,
  asyncHandler(async (req, res) => {
    const body = parse(updateReviewSchema, req.body, res);
    if (!body) return;
    const row = await storage.getReview(req.params.id);
    if (!row) return res.status(404).json({ error: "Review not found" });
    const status = body.status ?? (row.status as ReviewStatus);
    if (body.onHome && status !== "published") return res.status(409).json({ error: "Publish the review first, then put it on the home page." });
    const who = req.staff?.email ?? null;
    const next = await storage.updateReview(row.id, {
      status,
      // only a published review can be on the home page
      onHome: status === "published" ? (body.onHome ?? row.onHome) : false,
      ...(body.status && body.status !== row.status ? { reviewedBy: who } : {}),
      ...(status === "published" && !row.publishedAt ? { publishedAt: new Date() } : {}),
    });
    if (body.status && body.status !== row.status) await audit(req, body.status === "published" ? "review.publish" : body.status === "hidden" ? "review.hide" : "review.unpublish", { type: "review", id: row.id });
    if (body.onHome !== undefined && body.onHome !== row.onHome) await audit(req, "review.home", { type: "review", id: row.id }, { onHome: body.onHome });
    res.json(toAdmin(next!));
  }),
);

reviewsRouter.delete(
  "/api/admin/reviews/:id",
  requireStaff(),
  writeLimiter,
  asyncHandler(async (req, res) => {
    const row = await storage.getReview(req.params.id);
    if (!row) return res.status(404).json({ error: "Review not found" });
    for (const m of row.media as ReviewMedia[]) {
      for (const k of [m.key, m.displayKey, m.thumbKey]) if (k) await mediaStore.delete(k).catch(() => undefined);
    }
    await storage.deleteReview(row.id);
    await audit(req, "review.delete", { type: "review", id: row.id }, { rating: row.rating, files: (row.media as ReviewMedia[]).length });
    res.status(204).end();
  }),
);

/**
 * Public reviews (owner, 2026-11-30; design "Truekeeps-Review-Page", ADR 031).
 *
 * What: what a customer may send from /review (name or "Anonymous", 1 to 5
 * stars, their words, photos or a video), and how the team moderates it.
 * Shared so the form offers exactly what the server checks, with the same
 * limits and words.
 *
 * Moderation (owner: "we need to approve review for it to be shown on website
 * or not"): every review arrives `pending` and is shown nowhere until someone
 * on the team publishes it in Admin › Reviews (dev notes: "no auto-publish").
 * `hidden` takes it down again. `onHome` marks a published review for the
 * home page (owner: "maybe we wanna show later on same reviews on front
 * page, so add a check for that"); only published reviews can carry it.
 *
 * Never fabricate proof (PRODUCT.md): the page shows only these rows, never
 * sample reviews, and hides a section that has nothing in it.
 *
 * Uploads: straight from the browser to private storage with signed links,
 * like the builder's photos. Limits are a first guess until Aamir decides
 * (dev notes: "Upload size limit: to be decided with Aamir"): bigger videos
 * go on WhatsApp.
 */

import { z } from "zod";

export const REVIEW_STATUSES = ["pending", "published", "hidden"] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

/** The words the team sees for each state (Admin › Reviews). */
export const REVIEW_STATUS_LABEL: Record<ReviewStatus, string> = {
  pending: "Waiting",
  published: "Published",
  hidden: "Hidden",
};

export const REVIEW_NAME_MAX = 60;
export const REVIEW_BODY_MIN = 5;
export const REVIEW_BODY_MAX = 1500;

/** Files on one review: photos and videos together. */
export const REVIEW_MAX_FILES = 6;
export const REVIEW_IMAGE_MAX_BYTES = 20 * 1024 * 1024;
export const REVIEW_VIDEO_MAX_BYTES = 100 * 1024 * 1024;

export const REVIEW_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"] as const;
export const REVIEW_VIDEO_TYPES = ["video/mp4", "video/quicktime", "video/webm"] as const;

export type ReviewMediaKind = "image" | "video";

/** "image" | "video" for an accepted type, else null. */
export function mediaKindOf(contentType: string): ReviewMediaKind | null {
  if ((REVIEW_IMAGE_TYPES as readonly string[]).includes(contentType)) return "image";
  if ((REVIEW_VIDEO_TYPES as readonly string[]).includes(contentType)) return "video";
  return null;
}

/** The size limit for a file of this kind. */
export const maxBytesFor = (kind: ReviewMediaKind) => (kind === "video" ? REVIEW_VIDEO_MAX_BYTES : REVIEW_IMAGE_MAX_BYTES);

/** "20 MB" */
export const mb = (bytes: number) => `${Math.round(bytes / (1024 * 1024))} MB`;

/** One stored file of a review (the `media` column). */
export interface ReviewMedia {
  /** the file as sent, in private storage */
  key: string;
  kind: ReviewMediaKind;
  contentType: string;
  bytes: number;
  /** images: a 1600 px WebP copy for the page, made after sending (server/routes/reviews.ts) */
  displayKey?: string;
  /** images: a 600 px WebP copy for cards and the admin list */
  thumbKey?: string;
  w?: number;
  h?: number;
}

/** POST /api/reviews/uploads: signed upload links for the files about to be sent. */
export const reviewUploadSchema = z.object({
  files: z
    .array(z.object({ contentType: z.string().max(80), bytes: z.number().int().positive() }))
    .min(1)
    .max(REVIEW_MAX_FILES),
});

/** POST /api/reviews body. */
export const createReviewSchema = z
  .object({
    name: z
      .string()
      .trim()
      .max(REVIEW_NAME_MAX)
      .optional()
      .transform((v) => (v ? v : null)),
    anonymous: z.boolean().default(false),
    rating: z.number({ invalid_type_error: "Tap a star" }).int().min(1, "Tap a star").max(5),
    body: z
      .string()
      .trim()
      .min(REVIEW_BODY_MIN, "Write a few words about your album")
      .max(REVIEW_BODY_MAX, `Please keep it under ${REVIEW_BODY_MAX} characters`),
    /** keys handed out by /api/reviews/uploads and uploaded to */
    media: z.array(z.string().max(200)).max(REVIEW_MAX_FILES).default([]),
    orderNumber: z
      .string()
      .trim()
      .max(32)
      .optional()
      .transform((v) => (v ? v : null)),
    from: z
      .string()
      .trim()
      .max(200)
      .optional()
      .transform((v) => (v ? v : null)),
    /** honeypot: must stay empty */
    website: z.string().max(200).optional(),
  })
  .refine((b) => b.anonymous || Boolean(b.name), { message: "Add your name, or tick Stay anonymous", path: ["name"] });

export type CreateReviewBody = z.input<typeof createReviewSchema>;

/** PATCH /api/admin/reviews/:id body. */
export const updateReviewSchema = z
  .object({ status: z.enum(REVIEW_STATUSES).optional(), onHome: z.boolean().optional() })
  .refine((b) => b.status !== undefined || b.onHome !== undefined, "Nothing to change");

/** A review as the public page gets it: no contact details, no storage keys. */
export interface PublicReview {
  id: string;
  /** the name, or "Anonymous" */
  name: string;
  rating: number;
  body: string;
  createdAt: string;
  onHome: boolean;
  /** `url` serves the file through a short-lived signed link (published reviews only) */
  media: Array<{ kind: ReviewMediaKind; url: string; thumbUrl: string; w?: number; h?: number }>;
}

/** The name a review shows. */
export const displayName = (r: { name: string | null; anonymous: boolean }) => (r.anonymous || !r.name ? "Anonymous" : r.name);

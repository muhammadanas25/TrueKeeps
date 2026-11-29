/**
 * Storage layer — repository interface + implementations + factory.
 *
 * IStorage is the seam between HTTP routes and persistence. Two
 * implementations exist:
 *  - MemStorage (below): in-memory Maps, zero-setup dev default
 *  - DrizzleStorage (storage-pg.ts): Postgres via Drizzle
 * The factory at the bottom picks by DATABASE_URL, so switching
 * backends is configuration, not code (docs/adr/001).
 *
 * getProjectFull() exists on the interface specifically to keep whole-
 * book loading at a fixed query count (no per-page N+1) — clients
 * should prefer GET /api/projects/:id/full over fanning out requests.
 */

import {
  type User,
  type Theme,
  type InsertTheme,
  type Project,
  type NewProject,
  type UpdateProject,
  type ProjectPage,
  type InsertProjectPage,
  type PagePhoto,
  type InsertPagePhoto,
  type UploadedPhoto,
  type InsertUploadedPhoto,
  type Order,
  type NewOrder,
  type OrderEvent,
  type NewOrderEvent,
  type Payment,
  type NewPayment,
  type UploadBatch,
  type NewUploadBatch,
  type Feedback,
  type NewFeedback,
  type Review,
  type NewReview,
} from "@shared/schema";
import type { OrderStatus } from "@shared/orders";
import type { BuilderDocument } from "@shared/document";
import type { FeedbackStatus } from "@shared/feedback";
import type { ReviewStatus } from "@shared/reviews";
import { randomUUID } from "crypto";
import { DrizzleStorage } from "./storage-pg";
import { memDb } from "./mem-db";
import { config } from "./config";

/** Result of a versioned document save (see updateProjectDocument). */
export type SaveDocumentResult =
  | { ok: true; project: Project }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "conflict"; project: Project };

/** Lightweight row for the "My books" list — no document payload. */
export interface ProjectSummary {
  id: string;
  name: string;
  status: string;
  occasion: string | null;
  themeKey: string | null;
  /** first photo's thumb/preview URL, if any */
  coverUrl: string | null;
  photoCount: number;
  updatedAt: Date;
  createdAt: Date;
}

/** A whole book in one payload: project + pages + placed photos + library. */
export interface ProjectFull {
  project: Project;
  pages: ProjectPage[];
  pagePhotos: PagePhoto[];
  uploadedPhotos: UploadedPhoto[];
}

/** Starter themes shared by both backends (Mem seeds in-memory, Drizzle seeds an empty table). */
export const SEED_THEMES: InsertTheme[] = [
  { name: "Europe Travel", category: "Travel", imageUrl: "https://images.unsplash.com/photo-1513581166391-887a96ddeafd?w=400&h=500&fit=crop", price: "14.99", pageCount: 20 },
  { name: "Minimalist Adventure", category: "Travel", imageUrl: "https://images.unsplash.com/photo-1506905925346-21bda4d32df4?w=400&h=500&fit=crop", price: "14.99", pageCount: 20 },
  { name: "Beach Getaway", category: "Travel", imageUrl: "https://images.unsplash.com/photo-1507525428034-b723cf961d3e?w=400&h=500&fit=crop", price: "14.99", pageCount: 20 },
  { name: "Simple Moments", category: "Simple", imageUrl: "https://images.unsplash.com/photo-1544716278-ca5e3f4abd8c?w=400&h=500&fit=crop", price: "12.99", pageCount: 20 },
  { name: "Clean Canvas", category: "Simple", imageUrl: "https://images.unsplash.com/photo-1586023492125-27b2c045efd7?w=400&h=500&fit=crop", price: "12.99", pageCount: 20 },
  { name: "Family Album", category: "Family", imageUrl: "https://images.unsplash.com/photo-1511895426328-dc8714191300?w=400&h=500&fit=crop", price: "15.99", pageCount: 24 },
  { name: "Generations", category: "Family", imageUrl: "https://images.unsplash.com/photo-1519998250874-7ad1c9faa92a?w=400&h=500&fit=crop", price: "15.99", pageCount: 24 },
  { name: "Bold Modern Wedding", category: "Wedding", imageUrl: "https://images.unsplash.com/photo-1606800052052-a08af7148866?w=400&h=500&fit=crop", price: "24.99", pageCount: 40 },
  { name: "Timeless Wedding", category: "Wedding", imageUrl: "https://images.unsplash.com/photo-1519741497674-611481863552?w=400&h=500&fit=crop", price: "24.99", pageCount: 40 },
  { name: "Baby's First Year", category: "Baby", imageUrl: "https://images.unsplash.com/photo-1555252333-9f8e92e65df9?w=400&h=500&fit=crop", price: "16.99", pageCount: 30 },
];

export interface IStorage {
  /* users are CREATED by better-auth (server/auth.ts); storage only reads
     and performs the guest → member ownership hand-off */
  getUser(id: string): Promise<User | undefined>;
  getUserByEmail(email: string): Promise<User | undefined>;
  /** Move every project + upload from one user to another; returns rows moved. */
  reassignOwner(fromUserId: string, toUserId: string): Promise<number>;
  updateUser(id: string, patch: Partial<Pick<User, "marketingOptOut" | "phone" | "lastSeenAt" | "name">>): Promise<User | undefined>;
  
  getThemes(): Promise<Theme[]>;
  getThemesByCategory(category: string): Promise<Theme[]>;
  getTheme(id: string): Promise<Theme | undefined>;
  createTheme(theme: InsertTheme): Promise<Theme>;
  
  getProject(id: string): Promise<Project | undefined>;
  /** Non-deleted projects for a user, newest first, without the document blob. */
  listProjectSummaries(userId: string): Promise<ProjectSummary[]>;
  createProject(project: NewProject): Promise<Project>;
  updateProject(id: string, project: UpdateProject): Promise<Project | undefined>;
  /**
   * Optimistic-concurrency document save: applies only when the stored
   * document_version equals `expectedVersion`, bumping it by one.
   * Denormalised columns (occasion/theme/binding…) are refreshed from
   * the document so analytics never has to open the JSON.
   */
  updateProjectDocument(id: string, document: BuilderDocument, expectedVersion: number): Promise<SaveDocumentResult>;
  /** Hand a project to `userId` if the claim token hash matches (and clears it). */
  claimProject(id: string, claimTokenHash: string, userId: string): Promise<Project | undefined>;
  /** Soft delete — row stays for orders/analytics, disappears from lists. */
  deleteProject(id: string): Promise<boolean>;
  /** Whole book in one call — fixed query count, no per-page N+1. */
  getProjectFull(id: string): Promise<ProjectFull | undefined>;
  
  getProjectPages(projectId: string): Promise<ProjectPage[]>;
  getProjectPage(id: string): Promise<ProjectPage | undefined>;
  createProjectPage(page: InsertProjectPage): Promise<ProjectPage>;
  updateProjectPage(id: string, page: Partial<InsertProjectPage>): Promise<ProjectPage | undefined>;
  deleteProjectPage(id: string): Promise<boolean>;
  
  getPagePhotos(pageId: string): Promise<PagePhoto[]>;
  getPagePhoto(id: string): Promise<PagePhoto | undefined>;
  createPagePhoto(photo: InsertPagePhoto): Promise<PagePhoto>;
  updatePagePhoto(id: string, photo: Partial<InsertPagePhoto>): Promise<PagePhoto | undefined>;
  deletePagePhoto(id: string): Promise<boolean>;
  
  getUploadedPhotos(projectId: string): Promise<UploadedPhoto[]>;
  getUploadedPhoto(id: string): Promise<UploadedPhoto | undefined>;
  createUploadedPhoto(photo: InsertUploadedPhoto & { id?: string }): Promise<UploadedPhoto>;
  /** Used by the image pipeline to attach derivative URLs/dimensions after processing. */
  updateUploadedPhoto(id: string, photo: Partial<InsertUploadedPhoto>): Promise<UploadedPhoto | undefined>;
  deleteUploadedPhoto(id: string): Promise<boolean>;

  /* ── upload measurements (docs/adr/014) ── */
  /** Insert, or replace the row with the same id (a closed tab's report, superseded). */
  saveUploadBatch(batch: NewUploadBatch): Promise<void>;
  listUploadBatches(since: Date, limit: number): Promise<UploadBatch[]>;

  /* ── customer feedback (docs/adr/015) ── */
  createFeedback(row: NewFeedback): Promise<Feedback>;
  /** Newest first; `status` narrows to new or read messages. */
  listFeedback(opts: { status?: FeedbackStatus; limit: number }): Promise<Feedback[]>;
  /** Returns the updated row, or undefined when the id doesn't exist. */
  setFeedbackStatus(id: string, status: FeedbackStatus): Promise<Feedback | undefined>;

  /* ── public reviews (docs/adr/031) ── */
  createReview(row: NewReview): Promise<Review>;
  /** Newest first; `status` and `onHome` narrow the list. */
  listReviews(opts: { status?: ReviewStatus; onHome?: boolean; limit: number }): Promise<Review[]>;
  getReview(id: string): Promise<Review | undefined>;
  /** Returns the updated row, or undefined when the id doesn't exist. */
  updateReview(id: string, patch: Partial<Pick<Review, "status" | "onHome" | "media" | "reviewedBy" | "publishedAt">>): Promise<Review | undefined>;
  deleteReview(id: string): Promise<boolean>;

  /* ── owner switches (app_settings), e.g. payment methods ── */
  /** The stored value, or undefined when it was never set. */
  getSetting(key: string): Promise<unknown>;
  setSetting(key: string, value: unknown, updatedBy: string | null): Promise<void>;

  /* ── orders (Phase 2B) ── */
  /**
   * The next order serial for a Pakistan day ("2026-11-30"): `start` for the
   * day's first order, then one more each call. Atomic across concurrent
   * checkouts (shared/order-number.ts).
   */
  nextOrderSerial(day: string, start: number): Promise<number>;
  /** Insert an order and its `created` event together. */
  createOrder(order: NewOrder, event: Omit<NewOrderEvent, "orderId">): Promise<Order>;
  getOrder(id: string): Promise<Order | undefined>;
  getOrderByIdempotencyKey(userId: string, key: string): Promise<Order | undefined>;
  getOrderByProviderRef(ref: string): Promise<Order | undefined>;
  listOrdersForUser(userId: string): Promise<Order[]>;
  listOrdersAdmin(filter: { status?: OrderStatus; limit: number }): Promise<Order[]>;
  /** pending_payment orders with a provider session, created before `before` */
  listPendingOrders(before: Date, limit: number): Promise<Order[]>;
  /** Plain field update (provider ref, courier/tracking) — not for status. */
  updateOrder(id: string, patch: Partial<Pick<Order, "providerRef" | "courier" | "trackingNumber">>): Promise<Order | undefined>;
  /**
   * Compare-and-set status change: applies only if the current status is
   * in `from`, writes the event in the same transaction, and returns the
   * updated order — or undefined if someone else got there first.
   */
  transitionOrder(
    id: string,
    from: OrderStatus[],
    to: OrderStatus,
    event: Omit<NewOrderEvent, "orderId" | "fromStatus" | "toStatus">,
    patch?: Partial<Pick<Order, "paidAt" | "courier" | "trackingNumber">>,
  ): Promise<Order | undefined>;
  addOrderEvent(event: NewOrderEvent): Promise<OrderEvent>;
  listOrderEvents(orderId: string): Promise<OrderEvent[]>;
  /** Returns false when `providerEventId` was already recorded (duplicate webhook). */
  recordPayment(payment: NewPayment): Promise<boolean>;
}

/**
 * Columns mirrored out of the document on every save so SQL can group
 * by occasion/theme/binding without touching JSON (shared by both backends).
 */
export function denormalise(doc: BuilderDocument): Pick<Project, "name" | "occasion" | "vibe" | "themeKey" | "binding" | "coverStyle" | "density"> {
  return {
    name: doc.title.trim() || "Untitled book",
    occasion: doc.occasion,
    vibe: doc.vibe,
    themeKey: doc.themeId,
    binding: doc.binding,
    coverStyle: doc.coverStyle,
    density: doc.density,
  };
}

export class MemStorage implements IStorage {
  private orders = new Map<string, Order>();
  private orderEvents: OrderEvent[] = [];
  private payments: Payment[] = [];
  private themes: Map<string, Theme>;
  private projects: Map<string, Project>;
  private projectPages: Map<string, ProjectPage>;
  private pagePhotos: Map<string, PagePhoto>;
  private uploadedPhotos: Map<string, UploadedPhoto>;
  private uploadBatches = new Map<string, UploadBatch>();
  private feedbackRows = new Map<string, Feedback>();
  private reviewRows = new Map<string, Review>();
  private settings = new Map<string, unknown>();

  constructor() {
    this.themes = new Map();
    this.projects = new Map();
    this.projectPages = new Map();
    this.pagePhotos = new Map();
    this.uploadedPhotos = new Map();
    this.seedThemes();
  }

  private seedThemes() {
    SEED_THEMES.forEach((theme) => {
      const id = randomUUID();
      this.themes.set(id, { 
        ...theme, 
        id, 
        createdAt: new Date(),
        imageUrl: theme.imageUrl || null,
        pageCount: theme.pageCount || 20,
      });
    });
  }

  /* users live in memDb.user (shared with better-auth's memory adapter) */

  async getUser(id: string): Promise<User | undefined> {
    return memDb.user.find((u) => u.id === id) as User | undefined;
  }

  async getUserByEmail(email: string): Promise<User | undefined> {
    const e = email.toLowerCase();
    return memDb.user.find((u) => String(u.email).toLowerCase() === e) as User | undefined;
  }

  async reassignOwner(fromUserId: string, toUserId: string): Promise<number> {
    let moved = 0;
    for (const [id, p] of Array.from(this.projects)) {
      if (p.userId === fromUserId) {
        this.projects.set(id, { ...p, userId: toUserId, claimTokenHash: null, updatedAt: new Date() });
        moved++;
      }
    }
    for (const [id, u] of Array.from(this.uploadedPhotos)) {
      if (u.userId === fromUserId) {
        this.uploadedPhotos.set(id, { ...u, userId: toUserId });
        moved++;
      }
    }
    return moved;
  }

  async updateUser(id: string, patch: Partial<Pick<User, "marketingOptOut" | "phone" | "lastSeenAt" | "name">>): Promise<User | undefined> {
    const u = memDb.user.find((x) => x.id === id);
    if (!u) return undefined;
    Object.assign(u, patch, { updatedAt: new Date() });
    return u as User;
  }

  async getThemes(): Promise<Theme[]> {
    return Array.from(this.themes.values());
  }

  async getThemesByCategory(category: string): Promise<Theme[]> {
    return Array.from(this.themes.values()).filter(
      (theme) => theme.category === category,
    );
  }

  async getTheme(id: string): Promise<Theme | undefined> {
    return this.themes.get(id);
  }

  async createTheme(insertTheme: InsertTheme): Promise<Theme> {
    const id = randomUUID();
    const theme: Theme = { 
      ...insertTheme, 
      id, 
      createdAt: new Date(),
      imageUrl: insertTheme.imageUrl || null,
      pageCount: insertTheme.pageCount || 20,
    };
    this.themes.set(id, theme);
    return theme;
  }

  async getProject(id: string): Promise<Project | undefined> {
    return this.projects.get(id);
  }

  async listProjectSummaries(userId: string): Promise<ProjectSummary[]> {
    const rows = Array.from(this.projects.values())
      .filter((p) => p.userId === userId && !p.deletedAt)
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
    return rows.map((p) => {
      const uploads = Array.from(this.uploadedPhotos.values()).filter((u) => u.projectId === p.id);
      const first = uploads[0];
      return {
        id: p.id,
        name: p.name,
        status: p.status,
        occasion: p.occasion,
        themeKey: p.themeKey,
        coverUrl: first ? first.thumbUrl ?? first.previewUrl ?? first.url : null,
        photoCount: uploads.length,
        updatedAt: p.updatedAt,
        createdAt: p.createdAt,
      };
    });
  }

  async createProject(input: NewProject): Promise<Project> {
    const id = randomUUID();
    const now = new Date();
    const project: Project = {
      id,
      userId: input.userId,
      name: input.name,
      themeId: input.themeId ?? null,
      status: input.status ?? "draft",
      source: input.source ?? "builder",
      occasion: input.occasion ?? null,
      vibe: input.vibe ?? null,
      themeKey: input.themeKey ?? null,
      binding: input.binding ?? null,
      coverStyle: input.coverStyle ?? null,
      density: input.density ?? null,
      document: input.document ?? null,
      documentVersion: 0,
      claimTokenHash: input.claimTokenHash ?? null,
      lastReminderAt: null,
      reminderStage: 0,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.projects.set(id, project);
    return project;
  }

  async updateProject(id: string, update: UpdateProject): Promise<Project | undefined> {
    const project = this.projects.get(id);
    if (!project) return undefined;
    const updated: Project = { ...project, ...(update as Partial<Project>), updatedAt: new Date() };
    this.projects.set(id, updated);
    return updated;
  }

  async updateProjectDocument(id: string, document: BuilderDocument, expectedVersion: number): Promise<SaveDocumentResult> {
    const project = this.projects.get(id);
    if (!project || project.deletedAt) return { ok: false, reason: "not_found" };
    if (project.documentVersion !== expectedVersion) return { ok: false, reason: "conflict", project };
    const updated: Project = {
      ...project,
      ...denormalise(document),
      document,
      documentVersion: project.documentVersion + 1,
      updatedAt: new Date(),
    };
    this.projects.set(id, updated);
    return { ok: true, project: updated };
  }

  async claimProject(id: string, claimTokenHash: string, userId: string): Promise<Project | undefined> {
    const project = this.projects.get(id);
    if (!project || project.deletedAt || !project.claimTokenHash || project.claimTokenHash !== claimTokenHash) return undefined;
    const owner = memDb.user.find((u) => u.id === project.userId);
    if (!owner?.isAnonymous) return undefined; // member-owned books are never claimable
    const from = project.userId;
    const updated: Project = { ...project, userId, claimTokenHash: null, updatedAt: new Date() };
    this.projects.set(id, updated);
    for (const [uid, u] of Array.from(this.uploadedPhotos)) {
      if (u.projectId === id && u.userId === from) this.uploadedPhotos.set(uid, { ...u, userId });
    }
    return updated;
  }

  async deleteProject(id: string): Promise<boolean> {
    const project = this.projects.get(id);
    if (!project || project.deletedAt) return false;
    this.projects.set(id, { ...project, deletedAt: new Date(), updatedAt: new Date() });
    return true;
  }

  async getProjectFull(id: string): Promise<ProjectFull | undefined> {
    const project = this.projects.get(id);
    if (!project) return undefined;
    const pages = await this.getProjectPages(id);
    const pageIds = new Set(pages.map((p) => p.id));
    const photos = Array.from(this.pagePhotos.values())
      .filter((ph) => pageIds.has(ph.pageId))
      .sort((a, b) => a.zIndex - b.zIndex);
    const uploads = await this.getUploadedPhotos(id);
    return { project, pages, pagePhotos: photos, uploadedPhotos: uploads };
  }

  async getProjectPages(projectId: string): Promise<ProjectPage[]> {
    return Array.from(this.projectPages.values())
      .filter((page) => page.projectId === projectId)
      .sort((a, b) => a.pageNumber - b.pageNumber);
  }

  async getProjectPage(id: string): Promise<ProjectPage | undefined> {
    return this.projectPages.get(id);
  }

  async createProjectPage(insertPage: InsertProjectPage): Promise<ProjectPage> {
    const id = randomUUID();
    const page: ProjectPage = { 
      ...insertPage, 
      id, 
      layoutId: insertPage.layoutId || null,
      backgroundUrl: insertPage.backgroundUrl || null,
      createdAt: new Date(),
    };
    this.projectPages.set(id, page);
    return page;
  }

  async updateProjectPage(id: string, update: Partial<InsertProjectPage>): Promise<ProjectPage | undefined> {
    const page = this.projectPages.get(id);
    if (!page) return undefined;
    
    const updated: ProjectPage = { ...page, ...update };
    this.projectPages.set(id, updated);
    return updated;
  }

  async deleteProjectPage(id: string): Promise<boolean> {
    return this.projectPages.delete(id);
  }

  async getPagePhotos(pageId: string): Promise<PagePhoto[]> {
    return Array.from(this.pagePhotos.values())
      .filter((photo) => photo.pageId === pageId)
      .sort((a, b) => a.zIndex - b.zIndex);
  }

  async getPagePhoto(id: string): Promise<PagePhoto | undefined> {
    return this.pagePhotos.get(id);
  }

  async createPagePhoto(insertPhoto: InsertPagePhoto): Promise<PagePhoto> {
    const id = randomUUID();
    const photo: PagePhoto = { 
      ...insertPhoto, 
      id, 
      x: insertPhoto.x ?? 0,
      y: insertPhoto.y ?? 0,
      width: insertPhoto.width ?? 100,
      height: insertPhoto.height ?? 100,
      rotation: insertPhoto.rotation ?? 0,
      zIndex: insertPhoto.zIndex ?? 0,
      createdAt: new Date(),
    };
    this.pagePhotos.set(id, photo);
    return photo;
  }

  async updatePagePhoto(id: string, update: Partial<InsertPagePhoto>): Promise<PagePhoto | undefined> {
    const photo = this.pagePhotos.get(id);
    if (!photo) return undefined;
    
    const updated: PagePhoto = { ...photo, ...update };
    this.pagePhotos.set(id, updated);
    return updated;
  }

  async deletePagePhoto(id: string): Promise<boolean> {
    return this.pagePhotos.delete(id);
  }

  async getUploadedPhotos(projectId: string): Promise<UploadedPhoto[]> {
    return Array.from(this.uploadedPhotos.values()).filter(
      (photo) => photo.projectId === projectId,
    );
  }

  async getUploadedPhoto(id: string): Promise<UploadedPhoto | undefined> {
    return this.uploadedPhotos.get(id);
  }

  async createUploadedPhoto(insertPhoto: InsertUploadedPhoto & { id?: string }): Promise<UploadedPhoto> {
    const id = insertPhoto.id ?? randomUUID();
    const photo: UploadedPhoto = {
      ...insertPhoto,
      id,
      originalUploadedAt: insertPhoto.originalUploadedAt ?? null,
      status: insertPhoto.status ?? "pending",
      storageKey: insertPhoto.storageKey ?? null,
      thumbUrl: insertPhoto.thumbUrl ?? null,
      previewUrl: insertPhoto.previewUrl ?? null,
      width: insertPhoto.width ?? null,
      height: insertPhoto.height ?? null,
      sizeBytes: insertPhoto.sizeBytes ?? null,
      uploadedAt: new Date(),
    };
    this.uploadedPhotos.set(id, photo);
    return photo;
  }

  async updateUploadedPhoto(id: string, update: Partial<InsertUploadedPhoto>): Promise<UploadedPhoto | undefined> {
    const photo = this.uploadedPhotos.get(id);
    if (!photo) return undefined;
    const updated: UploadedPhoto = { ...photo, ...update };
    this.uploadedPhotos.set(id, updated);
    return updated;
  }

  async saveUploadBatch(batch: NewUploadBatch): Promise<void> {
    const now = new Date();
    const prev = this.uploadBatches.get(batch.id);
    this.uploadBatches.set(batch.id, {
      projectId: null,
      kind: "new",
      rejectedCount: 0,
      duplicateCount: 0,
      heicCount: 0,
      sourceBytes: 0,
      originalBytes: 0,
      displayBytes: 0,
      firstInBookMs: null,
      allInBookMs: null,
      allHdMs: null,
      hdMbps: null,
      retries: 0,
      stalls: 0,
      connection: null,
      downlinkMbps: null,
      deviceMemoryGb: null,
      cpuCores: null,
      mobile: null,
      browser: null,
      photos: null,
      ...batch,
      createdAt: prev?.createdAt ?? now,
      updatedAt: now,
    } as UploadBatch);
  }

  async listUploadBatches(since: Date, limit: number): Promise<UploadBatch[]> {
    return Array.from(this.uploadBatches.values())
      .filter((b) => b.createdAt >= since)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, limit);
  }

  async createFeedback(row: NewFeedback): Promise<Feedback> {
    const saved: Feedback = {
      id: row.id ?? randomUUID(),
      userId: row.userId ?? null,
      topic: row.topic,
      rating: row.rating ?? null,
      message: row.message,
      name: row.name ?? null,
      contact: row.contact ?? null,
      orderNumber: row.orderNumber ?? null,
      fromPath: row.fromPath ?? null,
      status: row.status ?? "new",
      createdAt: new Date(),
    };
    this.feedbackRows.set(saved.id, saved);
    return saved;
  }

  async listFeedback(opts: { status?: FeedbackStatus; limit: number }): Promise<Feedback[]> {
    return Array.from(this.feedbackRows.values())
      .filter((f) => !opts.status || f.status === opts.status)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, opts.limit);
  }

  async setFeedbackStatus(id: string, status: FeedbackStatus): Promise<Feedback | undefined> {
    const row = this.feedbackRows.get(id);
    if (!row) return undefined;
    const next = { ...row, status };
    this.feedbackRows.set(id, next);
    return next;
  }

  async createReview(row: NewReview): Promise<Review> {
    const saved: Review = {
      id: row.id ?? randomUUID(),
      userId: row.userId ?? null,
      name: row.name ?? null,
      anonymous: row.anonymous ?? false,
      rating: row.rating,
      body: row.body,
      media: row.media ?? [],
      orderNumber: row.orderNumber ?? null,
      fromPath: row.fromPath ?? null,
      status: row.status ?? "pending",
      onHome: row.onHome ?? false,
      reviewedBy: row.reviewedBy ?? null,
      publishedAt: row.publishedAt ?? null,
      createdAt: new Date(),
    };
    this.reviewRows.set(saved.id, saved);
    return saved;
  }

  async listReviews(opts: { status?: ReviewStatus; onHome?: boolean; limit: number }): Promise<Review[]> {
    return Array.from(this.reviewRows.values())
      .filter((r) => (!opts.status || r.status === opts.status) && (opts.onHome === undefined || r.onHome === opts.onHome))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, opts.limit);
  }

  async getReview(id: string): Promise<Review | undefined> {
    return this.reviewRows.get(id);
  }

  async updateReview(id: string, patch: Partial<Pick<Review, "status" | "onHome" | "media" | "reviewedBy" | "publishedAt">>): Promise<Review | undefined> {
    const row = this.reviewRows.get(id);
    if (!row) return undefined;
    const next = { ...row, ...patch };
    this.reviewRows.set(id, next);
    return next;
  }

  async deleteReview(id: string): Promise<boolean> {
    return this.reviewRows.delete(id);
  }

  async getSetting(key: string): Promise<unknown> {
    return this.settings.get(key);
  }

  async setSetting(key: string, value: unknown): Promise<void> {
    this.settings.set(key, value);
  }

  async deleteUploadedPhoto(id: string): Promise<boolean> {
    return this.uploadedPhotos.delete(id);
  }
  /* ── orders ─────────────────────────────────────────── */

  private orderSerials = new Map<string, number>();
  async nextOrderSerial(day: string, start: number): Promise<number> {
    const next = this.orderSerials.has(day) ? this.orderSerials.get(day)! + 1 : start;
    this.orderSerials.set(day, next);
    return next;
  }

  async createOrder(input: NewOrder, event: Omit<NewOrderEvent, "orderId">): Promise<Order> {
    const now = new Date();
    for (const o of Array.from(this.orders.values())) {
      if (o.orderNumber === input.orderNumber) throw Object.assign(new Error("duplicate order number"), { code: "23505" });
      if (o.userId === input.userId && o.idempotencyKey === input.idempotencyKey)
        throw Object.assign(new Error("duplicate idempotency key"), { code: "23505" });
    }
    const order: Order = {
      id: randomUUID(),
      status: "pending_payment",
      currency: "PKR",
      occasion: null,
      themeKey: null,
      providerRef: null,
      livemode: false,
      courier: null,
      trackingNumber: null,
      tags: [],
      paidAt: null,
      expiresAt: null,
      createdAt: now,
      updatedAt: now,
      ...input,
    } as Order;
    this.orders.set(order.id, order);
    await this.addOrderEvent({ ...event, orderId: order.id });
    return order;
  }

  async getOrder(id: string) {
    return this.orders.get(id);
  }

  async getOrderByIdempotencyKey(userId: string, key: string) {
    return Array.from(this.orders.values()).find((o) => o.userId === userId && o.idempotencyKey === key);
  }

  async getOrderByProviderRef(ref: string) {
    return Array.from(this.orders.values()).find((o) => o.providerRef === ref);
  }

  async listOrdersForUser(userId: string) {
    return Array.from(this.orders.values())
      .filter((o) => o.userId === userId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async listOrdersAdmin({ status, limit }: { status?: OrderStatus; limit: number }) {
    return Array.from(this.orders.values())
      .filter((o) => !status || o.status === status)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, limit);
  }

  async listPendingOrders(before: Date, limit: number) {
    return Array.from(this.orders.values())
      .filter((o) => o.status === "pending_payment" && o.providerRef && o.createdAt < before)
      .slice(0, limit);
  }

  async updateOrder(id: string, patch: Partial<Pick<Order, "providerRef" | "courier" | "trackingNumber">>) {
    const o = this.orders.get(id);
    if (!o) return undefined;
    const next = { ...o, ...patch, updatedAt: new Date() };
    this.orders.set(id, next);
    return next;
  }

  async transitionOrder(
    id: string,
    from: OrderStatus[],
    to: OrderStatus,
    event: Omit<NewOrderEvent, "orderId" | "fromStatus" | "toStatus">,
    patch: Partial<Pick<Order, "paidAt" | "courier" | "trackingNumber">> = {},
  ) {
    const o = this.orders.get(id);
    if (!o || !from.includes(o.status as OrderStatus)) return undefined;
    const next = { ...o, ...patch, status: to, updatedAt: new Date() };
    this.orders.set(id, next);
    await this.addOrderEvent({ ...event, orderId: id, fromStatus: o.status, toStatus: to });
    return next;
  }

  async addOrderEvent(event: NewOrderEvent): Promise<OrderEvent> {
    const row: OrderEvent = {
      id: randomUUID(),
      toStatus: null,
      fromStatus: null,
      note: null,
      createdAt: new Date(),
      ...event,
    } as OrderEvent;
    this.orderEvents.push(row);
    return row;
  }

  async listOrderEvents(orderId: string) {
    return this.orderEvents.filter((e) => e.orderId === orderId);
  }

  async recordPayment(payment: NewPayment): Promise<boolean> {
    if (payment.providerEventId && this.payments.some((p) => p.providerEventId === payment.providerEventId)) return false;
    this.payments.push({ id: randomUUID(), providerEventId: null, raw: null, createdAt: new Date(), ...payment } as Payment);
    return true;
  }
}

/* ── Factory ─────────────────────────────────────────────────────────
   DATABASE_URL set  → Postgres (DrizzleStorage; run `npm run db:migrate`
                       to create/upgrade tables, theme seeding is automatic)
   DATABASE_URL unset → in-memory (zero-setup dev; data dies with the
                       process — fine for UI work, not for real drafts) */

function createStorage(): IStorage {
  if (config.databaseUrl) {
    const pg = new DrizzleStorage();
    // fire-and-forget: seeds starter themes into an empty database
    pg.seedIfEmpty().catch((err) => console.error("[storage] theme seeding failed:", err));
    console.log("[storage] using Postgres (DATABASE_URL set)");
    return pg;
  }
  console.log("[storage] using in-memory storage (set DATABASE_URL for persistence)");
  return new MemStorage();
}

export const storage = createStorage();

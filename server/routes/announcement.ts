/**
 * The announcement bar's API (shared/announcement.ts, docs/adr/035).
 *
 *   GET /api/announcement          anyone: the messages to show now (none when off)
 *   GET /api/admin/announcement    staff: the whole stored value, for the form
 *   PUT /api/admin/announcement    staff (owner and Ops, as the owner asked): save it
 *
 * Approach: one app_settings row ("announcement"), so no migration. The
 * public answer is cached for a minute by browsers and the CDN, so a saved
 * change shows on the site within a minute and a busy page never queries the
 * database on every view. Saving is audited with the messages' words, so the
 * log says what the bar said and when.
 */

import { Router } from "express";
import { ANNOUNCEMENT_KEY, announcementSchema, EMPTY_ANNOUNCEMENT, publicAnnouncement } from "@shared/announcement";
import { storage } from "../storage";
import { requireStaff } from "../middleware/staff";
import { writeLimiter } from "../middleware/rate-limit";
import { audit } from "../ops/audit";
import { asyncHandler, parse } from "./helpers";

export const announcementRouter = Router();

announcementRouter.get(
  "/api/announcement",
  asyncHandler(async (_req, res) => {
    res.setHeader("Cache-Control", "public, max-age=60");
    res.json(publicAnnouncement(await storage.getSetting(ANNOUNCEMENT_KEY)));
  }),
);

announcementRouter.get(
  "/api/admin/announcement",
  requireStaff(),
  asyncHandler(async (_req, res) => {
    const parsed = announcementSchema.safeParse(await storage.getSetting(ANNOUNCEMENT_KEY));
    res.setHeader("Cache-Control", "no-store");
    res.json(parsed.success ? parsed.data : EMPTY_ANNOUNCEMENT);
  }),
);

announcementRouter.put(
  "/api/admin/announcement",
  requireStaff(),
  writeLimiter,
  asyncHandler(async (req, res) => {
    const body = parse(announcementSchema, req.body, res);
    if (!body) return;
    await storage.setSetting(ANNOUNCEMENT_KEY, body, req.staff?.userId ?? null);
    void audit(req, "announcement.update", { type: "setting", id: ANNOUNCEMENT_KEY }, {
      enabled: body.enabled,
      seconds: body.seconds,
      showing: body.messages.filter((m) => m.on).map((m) => m.text),
    });
    res.json(body);
  }),
);

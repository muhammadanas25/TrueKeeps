/**
 * The customer's own copy of an ordered book, for staff (ADR 042).
 *
 *   GET  /api/admin/ops/orders/:id/customer-copy        both books, for the side-by-side view
 *   POST /api/admin/ops/orders/:id/customer-copy/use    "Use their version": it becomes the order's book
 *   POST /api/admin/ops/orders/:id/customer-copy/keep   "Keep as ordered": hide the notice until the customer changes it again
 *
 * The notice itself (what changed, what the customer was told) comes with the order,
 * GET /api/admin/ops/orders/:id → customerCopy (server/orders/book-update.ts).
 * Every /api/admin route is already behind the staff gate (server/routes.ts).
 */
import { Router, type Request, type Response } from "express";
import type { Order } from "@shared/schema";
import { storage } from "../storage";
import { audit } from "../ops/audit";
import { writeLimiter } from "../middleware/rate-limit";
import { asyncHandler } from "./helpers";
import { CustomerCopyError, customerCopyBooks, keepAsOrdered, useCustomerCopy } from "../orders/book-update";

export const customerCopyRouter = Router();

async function orderOr404(req: Request, res: Response): Promise<Order | null> {
  const o = await storage.getOrder(req.params.id);
  if (!o) res.status(404).json({ error: "Order not found" });
  return o ?? null;
}

customerCopyRouter.get(
  "/api/admin/ops/orders/:id/customer-copy",
  asyncHandler(async (req, res) => {
    const o = await orderOr404(req, res);
    if (!o) return;
    const books = await customerCopyBooks(o);
    if (!books) return res.status(404).json({ error: "The customer's book isn't there any more" });
    res.json({ ...books, orderNumber: o.orderNumber });
  }),
);

customerCopyRouter.post(
  "/api/admin/ops/orders/:id/customer-copy/use",
  writeLimiter,
  asyncHandler(async (req, res) => {
    const o = await orderOr404(req, res);
    if (!o) return;
    try {
      await useCustomerCopy(o, req.staff?.name || req.staff?.email || "staff");
    } catch (err) {
      if (err instanceof CustomerCopyError) return res.status(err.status).json({ error: err.message });
      throw err;
    }
    void audit(req, "order.customer_copy.use", { type: "order", id: o.id });
    res.json({ ok: true });
  }),
);

customerCopyRouter.post(
  "/api/admin/ops/orders/:id/customer-copy/keep",
  writeLimiter,
  asyncHandler(async (req, res) => {
    const o = await orderOr404(req, res);
    if (!o) return;
    await keepAsOrdered(o, req.staff?.userId ?? null);
    void audit(req, "order.customer_copy.keep", { type: "order", id: o.id });
    res.json({ ok: true });
  }),
);

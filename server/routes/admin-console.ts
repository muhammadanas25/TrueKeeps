/**
 * The admin console's API (docs/adr/018). Everything here sits under
 * /api/admin, so the staff gate (server/routes.ts → requireStaff) has already
 * checked: signed in, staff role fresh from the database, IP allow-list,
 * second sign-in step passed. Owner-only parts add requireStaff(["admin"]).
 *
 *   GET  /api/admin/ops/overview                 needs action, KPIs*, revenue*, funnel*, print pipeline
 *   GET  /api/admin/ops/orders                   list: view tabs, search, pages of 25
 *   GET  /api/admin/ops/orders/:id               full detail: contact, print jobs, messages, payments
 *   GET  /api/admin/ops/orders/:id/print/:v/:kind  15-minute download link (audited)
 *   GET  /api/admin/ops/print                    print queue board
 *   GET  /api/admin/ops/analytics/:report*       sales | funnel | audience | network | speed | experience
 *   GET  /api/admin/ops/notifications            message log
 *   POST /api/admin/ops/notifications/:id/resend
 *   GET  /api/admin/ops/notify-rules*, PUT /api/admin/ops/notify-rules/:event*, POST …/:event/test*
 *   GET  /api/admin/ops/team*, POST /api/admin/ops/team/invite*, PATCH /api/admin/ops/team/:userId*,
 *   POST /api/admin/ops/team/:userId/reset-2fa*
 *   GET  /api/admin/ops/audit*
 *   GET  /api/admin/ops/export/orders.csv*       (audited; ?from=&to= Pakistan days, or ?period=)
 *   GET  /api/admin/ops/messages/to-send         customer messages due and not sent (docs/adr/025)
 *   POST|DELETE /api/admin/ops/orders/:id/messages/:key   mark sent / undo (audited)
 *   GET|PUT /api/admin/ops/messages/templates*   the owner's words for the customer messages
 *   GET|PUT /api/admin/ops/print-settings*       sheet JPEG resolution (300/640 dpi), covers on one sheet (docs/adr/026)
 *                                                * Owner only
 *
 * Money (revenue, totals in summaries) is Owner-only; Ops sees orders,
 * customers' contact details and print status, which is what they work with.
 * Test (sandbox) orders are left out of every figure unless `test=1`.
 */

import path from "path";
import { Router, type Request } from "express";
import { customerCopyOf } from "../orders/book-update";
import { z } from "zod";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import {
  affiliateCommissions,
  auditLog,
  notifications,
  orderEvents,
  orderMessages,
  orders,
  payments,
  printJobs,
  promoCodes,
  staffElevations,
  staffFactors,
  staffInvites,
  users,
  type Order,
  type PrintJob,
} from "@shared/schema";
import { DELIVERY_PROMISE_DAYS, FUNNEL_STEPS, NOTIFY_EVENTS, NOTIFY_EVENT_INFO, notifyRuleSchema, STAFF_ROLES, type NotifyEvent } from "@shared/ops";
import { formatPKR } from "@shared/pricing";
import { promoInputSchema } from "@shared/promo";
import { LIVE_ORDER_STATUSES } from "@shared/orders";
import { printFileName } from "@shared/order-number";
import { applyTagChange, bulkTagsSchema, cleanTags, setTagsSchema } from "@shared/order-tags";
import { requireStaff, isOwner } from "../middleware/staff";
import { requireOpsDb, type OpsDb } from "../ops/db";
import { audit } from "../ops/audit";
import { setRole } from "../ops/roles";
import { contentDisposition, mediaStore } from "../media";
import { listRules, saveRule } from "../notify/rules";
import { notifyEvent, resendNotification } from "../notify/outbox";
import { percentile, BUCKET_BOUNDS } from "../analytics/latency";
import { register, schedule } from "../jobs";
import { log } from "../logger";
import { asyncHandler, parse } from "./helpers";
import { orderAffiliateInfo } from "./affiliates";
import { DEFAULT_MESSAGES, MESSAGE_KEYS, MESSAGE_LABEL, markMessageSchema, messageTemplatesSchema, type MessageKey } from "@shared/messages";
import { getTemplates, messagesForOrder, messagesToSend, TEMPLATES_SETTING } from "../notify/manual";
import { exportRange } from "@shared/export-range";
import { DEFAULT_PRINTER_TEMPLATE, PRINTER_TEMPLATE_SETTING, printerTemplateFrom, printerTemplateSchema } from "@shared/printer-message";
import { storage } from "../storage";
import { getPrintSettings, printSettingsSchema, PRINT_SETTINGS_KEY } from "../print/settings";
import { printCheck, type PrintCheck } from "../print/check";
import { adminPhotoView } from "../photo-requests";
import type { BuilderDocument } from "@shared/document";

/** The order's print check, or null for a book this code can't read (an old or damaged snapshot). */
function safePrintCheck(doc: unknown): PrintCheck | null {
  try {
    return printCheck(doc as BuilderDocument);
  } catch {
    return null;
  }
}

export const adminConsoleRouter = Router();
const owner = requireStaff(["admin"]);

/* ── shared helpers ─────────────────────────────────────────────── */

const PKT_OFFSET_MS = 5 * 3600_000;
const DAY = 86400_000;
/** Midnight in Pakistan, as a UTC instant. */
const pktMidnight = (t: number) => Math.floor((t + PKT_OFFSET_MS) / DAY) * DAY - PKT_OFFSET_MS;

export function periodRange(period: unknown) {
  const now = Date.now();
  const days = period === "today" ? 1 : period === "30d" ? 30 : period === "90d" ? 90 : 7;
  const from = period === "today" ? pktMidnight(now) : pktMidnight(now) - (days - 1) * DAY;
  const span = now - from;
  return { from: new Date(from), to: new Date(now), prevFrom: new Date(from - span), prevTo: new Date(from), days };
}

const PAID = ["paid", "in_production", "shipped", "delivered"];
/** Leave test (sandbox) orders out unless `test=1`. `alias` is the orders table's alias in raw SQL. */
const liveOnly = (req: Request, alias?: string) => (req.query.test === "1" ? sql`true` : sql.raw(`${alias ? alias + "." : ""}livemode = true`));

type Row = Record<string, unknown>;
async function rows<T = Row>(db: OpsDb, q: ReturnType<typeof sql>): Promise<T[]> {
  return (await db.execute(q)).rows as T[];
}

const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));

/** The latest print job per order, for a set of orders. */
async function latestJobs(db: OpsDb, orderIds: string[]): Promise<Map<string, PrintJob>> {
  if (!orderIds.length) return new Map();
  const list = await db.select().from(printJobs).where(inArray(printJobs.orderId, orderIds)).orderBy(desc(printJobs.version));
  const out = new Map<string, PrintJob>();
  for (const j of list) if (!out.has(j.orderId)) out.set(j.orderId, j);
  return out;
}

/** The delivery promise, moved by any time the order waited for photos (ADR 038). */
const deliverBy = (o: Pick<Order, "paidAt" | "heldMs">) => (o.paidAt ? new Date(o.paidAt.getTime() + DELIVERY_PROMISE_DAYS * DAY + (o.heldMs ?? 0)) : null);

/* ── needs action ───────────────────────────────────────────────── */

export interface ActionItem {
  orderId: string;
  orderNumber: string;
  kind: "print" | "late" | "printer" | "delivery" | "transfer" | "payment";
  text: string;
  since: string;
}

/** Everything that is waiting on a person, oldest first. */
export async function needsAction(db: OpsDb): Promise<ActionItem[]> {
  const out: ActionItem[] = [];
  const failed = await rows<{ order_id: string; order_number: string; last_error: string | null; state_changed_at: Date; problems: unknown }>(
    db,
    sql`SELECT DISTINCT ON (j.order_id) j.order_id, o.order_number, j.last_error, j.state, j.state_changed_at, j.problems
        FROM print_jobs j JOIN orders o ON o.id = j.order_id
        WHERE o.status IN ('paid','in_production')
        ORDER BY j.order_id, j.version DESC`,
  );
  for (const f of failed as Array<Row>) {
    const problems = (f.problems as unknown[] | null)?.length ?? 0;
    if (f.state === "failed") out.push({ orderId: String(f.order_id), orderNumber: String(f.order_number), kind: "print", text: `Print file failed: ${String(f.last_error ?? "unknown error").slice(0, 120)}`, since: new Date(f.state_changed_at as Date).toISOString() });
    else if (f.state === "checked" && problems) out.push({ orderId: String(f.order_id), orderNumber: String(f.order_number), kind: "print", text: `Print file built with ${problems} problem(s). Check before printing.`, since: new Date(f.state_changed_at as Date).toISOString() });
  }
  const now = Date.now();
  const list = await db
    .select()
    .from(orders)
    .where(sql`${orders.status} IN ('paid','in_production','shipped') OR (${orders.status} = 'pending_payment' AND ${orders.paymentProvider} = 'bank_transfer')`)
    .limit(500);
  for (const o of list) {
    const due = deliverBy(o);
    const changed = o.updatedAt.getTime();
    if (o.status === "pending_payment") out.push({ orderId: o.id, orderNumber: o.orderNumber, kind: "transfer", text: `Waiting for a bank transfer of ${formatPKR(o.totalMinor)}. Check the account, then mark paid.`, since: o.createdAt.toISOString() });
    else if (o.status === "paid" && o.paidAt && now - o.paidAt.getTime() > DAY) out.push({ orderId: o.id, orderNumber: o.orderNumber, kind: "late", text: `Paid ${Math.round((now - o.paidAt.getTime()) / 3600_000)} h ago and not sent to the printer yet.`, since: o.paidAt.toISOString() });
    else if (o.status === "in_production" && now - changed > 5 * DAY) out.push({ orderId: o.id, orderNumber: o.orderNumber, kind: "printer", text: "At the printer for more than 5 days.", since: o.updatedAt.toISOString() });
    else if (o.status === "shipped" && now - changed > 7 * DAY) out.push({ orderId: o.id, orderNumber: o.orderNumber, kind: "delivery", text: "Shipped over 7 days ago and not marked delivered.", since: o.updatedAt.toISOString() });
    if (due && due.getTime() < now && (o.status === "paid" || o.status === "in_production")) {
      out.push({ orderId: o.id, orderNumber: o.orderNumber, kind: "late", text: `Past its promised delivery date (${due.toLocaleDateString("en-PK", { day: "numeric", month: "short" })}) and not shipped.`, since: due.toISOString() });
    }
  }
  const mismatches = await rows<{ order_id: string; order_number: string; created_at: Date }>(
    db,
    sql`SELECT e.order_id, o.order_number, max(e.created_at) AS created_at FROM order_events e JOIN orders o ON o.id = e.order_id
        WHERE e.kind = 'amount_mismatch' AND e.created_at > now() - interval '7 days' AND o.status IN ('pending_payment','expired')
        GROUP BY e.order_id, o.order_number`,
  );
  for (const m of mismatches) out.push({ orderId: m.order_id, orderNumber: m.order_number, kind: "payment", text: "Safepay reported a different amount. Not marked paid; check Safepay.", since: new Date(m.created_at).toISOString() });
  return out.sort((a, b) => a.since.localeCompare(b.since));
}

/* ── overview ───────────────────────────────────────────────────── */

async function salesBetween(db: OpsDb, req: Request, from: Date, to: Date) {
  const [r] = await rows(
    db,
    sql`SELECT count(*)::int AS orders, coalesce(sum(total_minor),0)::bigint AS revenue FROM orders
        WHERE status IN ('paid','in_production','shipped','delivered') AND paid_at >= ${from} AND paid_at < ${to} AND ${liveOnly(req)}`,
  );
  return { orders: num(r.orders), revenueMinor: num(r.revenue) };
}

async function dailyRevenue(db: OpsDb, req: Request, from: Date, days: number) {
  const r = await rows<{ day: number; revenue: string }>(
    db,
    sql`SELECT floor(extract(epoch FROM (paid_at - ${from}::timestamptz)) / 86400)::int AS day, sum(total_minor) AS revenue FROM orders
        WHERE status IN ('paid','in_production','shipped','delivered') AND paid_at >= ${from} AND paid_at < ${new Date(from.getTime() + days * DAY)} AND ${liveOnly(req)}
        GROUP BY 1`,
  );
  const out = new Array(days).fill(0);
  for (const x of r) if (x.day >= 0 && x.day < days) out[x.day] = num(x.revenue);
  return out;
}

/** Books → paid, counted in books (projects) started in the window. */
async function bookFunnel(db: OpsDb, req: Request, from: Date, to: Date) {
  const [r] = await rows(
    db,
    sql`WITH p AS (SELECT id, document FROM projects WHERE created_at >= ${from} AND created_at < ${to} AND source = 'builder')
        SELECT
          (SELECT count(*) FROM p)::int AS started,
          (SELECT count(*) FROM p WHERE (SELECT count(*) FROM uploaded_photos u WHERE u.project_id = p.id) >= 10)::int AS photos,
          (SELECT count(*) FROM p WHERE jsonb_array_length(coalesce(p.document->'pages','[]'::jsonb)) >= 2)::int AS made,
          (SELECT count(DISTINCT o.project_id) FROM orders o JOIN p ON p.id = o.project_id WHERE ${liveOnly(req, "o")})::int AS checkout,
          (SELECT count(DISTINCT o.project_id) FROM orders o JOIN p ON p.id = o.project_id WHERE o.paid_at IS NOT NULL AND ${liveOnly(req, "o")})::int AS paid`,
  );
  return [
    { label: "Started a book", n: num(r.started) },
    { label: "Added 10+ photos", n: num(r.photos) },
    { label: "Book made", n: num(r.made) },
    { label: "Opened checkout", n: num(r.checkout) },
    { label: "Paid", n: num(r.paid) },
  ];
}

adminConsoleRouter.get(
  "/api/admin/ops/overview",
  asyncHandler(async (req, res) => {
    const db = requireOpsDb();
    const range = periodRange(req.query.period);
    const actions = await needsAction(db);
    const pipeline = await rows(
      db,
      sql`SELECT j.state, o.status, count(*)::int AS n FROM (
            SELECT DISTINCT ON (order_id) order_id, state FROM print_jobs ORDER BY order_id, version DESC) j
          JOIN orders o ON o.id = j.order_id
          WHERE o.status IN ('paid','in_production','shipped') OR (o.status = 'delivered' AND o.updated_at > now() - interval '14 days')
          GROUP BY 1, 2`,
    );
    const body: Record<string, unknown> = { actions, pipeline, role: req.staff!.role, range };
    if (isOwner(req)) {
      const [cur, prev] = await Promise.all([salesBetween(db, req, range.from, range.to), salesBetween(db, req, range.prevFrom, range.prevTo)]);
      const [funnelCur, funnelPrev] = await Promise.all([bookFunnel(db, req, range.from, range.to), bookFunnel(db, req, range.prevFrom, range.prevTo)]);
      body.kpis = { cur, prev, startToPaid: { cur: funnelCur[0].n ? funnelCur[4].n / funnelCur[0].n : null, prev: funnelPrev[0].n ? funnelPrev[4].n / funnelPrev[0].n : null } };
      body.revenue = { cur: await dailyRevenue(db, req, range.from, range.days), prev: await dailyRevenue(db, req, range.prevFrom, range.days) };
      body.funnel = funnelCur;
    }
    res.json(body);
  }),
);

/* ── orders ─────────────────────────────────────────────────────── */

/**
 * The list's saved views (canvas "Orders, cleaner" O1). "all" is the default
 * (owner, 2026-11-30): every order, newest first, coloured by status.
 */
const VIEWS = ["all", "action", "unpaid", "paid", "printer", "shipped", "delivered", "closed"] as const;
const PAGE_SIZE = 50;

const listQuery = z.object({
  view: z.enum(VIEWS).default("all"),
  q: z.string().trim().max(80).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  test: z.enum(["0", "1"]).optional(),
  tag: z.string().trim().max(60).optional(),
  city: z.string().trim().max(60).optional(),
  period: z.enum(["today", "7d", "30d"]).optional(),
});

/** SQL for one view (besides "action", which is a list of ids). */
const viewWhere: Record<Exclude<(typeof VIEWS)[number], "all" | "action">, ReturnType<typeof sql>> = {
  unpaid: sql`status = 'pending_payment'`,
  paid: sql`status = 'paid'`,
  printer: sql`status = 'in_production'`,
  shipped: sql`status = 'shipped'`,
  delivered: sql`status = 'delivered'`,
  closed: sql`status IN ('cancelled','refunded','expired')`,
};

function rowOf(o: Order, job: PrintJob | undefined) {
  const a = o.shippingAddress as { fullName?: string; phone?: string; line1?: string; line2?: string; city?: string; province?: string; postalCode?: string };
  return {
    id: o.id,
    orderNumber: o.orderNumber,
    status: o.status,
    createdAt: o.createdAt,
    paidAt: o.paidAt,
    deliverBy: deliverBy(o),
    // the buyer; on a gift the address is the recipient's
    customer: o.contactName ?? a.fullName ?? "",
    gift: o.isGift,
    phone: o.contactPhone,
    email: o.contactEmail,
    city: a.city ?? "",
    area: a.line2 || a.line1 || "",
    book: `${o.binding} · ${o.pageCount} pages${o.qty > 1 ? ` · ×${o.qty}` : ""}`,
    total: o.totalMinor,
    paymentProvider: o.paymentProvider,
    livemode: o.livemode,
    tags: o.tags ?? [],
    print: job ? { state: job.state, version: job.version, problems: ((job.problems as unknown[]) ?? []).length, lowDpi: job.lowDpiCount } : null,
  };
}

adminConsoleRouter.get(
  "/api/admin/ops/orders",
  asyncHandler(async (req, res) => {
    const db = requireOpsDb();
    const qp = listQuery.safeParse(req.query);
    if (!qp.success) return res.status(400).json({ error: "Invalid filters" });
    const { view, q, page, test, tag, city, period } = qp.data;
    // test orders stay out unless asked for; an unpaid one shows either way
    const base = test === "1" ? sql`true` : sql`(livemode = true OR status = 'pending_payment')`;
    const actionIds = Array.from(new Set((await needsAction(db)).map((a) => a.orderId)));

    // filters that apply to every view (and so to the tab counts)
    const filters = [base];
    if (q) {
      const like = `%${q.replace(/[%_\\]/g, (c) => "\\" + c)}%`;
      const digits = q.replace(/\D/g, "");
      filters.push(
        sql`(order_number ILIKE ${like} OR contact_email ILIKE ${like} OR contact_name ILIKE ${like} OR shipping_address->>'fullName' ILIKE ${like}
             OR shipping_address->>'city' ILIKE ${like} ${digits.length >= 4 ? sql`OR regexp_replace(contact_phone, '\\D', '', 'g') LIKE ${"%" + digits.slice(-7) + "%"}` : sql``})`,
      );
    }
    if (tag) filters.push(sql`${tag.toLowerCase()} = ANY(tags)`);
    if (city) filters.push(sql`lower(shipping_address->>'city') = ${city.toLowerCase()}`);
    if (period) {
      const from = period === "today" ? pktMidnight(Date.now()) : Date.now() - (period === "7d" ? 7 : 30) * DAY;
      filters.push(sql`created_at >= ${new Date(from)}`);
    }
    const shared = sql.join(filters, sql` AND `);
    const actionSql = actionIds.length ? sql`id IN (${sql.join(actionIds.map((id) => sql`${id}`), sql`, `)})` : sql`false`;
    const where = view === "all" ? shared : view === "action" ? sql`${shared} AND ${actionSql}` : sql`${shared} AND ${viewWhere[view]}`;

    const [{ count }] = await rows<{ count: number }>(db, sql`SELECT count(*)::int AS count FROM orders WHERE ${where}`);
    const list = await db
      .select()
      .from(orders)
      .where(sql`${where}`)
      .orderBy(desc(orders.createdAt))
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE);
    const jobs = await latestJobs(db, list.map((o) => o.id));
    const [counts] = await rows<Record<string, number>>(
      db,
      sql`SELECT count(*)::int AS all,
            count(*) FILTER (WHERE ${actionSql})::int AS action,
            count(*) FILTER (WHERE ${viewWhere.unpaid})::int AS unpaid,
            count(*) FILTER (WHERE ${viewWhere.paid})::int AS paid,
            count(*) FILTER (WHERE ${viewWhere.printer})::int AS printer,
            count(*) FILTER (WHERE ${viewWhere.shipped})::int AS shipped,
            count(*) FILTER (WHERE ${viewWhere.delivered})::int AS delivered,
            count(*) FILTER (WHERE ${viewWhere.closed})::int AS closed
          FROM orders WHERE ${shared}`,
    );
    // for the Tag and City filters: what the team has used, most used first
    const [tagRows, cityRows] = await Promise.all([
      rows<{ tag: string; n: number }>(db, sql`SELECT t AS tag, count(*)::int AS n FROM orders, unnest(tags) AS t WHERE ${base} GROUP BY t ORDER BY n DESC, t LIMIT 40`),
      rows<{ city: string; n: number }>(
        db,
        sql`SELECT initcap(lower(shipping_address->>'city')) AS city, count(*)::int AS n FROM orders WHERE ${base} AND coalesce(shipping_address->>'city','') <> '' GROUP BY 1 ORDER BY n DESC, 1 LIMIT 30`,
      ),
    ]);
    res.json({
      rows: list.map((o) => rowOf(o, jobs.get(o.id))),
      total: count,
      page,
      pageSize: PAGE_SIZE,
      counts,
      tags: tagRows.map((r) => r.tag),
      cities: cityRows.map((r) => r.city),
      today: await todayStrip(db, base, isOwner(req)),
    });
  }),
);

/**
 * The "Today at a glance" strip over the list (canvas O1): what came in
 * today, what is waiting on whom, and how long the oldest has waited. Money
 * only for the Owner.
 */
async function todayStrip(db: OpsDb, base: ReturnType<typeof sql>, owner: boolean) {
  const midnight = new Date(pktMidnight(Date.now()));
  const yesterday = new Date(midnight.getTime() - DAY);
  const soon = new Date(Date.now() + DAY - DELIVERY_PROMISE_DAYS * DAY);
  const [r] = await rows<Record<string, unknown>>(
    db,
    sql`SELECT
          count(*) FILTER (WHERE created_at >= ${midnight})::int AS orders_today,
          count(*) FILTER (WHERE created_at >= ${yesterday} AND created_at < ${midnight})::int AS orders_yesterday,
          count(*) FILTER (WHERE paid_at >= ${midnight})::int AS paid_today,
          coalesce(sum(total_minor) FILTER (WHERE paid_at >= ${midnight}), 0)::bigint AS paid_today_minor,
          count(*) FILTER (WHERE status = 'pending_payment')::int AS unpaid,
          min(created_at) FILTER (WHERE status = 'pending_payment') AS unpaid_oldest,
          count(*) FILTER (WHERE status = 'paid')::int AS to_print,
          count(*) FILTER (WHERE status = 'paid' AND paid_at < ${soon})::int AS to_print_late,
          count(*) FILTER (WHERE status = 'in_production')::int AS at_printer,
          min(updated_at) FILTER (WHERE status = 'in_production') AS at_printer_oldest,
          count(*) FILTER (WHERE status = 'delivered' AND updated_at >= now() - interval '7 days')::int AS delivered_week
        FROM orders WHERE ${base}`,
  );
  const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
  return {
    ordersToday: num(r.orders_today),
    ordersYesterday: num(r.orders_yesterday),
    paidToday: num(r.paid_today),
    paidTodayMinor: owner ? num(r.paid_today_minor) : null,
    unpaid: num(r.unpaid),
    unpaidOldest: iso(r.unpaid_oldest),
    toPrint: num(r.to_print),
    toPrintLate: num(r.to_print_late),
    atPrinter: num(r.at_printer),
    atPrinterOldest: iso(r.at_printer_oldest),
    deliveredWeek: num(r.delivered_week),
  };
}

/** The newer and older order next to this one in the All list (test orders only beside test orders). */
async function neighboursOf(db: OpsDb, o: Order) {
  const scope = o.livemode ? sql`(livemode = true OR status = 'pending_payment')` : sql`true`;
  const [newer] = await rows<{ id: string; order_number: string }>(
    db,
    sql`SELECT id, order_number FROM orders WHERE ${scope} AND (created_at, id) > (${o.createdAt}, ${o.id}) ORDER BY created_at, id LIMIT 1`,
  );
  const [older] = await rows<{ id: string; order_number: string }>(
    db,
    sql`SELECT id, order_number FROM orders WHERE ${scope} AND (created_at, id) < (${o.createdAt}, ${o.id}) ORDER BY created_at DESC, id DESC LIMIT 1`,
  );
  const pick = (r?: { id: string; order_number: string }) => (r ? { id: r.id, orderNumber: r.order_number } : null);
  return { newer: pick(newer), older: pick(older) };
}

/* ── tags (shared/order-tags.ts) ───────────────────────────────── */

/** Save one order's tags and note what changed on its timeline (staff only; customers never see kind "tag"). */
async function saveTags(req: Request, order: Order, next: string[]) {
  const db = requireOpsDb();
  const before = order.tags ?? [];
  const added = next.filter((t) => !before.includes(t));
  const removed = before.filter((t) => !next.includes(t));
  if (!added.length && !removed.length) return before;
  await db.update(orders).set({ tags: next }).where(eq(orders.id, order.id));
  const who = req.staff?.name || req.staff?.email || "staff";
  const note = [added.length ? `Tag added: ${added.join(", ")}` : "", removed.length ? `Tag removed: ${removed.join(", ")}` : ""].filter(Boolean).join(" · ");
  await storage.addOrderEvent({ orderId: order.id, kind: "tag", actor: "admin", note: `${note} (${who})` });
  void audit(req, "order.tags", { type: "order", id: order.id }, { added: added.join(", "), removed: removed.join(", ") });
  return next;
}

/**
 * Delete an order for good (Owner only; owner, 2026-12-10: "add option for
 * owner only to delete order as some order are test orders").
 *
 * Steps:
 *  1. the body must repeat the order number, so a slip can't delete the
 *     wrong order
 *  2. refuse when an affiliate commission on it was already paid out: the
 *     payout's total would no longer add up
 *  3. in one transaction, remove the rows that block deleting an order
 *     (payments, print jobs, affiliate commissions), then the order; its
 *     timeline, messages, photo requests and revisions go with it (cascade),
 *     and notifications keep their row with the order link cleared
 *  4. the audit log keeps what was deleted: number, status, test or live,
 *     total, buyer, when placed and paid
 * Stored print files and photos stay in storage under their keys.
 */
const deleteOrderSchema = z.object({ confirm: z.string().trim().min(1).max(40) });

adminConsoleRouter.delete(
  "/api/admin/ops/orders/:id",
  owner,
  asyncHandler(async (req, res) => {
    const body = parse(deleteOrderSchema, req.body, res);
    if (!body) return;
    const db = requireOpsDb();
    const [order] = await db.select().from(orders).where(eq(orders.id, req.params.id)).limit(1);
    if (!order) return res.status(404).json({ error: "Order not found" });
    if (body.confirm.toUpperCase() !== order.orderNumber.toUpperCase()) {
      return res.status(400).json({ error: `Type ${order.orderNumber} to delete this order` });
    }
    const paidOut = await db
      .select({ id: affiliateCommissions.id })
      .from(affiliateCommissions)
      .where(and(eq(affiliateCommissions.orderId, order.id), sql`${affiliateCommissions.payoutId} IS NOT NULL`))
      .limit(1);
    if (paidOut.length) {
      return res.status(409).json({ error: "An affiliate was already paid commission on this order, so it can't be deleted. Cancel or refund it instead." });
    }
    await db.transaction(async (tx) => {
      await tx.delete(payments).where(eq(payments.orderId, order.id));
      await tx.delete(printJobs).where(eq(printJobs.orderId, order.id));
      await tx.delete(affiliateCommissions).where(eq(affiliateCommissions.orderId, order.id));
      await tx.delete(orders).where(eq(orders.id, order.id));
    });
    const addr = order.shippingAddress as { fullName?: string } | null;
    void audit(
      req,
      "order.deleted",
      { type: "order", id: order.id },
      {
        orderNumber: order.orderNumber,
        status: order.status,
        test: !order.livemode,
        total: order.totalMinor,
        customer: order.contactName ?? addr?.fullName ?? "",
        placed: order.createdAt.toISOString(),
        paid: order.paidAt ? order.paidAt.toISOString() : "",
      },
    );
    res.json({ ok: true, orderNumber: order.orderNumber });
  }),
);

adminConsoleRouter.put(
  "/api/admin/ops/orders/:id/tags",
  asyncHandler(async (req, res) => {
    const body = parse(setTagsSchema, req.body, res);
    if (!body) return;
    const db = requireOpsDb();
    const [order] = await db.select().from(orders).where(eq(orders.id, req.params.id)).limit(1);
    if (!order) return res.status(404).json({ error: "Order not found" });
    res.json({ tags: await saveTags(req, order, cleanTags(body.tags)) });
  }),
);

adminConsoleRouter.post(
  "/api/admin/ops/orders/tags",
  asyncHandler(async (req, res) => {
    const body = parse(bulkTagsSchema, req.body, res);
    if (!body) return;
    const db = requireOpsDb();
    const list = await db.select().from(orders).where(inArray(orders.id, body.ids));
    let changed = 0;
    for (const o of list) {
      const next = applyTagChange(o.tags ?? [], body.add, body.remove);
      if (next.join("|") !== (o.tags ?? []).join("|")) {
        await saveTags(req, o, next);
        changed++;
      }
    }
    res.json({ changed, of: list.length });
  }),
);

adminConsoleRouter.get(
  "/api/admin/ops/orders/:id",
  asyncHandler(async (req, res) => {
    const db = requireOpsDb();
    const [order] = await db.select().from(orders).where(eq(orders.id, req.params.id)).limit(1);
    if (!order) return res.status(404).json({ error: "Order not found" });
    const [events, jobs, msgs, pays, history] = await Promise.all([
      db.select().from(orderEvents).where(eq(orderEvents.orderId, order.id)).orderBy(orderEvents.createdAt),
      db.select().from(printJobs).where(eq(printJobs.orderId, order.id)).orderBy(desc(printJobs.version)),
      db.select().from(notifications).where(eq(notifications.orderId, order.id)).orderBy(desc(notifications.createdAt)).limit(50),
      db.select().from(payments).where(eq(payments.orderId, order.id)),
      rows(
        db,
        sql`SELECT count(*)::int AS orders, coalesce(sum(total_minor) FILTER (WHERE paid_at IS NOT NULL),0)::bigint AS spent, min(created_at) AS first
            FROM orders WHERE user_id = ${order.userId}`,
      ),
    ]);
    const { documentSnapshot, idempotencyKey: _k, ...rest } = order;
    const doc = documentSnapshot as { pages?: unknown[]; photos?: unknown[]; title?: string; flagged?: unknown[] };
    res.json({
      order: { ...rest, deliverBy: deliverBy(order) },
      book: { pages: doc.pages?.length ?? 0, photos: doc.photos?.length ?? 0, flagged: doc.flagged?.length ?? 0 },
      // every spot measured with the customer's own rule: the blurry ones listed (ADR 036)
      printCheck: safePrintCheck(documentSnapshot),
      // asking for sharper photos and the book's versions (ADR 038)
      photos: await adminPhotoView(order),
      // the customer changed their own copy since the order's book was set (ADR 042)
      customerCopy: await customerCopyOf(order),
      events,
      printJobs: jobs,
      notifications: msgs.map((m) => ({ ...m, payload: undefined })),
      payments: isOwner(req) ? pays.map((p) => ({ ...p, raw: undefined })) : [],
      customer: { orders: num(history[0]?.orders), spentMinor: isOwner(req) ? num(history[0]?.spent) : null, since: history[0]?.first ?? null },
      // affiliate credit and commission: money, so owner only (docs/adr/022)
      affiliate: isOwner(req) ? await orderAffiliateInfo(order.id, order.affiliateId) : null,
      // the three customer messages, filled in, with WhatsApp/email links (docs/adr/025)
      messages: await messagesForOrder(db, order),
      canSeeMoney: isOwner(req),
      // the arrows by the order number: the orders just above and below in the All list
      neighbours: await neighboursOf(db, order),
      // the owner's printer message template; the page fills it in (shared/printer-message.ts)
      printerTemplate: printerTemplateFrom(await storage.getSetting(PRINTER_TEMPLATE_SETTING)),
      // tags the team already uses, offered under "Add a tag"
      knownTags: (await rows<{ tag: string }>(db, sql`SELECT t AS tag FROM orders, unnest(tags) AS t GROUP BY t ORDER BY count(*) DESC, t LIMIT 12`)).map((r) => r.tag),
    });
  }),
);

/** A checked print file of an order's version, with what its download is called. */
async function printFileOf(req: Request, kind: string) {
  const db = requireOpsDb();
  const version = Number(req.params.version);
  const [job] = await db.select().from(printJobs).where(and(eq(printJobs.orderId, req.params.id), eq(printJobs.version, version))).limit(1);
  const file = job?.files?.find((f) => f.kind === kind);
  if (!job || job.state !== "checked" || !file) return null;
  const [order] = await db
    .select({ n: orders.orderNumber, name: orders.contactName, address: orders.shippingAddress, placedAt: orders.createdAt })
    .from(orders)
    .where(eq(orders.id, job.orderId))
    .limit(1);
  // the stored name carries the type: interior.pdf, cover.pdf, jpegs.zip
  const ext = path.extname(file.key) || ".pdf";
  // "Ayesha Khan - 30 NOV 2026 - TK-301126-100.zip" (shared/order-number.ts, docs/adr/032)
  const customer = order?.name ?? (order?.address as { fullName?: string } | undefined)?.fullName;
  const name = printFileName({ customer, orderNumber: order?.n ?? "order", placedAt: order?.placedAt ?? new Date(), kind: file.kind, version, ext });
  return { job, file, version, name };
}

/** A 15-minute link to one stored print file; every request is audited. */
adminConsoleRouter.get(
  "/api/admin/ops/orders/:id/print/:version/:kind",
  asyncHandler(async (req, res) => {
    const found = await printFileOf(req, req.params.kind);
    if (!found) return res.status(404).json({ error: "No checked file" });
    const { job, file, version, name } = found;
    const url = await mediaStore.signedDownload(file.key, name, 15 * 60);
    void audit(req, "print.download", { type: "order", id: job.orderId }, { version, kind: file.kind, sha256: file.sha256 });
    res.json({ url, sha256: file.sha256, bytes: file.bytes, expiresInSeconds: 15 * 60 });
  }),
);

/**
 * The printer's ZIP itself, streamed through this server (owner's print file
 * spec, 2026-12-02: "Send ZIP"). The order page fetches it to hand to the
 * phone's share sheet (WhatsApp), which needs the bytes on the page; a fetch
 * from the storage bucket's own link would be blocked as another site. Staff
 * only, audited like a download.
 */
adminConsoleRouter.get(
  "/api/admin/ops/orders/:id/print/:version/jpegs/file",
  asyncHandler(async (req, res) => {
    const found = await printFileOf(req, "jpegs");
    if (!found) return res.status(404).json({ error: "No checked file" });
    const { job, file, version, name } = found;
    const stream = await mediaStore.getStream(file.key);
    void audit(req, "print.download", { type: "order", id: job.orderId }, { version, kind: file.kind, sha256: file.sha256, via: "share" });
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Length", String(file.bytes));
    res.setHeader("Content-Disposition", contentDisposition(name));
    res.setHeader("Cache-Control", "private, no-store");
    stream.on("error", (err) => {
      log.error({ err, orderId: job.orderId }, "[print] zip stream failed");
      res.destroy(err);
    });
    stream.pipe(res);
  }),
);

/* ── print queue ────────────────────────────────────────────────── */

adminConsoleRouter.get(
  "/api/admin/ops/print",
  asyncHandler(async (req, res) => {
    const db = requireOpsDb();
    const list = await db
      .select()
      .from(orders)
      .where(sql`(${orders.status} IN ('paid','in_production') OR (${orders.status} = 'shipped' AND ${orders.updatedAt} > now() - interval '14 days')) AND ${liveOnly(req)}`)
      .orderBy(orders.paidAt)
      .limit(300);
    const jobs = await latestJobs(db, list.map((o) => o.id));
    const cards = list.map((o) => {
      const j = jobs.get(o.id);
      const column =
        o.status === "shipped" ? "shipped" : o.status === "in_production" ? "printer" : !j || ["queued", "rendering", "composing", "verifying"].includes(j.state) ? "building" : j.state === "failed" ? "failed" : "ready";
      return { ...rowOf(o, j), column, courier: o.courier, tracking: o.trackingNumber };
    });
    res.json({ cards });
  }),
);

/* ── analytics (Owner) ──────────────────────────────────────────── */

const analytics = Router();
adminConsoleRouter.use("/api/admin/ops/analytics", owner, analytics);

analytics.get(
  "/sales",
  asyncHandler(async (req, res) => {
    const db = requireOpsDb();
    const r = periodRange(req.query.period);
    const [cur, prev] = await Promise.all([salesBetween(db, req, r.from, r.to), salesBetween(db, req, r.prevFrom, r.prevTo)]);
    const by = (col: ReturnType<typeof sql>) =>
      rows(db, sql`SELECT ${col} AS k, count(*)::int AS n, sum(total_minor)::bigint AS revenue FROM orders WHERE status IN ('paid','in_production','shipped','delivered') AND paid_at >= ${r.from} AND ${liveOnly(req)} GROUP BY 1 ORDER BY 3 DESC`);
    const [refunds] = await rows(db, sql`SELECT count(*)::int AS n, coalesce(sum(total_minor),0)::bigint AS minor FROM orders WHERE status = 'refunded' AND updated_at >= ${r.from} AND ${liveOnly(req)}`);
    res.json({
      cur,
      prev,
      daily: { cur: await dailyRevenue(db, req, r.from, r.days), prev: await dailyRevenue(db, req, r.prevFrom, r.days) },
      byBinding: await by(sql`binding`),
      byPayment: await by(sql`payment_provider`),
      byCity: await by(sql`initcap(shipping_address->>'city')`),
      byPages: await by(sql`CASE WHEN page_count <= 12 THEN 'up to 12 pages' WHEN page_count <= 20 THEN '13–20 pages' WHEN page_count <= 28 THEN '21–28 pages' ELSE '29+ pages' END`),
      byOccasion: await by(sql`coalesce(occasion, 'not set')`),
      // owner, 2026-11-22: ordered as we made it vs customised (BuilderState.customized)
      byMade: await by(
        sql`CASE document_snapshot->>'customized' WHEN 'changed' THEN 'Customised in the editor' WHEN 'looked' THEN 'Opened the editor, changed nothing' WHEN 'none' THEN 'Ordered as we made it' ELSE 'Before this was counted' END`,
      ),
      refunds: { n: num(refunds.n), minor: num(refunds.minor) },
      repeat: (await rows(db, sql`SELECT count(*) FILTER (WHERE n > 1)::int AS repeat, count(*)::int AS buyers FROM (SELECT user_id, count(*) AS n FROM orders WHERE paid_at IS NOT NULL AND ${liveOnly(req)} GROUP BY 1) t`))[0],
    });
  }),
);

/** Visitors who reached each builder step (in order), with a breakdown, plus time on each step. */
analytics.get(
  "/funnel",
  asyncHandler(async (req, res) => {
    const db = requireOpsDb();
    const r = periodRange(req.query.period);
    const split = ["device", "os", "browser", "source", "visitor"].includes(String(req.query.split)) ? String(req.query.split) : "none";
    const stepIds = FUNNEL_STEPS.filter((s) => s.id !== "paid").map((s) => s.id);
    const groupExpr =
      split === "device" ? sql`max(device)` : split === "os" ? sql`max(os)` : split === "browser" ? sql`max(browser)` : split === "source" ? sql`coalesce(max(src), 'direct')` : split === "visitor" ? sql`CASE WHEN min(first_seen) < ${r.from} THEN 'came back' ELSE 'first visit' END` : sql`'everyone'`;
    const people = await rows<{ grp: string; reached: number; paid: boolean }>(
      db,
      sql`WITH ev AS (
            SELECT anon_id, user_id, device, os, browser, props->>'step' AS step,
                   (SELECT e2.props->'utm'->>'source' FROM analytics_events e2 WHERE e2.anon_id = e.anon_id AND e2.name = 'visit' AND e2.props ? 'utm' LIMIT 1) AS src,
                   (SELECT min(e3.created_at) FROM analytics_events e3 WHERE e3.anon_id = e.anon_id) AS first_seen
            FROM analytics_events e WHERE name = 'step' AND created_at >= ${r.from} AND created_at < ${r.to})
          SELECT ${groupExpr} AS grp,
                 max(array_position(ARRAY[${sql.join(stepIds.map((id) => sql`${id}`), sql`, `)}]::text[], step)) AS reached,
                 bool_or(EXISTS (SELECT 1 FROM orders o WHERE o.user_id = ev.user_id AND o.paid_at >= ${r.from})) AS paid
          FROM ev GROUP BY anon_id`,
    );
    const groups = new Map<string, number[]>();
    for (const p of people) {
      const g = String(p.grp ?? "unknown");
      const arr = groups.get(g) ?? new Array(FUNNEL_STEPS.length).fill(0);
      for (let i = 0; i < (p.reached ?? 0); i++) arr[i]++;
      if (p.paid) arr[FUNNEL_STEPS.length - 1]++;
      groups.set(g, arr);
    }
    const time = await rows(
      db,
      sql`SELECT props->>'step' AS step,
                 percentile_cont(0.5) WITHIN GROUP (ORDER BY (props->>'activeMs')::int) AS p50,
                 percentile_cont(0.9) WITHIN GROUP (ORDER BY (props->>'activeMs')::int) AS p90,
                 count(*)::int AS n
          FROM analytics_events WHERE name = 'page_time' AND props ? 'step' AND created_at >= ${r.from} GROUP BY 1`,
    );
    const toPaid = await rows(
      db,
      sql`SELECT width_bucket((extract(epoch FROM (o.paid_at - p.created_at)) / 60)::float8, ARRAY[10, 30, 60, 360, 1440, 4320]::float8[]) AS b, count(*)::int AS n
          FROM orders o JOIN projects p ON p.id = o.project_id WHERE o.paid_at >= ${r.from} AND ${liveOnly(req, "o")} GROUP BY 1`,
    );
    res.json({
      steps: FUNNEL_STEPS,
      groups: Array.from(groups.entries()).map(([name, counts]) => ({ name, counts })).sort((a, b) => b.counts[0] - a.counts[0]).slice(0, 4),
      time,
      timeToPaid: toPaid,
      books: await bookFunnel(db, req, r.from, r.to),
      trend: await rows(
        db,
        sql`SELECT date_trunc('week', p.created_at) AS week, count(DISTINCT p.id)::int AS started, count(DISTINCT o.project_id) FILTER (WHERE o.paid_at IS NOT NULL)::int AS paid
            FROM projects p LEFT JOIN orders o ON o.project_id = p.id AND ${liveOnly(req, "o")}
            WHERE p.created_at > now() - interval '12 weeks' AND p.source = 'builder' GROUP BY 1 ORDER BY 1`,
      ),
    });
  }),
);

/** Who visits: device, OS, browser, screen, and how much each converts. */
analytics.get(
  "/audience",
  asyncHandler(async (req, res) => {
    const db = requireOpsDb();
    const r = periodRange(req.query.period);
    const split = (col: string) =>
      rows(
        db,
        sql`SELECT ${sql.raw(col)} AS k, count(DISTINCT anon_id)::int AS visitors,
                   count(DISTINCT anon_id) FILTER (WHERE name = 'step')::int AS started,
                   count(DISTINCT user_id) FILTER (WHERE EXISTS (SELECT 1 FROM orders o WHERE o.user_id = analytics_events.user_id AND o.paid_at >= ${r.from}))::int AS paid
            FROM analytics_events WHERE created_at >= ${r.from} AND name IN ('page_view','step') GROUP BY 1 ORDER BY 2 DESC LIMIT 8`,
      );
    const screens = await rows(
      db,
      sql`SELECT CASE WHEN (props->>'screenW')::int < 375 THEN 'small phone (<375px)' WHEN (props->>'screenW')::int < 768 THEN 'phone' WHEN (props->>'screenW')::int < 1280 THEN 'tablet / laptop' ELSE 'big screen' END AS k,
                 count(DISTINCT anon_id)::int AS visitors
          FROM analytics_events WHERE name = 'visit' AND created_at >= ${r.from} AND props ? 'screenW' GROUP BY 1 ORDER BY 2 DESC`,
    );
    const sources = await rows(
      db,
      sql`SELECT coalesce(props->'utm'->>'source', props->>'referrerHost', 'direct') AS k, count(DISTINCT anon_id)::int AS visitors
          FROM analytics_events WHERE name = 'visit' AND created_at >= ${r.from} GROUP BY 1 ORDER BY 2 DESC LIMIT 10`,
    );
    res.json({ device: await split("device"), os: await split("os"), browser: await split("browser"), screens, sources });
  }),
);

/** Customers' internet speed: from visits (connection, measured download) and real uploads. */
analytics.get(
  "/network",
  asyncHandler(async (req, res) => {
    const db = requireOpsDb();
    const r = periodRange(req.query.period);
    const visits = await rows(
      db,
      sql`SELECT coalesce(props->>'connection', 'unknown') AS k, count(*)::int AS visits,
                 percentile_cont(0.5) WITHIN GROUP (ORDER BY (props->>'measuredMbps')::float) AS down_p50,
                 percentile_cont(0.1) WITHIN GROUP (ORDER BY (props->>'measuredMbps')::float) AS down_p10,
                 percentile_cont(0.5) WITHIN GROUP (ORDER BY (props->>'downlinkMbps')::float) AS hint_p50,
                 percentile_cont(0.5) WITHIN GROUP (ORDER BY (props->>'rttMs')::float) AS rtt_p50
          FROM analytics_events WHERE name = 'visit' AND created_at >= ${r.from} GROUP BY 1 ORDER BY 2 DESC`,
    );
    const uploads = await rows(
      db,
      sql`SELECT coalesce(connection, 'unknown') AS k, count(*)::int AS batches,
                 percentile_cont(0.5) WITHIN GROUP (ORDER BY hd_mbps) AS up_p50,
                 percentile_cont(0.1) WITHIN GROUP (ORDER BY hd_mbps) AS up_p10,
                 percentile_cont(0.5) WITHIN GROUP (ORDER BY all_hd_ms) AS all_hd_ms_p50,
                 avg(CASE WHEN stalls > 0 THEN 1 ELSE 0 END) AS stalled_share
          FROM upload_batches WHERE created_at >= ${r.from} AND hd_mbps IS NOT NULL GROUP BY 1 ORDER BY 2 DESC`,
    );
    res.json({ visits, uploads });
  }),
);

/** Server response times (p50/p90/p95/p99) per route, and Web Vitals per device. */
analytics.get(
  "/speed",
  asyncHandler(async (req, res) => {
    const db = requireOpsDb();
    const r = periodRange(req.query.period);
    const totals = await rows<{ route: string; count: number; errors: number; sum_ms: string; max_ms: number }>(
      db,
      sql`SELECT route, sum(count)::int AS count, sum(errors)::int AS errors, sum(sum_ms)::bigint AS sum_ms, max(max_ms)::int AS max_ms
          FROM request_metrics WHERE minute >= ${r.from} GROUP BY route ORDER BY 2 DESC LIMIT 60`,
    );
    // histograms merge exactly: add the counts bucket by bucket
    const sums = await rows<{ route: string; idx: number; n: number }>(
      db,
      sql`SELECT route, idx::int AS idx, sum(val::int)::int AS n
          FROM request_metrics, jsonb_array_elements_text(buckets) WITH ORDINALITY AS t(val, idx)
          WHERE minute >= ${r.from} GROUP BY route, idx`,
    );
    const hist = new Map<string, number[]>();
    for (const x of sums) {
      const arr = hist.get(x.route) ?? new Array(BUCKET_BOUNDS.length + 1).fill(0);
      arr[x.idx - 1] = x.n;
      hist.set(x.route, arr);
    }
    const routes = totals.map((x) => {
      const b = hist.get(x.route) ?? [];
      return { route: x.route, count: x.count, errors: x.errors, meanMs: x.count ? Math.round(num(x.sum_ms) / x.count) : null, maxMs: x.max_ms, p50: percentile(b, 0.5), p90: percentile(b, 0.9), p95: percentile(b, 0.95), p99: percentile(b, 0.99) };
    });
    const vitals = await rows(
      db,
      sql`SELECT props->>'metric' AS metric, device, count(*)::int AS n,
                 percentile_cont(0.75) WITHIN GROUP (ORDER BY (props->>'value')::float) AS p75,
                 percentile_cont(0.95) WITHIN GROUP (ORDER BY (props->>'value')::float) AS p95
          FROM analytics_events WHERE name = 'vital' AND created_at >= ${r.from} GROUP BY 1, 2 ORDER BY 1, 2`,
    );
    res.json({ routes, vitals, bucketBounds: BUCKET_BOUNDS });
  }),
);

/** Time on pages, where people leave, errors and rage taps. */
analytics.get(
  "/experience",
  asyncHandler(async (req, res) => {
    const db = requireOpsDb();
    const r = periodRange(req.query.period);
    const pages = await rows(
      db,
      sql`WITH v AS (SELECT path, count(*)::int AS views FROM analytics_events WHERE name = 'page_view' AND created_at >= ${r.from} GROUP BY 1),
          t AS (SELECT path, percentile_cont(0.5) WITHIN GROUP (ORDER BY (props->>'activeMs')::int) AS p50,
                       percentile_cont(0.9) WITHIN GROUP (ORDER BY (props->>'activeMs')::int) AS p90
                FROM analytics_events WHERE name = 'page_time' AND NOT (props ? 'step') AND created_at >= ${r.from} GROUP BY 1),
          x AS (SELECT path, count(*)::int AS exits FROM (
                  SELECT DISTINCT ON (visit_id) visit_id, path FROM analytics_events WHERE name = 'page_view' AND created_at >= ${r.from} ORDER BY visit_id, created_at DESC) l GROUP BY 1)
          SELECT v.path, v.views, t.p50, t.p90, coalesce(x.exits, 0) AS exits FROM v LEFT JOIN t USING (path) LEFT JOIN x USING (path) ORDER BY v.views DESC LIMIT 25`,
    );
    const rage = await rows(db, sql`SELECT path, props->>'target' AS target, count(*)::int AS n FROM analytics_events WHERE name = 'rage' AND created_at >= ${r.from} GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 10`);
    const errors = await rows(
      db,
      sql`SELECT props->>'message' AS message, max(path) AS path, count(*)::int AS n, count(DISTINCT visit_id)::int AS visits FROM analytics_events WHERE name = 'error' AND created_at >= ${r.from} GROUP BY 1 ORDER BY 3 DESC LIMIT 10`,
    );
    const [visits] = await rows(
      db,
      sql`SELECT count(DISTINCT visit_id)::int AS visits, count(DISTINCT visit_id) FILTER (WHERE name = 'error')::int AS with_error FROM analytics_events WHERE created_at >= ${r.from}`,
    );
    res.json({ pages, rage, errors, visits });
  }),
);

/* ── notifications ──────────────────────────────────────────────── */

adminConsoleRouter.get(
  "/api/admin/ops/notifications",
  asyncHandler(async (req, res) => {
    const db = requireOpsDb();
    const status = typeof req.query.status === "string" && /^[a-z]+$/.test(req.query.status) ? req.query.status : null;
    const list = await db
      .select({
        id: notifications.id,
        event: notifications.event,
        channel: notifications.channel,
        audience: notifications.audience,
        recipient: notifications.recipient,
        orderId: notifications.orderId,
        status: notifications.status,
        attempts: notifications.attempts,
        error: notifications.error,
        createdAt: notifications.createdAt,
        sentAt: notifications.sentAt,
        orderNumber: orders.orderNumber,
      })
      .from(notifications)
      .leftJoin(orders, eq(orders.id, notifications.orderId))
      .where(status ? eq(notifications.status, status) : undefined)
      .orderBy(desc(notifications.createdAt))
      .limit(200);
    const [health] = await rows(
      db,
      sql`SELECT count(*)::int AS total, count(*) FILTER (WHERE status IN ('sent','delivered','read'))::int AS ok,
                 count(*) FILTER (WHERE status = 'failed')::int AS failed, count(*) FILTER (WHERE status = 'skipped')::int AS skipped
          FROM notifications WHERE created_at > now() - interval '7 days'`,
    );
    res.json({ list, health });
  }),
);

adminConsoleRouter.post(
  "/api/admin/ops/notifications/:id/resend",
  asyncHandler(async (req, res) => {
    await resendNotification(req.params.id);
    void audit(req, "notify.resend", { type: "notification", id: req.params.id });
    res.json({ ok: true });
  }),
);

adminConsoleRouter.get(
  "/api/admin/ops/notify-rules",
  owner,
  asyncHandler(async (_req, res) => {
    res.json({ rules: await listRules(), info: NOTIFY_EVENT_INFO, whatsappConnected: Boolean((await import("../notify/whatsapp")).whatsapp) });
  }),
);

adminConsoleRouter.put(
  "/api/admin/ops/notify-rules/:event",
  owner,
  asyncHandler(async (req, res) => {
    const event = req.params.event as NotifyEvent;
    if (!NOTIFY_EVENTS.includes(event)) return res.status(404).json({ error: "Unknown event" });
    const body = parse(notifyRuleSchema, req.body, res);
    if (!body) return;
    if (!NOTIFY_EVENT_INFO[event].customerCapable) {
      body.customerEmail = false;
      body.customerWhatsapp = false;
    }
    const rule = await saveRule(event, body, req.staff!.userId);
    void audit(req, "notify.rule_saved", { type: "notify_rule", id: event }, body as unknown as Record<string, unknown>);
    res.json({ rule });
  }),
);

/** Send this event's staff message to the staff recipients now, with sample values. */
adminConsoleRouter.post(
  "/api/admin/ops/notify-rules/:event/test",
  owner,
  asyncHandler(async (req, res) => {
    const event = req.params.event as NotifyEvent;
    if (!NOTIFY_EVENTS.includes(event)) return res.status(404).json({ error: "Unknown event" });
    const sample = {
      orderNumber: "TK-TEST01",
      title: "Sample book",
      total: "Rs 6,690",
      totalMinor: 669000,
      book: "hardcover · 12 pages",
      city: "Lahore",
      firstName: "Test",
      courier: "TCS",
      tracking: "000000",
      status: "cancelled",
      reason: "sample error",
      reported: "Rs 1 (TK-TEST01)",
      attempts: 5,
      pages: 12,
      name: req.staff!.name || req.staff!.email,
      email: req.staff!.email,
      ip: req.ip ?? "",
      when: new Date().toISOString(),
      paidCount: 3,
      revenue: "Rs 17,070",
      actionCount: 1,
      testMode: true,
      adminUrl: "",
      orderUrl: "",
      reviewUrl: "",
    };
    // staff recipients only: a test never messages a customer
    const n = await notifyEvent(event, { key: `test-${Date.now()}`, vars: sample, customer: null });
    void audit(req, "notify.test", { type: "notify_rule", id: event });
    res.json({ queued: n });
  }),
);

/* ── team & security (Owner) ────────────────────────────────────── */

adminConsoleRouter.get(
  "/api/admin/ops/team",
  owner,
  asyncHandler(async (_req, res) => {
    const db = requireOpsDb();
    const staff = await db
      .select({ id: users.id, name: users.name, email: users.email, role: users.role, enrolledAt: staffFactors.enrolledAt, lockedUntil: staffFactors.lockedUntil })
      .from(users)
      .leftJoin(staffFactors, eq(staffFactors.userId, users.id))
      .where(inArray(users.role, [...STAFF_ROLES]));
    const last = await rows<{ user_id: string; at: Date; ip: string }>(
      db,
      sql`SELECT DISTINCT ON (user_id) user_id, created_at AS at, ip FROM staff_elevations ORDER BY user_id, created_at DESC`,
    );
    const lastBy = new Map(last.map((l) => [l.user_id, l]));
    res.json({
      staff: staff.map((s) => ({ ...s, lastStepUp: lastBy.get(s.id)?.at ?? null, lastIp: lastBy.get(s.id)?.ip ?? null })),
      invites: await db.select().from(staffInvites),
    });
  }),
);

const inviteSchema = z.object({ email: z.string().trim().toLowerCase().email(), role: z.enum(STAFF_ROLES) });

adminConsoleRouter.post(
  "/api/admin/ops/team/invite",
  owner,
  asyncHandler(async (req, res) => {
    const body = parse(inviteSchema, req.body, res);
    if (!body) return;
    const db = requireOpsDb();
    const [existing] = await db.select().from(users).where(eq(users.email, body.email)).limit(1);
    if (existing && !existing.isAnonymous) {
      await setRole(existing.id, body.role);
      void audit(req, "staff.role_set", { type: "user", id: existing.id }, { role: body.role, email: body.email });
      return res.json({ applied: true });
    }
    await db.insert(staffInvites).values({ email: body.email, role: body.role, invitedBy: req.staff!.userId }).onConflictDoUpdate({ target: staffInvites.email, set: { role: body.role } });
    void audit(req, "staff.invited", { type: "email", id: body.email }, { role: body.role });
    res.json({ applied: false, invited: true });
  }),
);

adminConsoleRouter.delete(
  "/api/admin/ops/team/invite/:email",
  owner,
  asyncHandler(async (req, res) => {
    await requireOpsDb().delete(staffInvites).where(eq(staffInvites.email, req.params.email.toLowerCase()));
    void audit(req, "staff.invite_removed", { type: "email", id: req.params.email });
    res.json({ ok: true });
  }),
);

const roleSchema = z.object({ role: z.enum(["admin", "ops", "customer"]) });

adminConsoleRouter.patch(
  "/api/admin/ops/team/:userId",
  owner,
  asyncHandler(async (req, res) => {
    const body = parse(roleSchema, req.body, res);
    if (!body) return;
    const db = requireOpsDb();
    if (req.params.userId === req.staff!.userId && body.role !== "admin") {
      return res.status(409).json({ error: "You can't remove your own Owner role. Ask another Owner." });
    }
    await setRole(req.params.userId, body.role);
    // removed or changed: their admin sessions end now
    await db.delete(staffElevations).where(eq(staffElevations.userId, req.params.userId));
    void audit(req, "staff.role_set", { type: "user", id: req.params.userId }, { role: body.role });
    res.json({ ok: true });
  }),
);

adminConsoleRouter.post(
  "/api/admin/ops/team/:userId/reset-2fa",
  owner,
  asyncHandler(async (req, res) => {
    const db = requireOpsDb();
    await db.delete(staffFactors).where(eq(staffFactors.userId, req.params.userId));
    await db.delete(staffElevations).where(eq(staffElevations.userId, req.params.userId));
    void audit(req, "staff.2fa_reset", { type: "user", id: req.params.userId });
    res.json({ ok: true });
  }),
);

adminConsoleRouter.get(
  "/api/admin/ops/audit",
  owner,
  asyncHandler(async (req, res) => {
    const db = requireOpsDb();
    const list = await db.select().from(auditLog).orderBy(desc(auditLog.createdAt)).limit(Math.min(500, Number(req.query.limit) || 200));
    res.json({ list });
  }),
);

/* ── export (Owner, audited) ────────────────────────────────────── */

const csvCell = (v: unknown) => {
  const s = v instanceof Date ? v.toISOString() : String(v ?? "");
  // neutralise spreadsheet formulas (=, +, -, @) as well as quoting
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

adminConsoleRouter.get(
  "/api/admin/ops/export/orders.csv",
  owner,
  asyncHandler(async (req, res) => {
    const db = requireOpsDb();
    // custom dates (?from=2026-12-01&to=2026-12-10, Pakistan days, both
    // included; shared/export-range.ts), else a period (default 90 days)
    let r: { from: Date; to: Date };
    let label: string;
    if (req.query.from || req.query.to) {
      const fromDay = String(req.query.from ?? "");
      const toDay = String(req.query.to ?? "");
      const range = exportRange(fromDay, toDay);
      if (!range.ok) return res.status(400).json({ error: range.error });
      r = range;
      label = `${fromDay}-to-${toDay}`;
    } else {
      const p = periodRange(req.query.period ?? "90d");
      r = { from: p.from, to: new Date(p.to.getTime() + 1) };
      label = new Date().toISOString().slice(0, 10);
    }
    const list = await db
      .select()
      .from(orders)
      .where(sql`${orders.createdAt} >= ${r.from} AND ${orders.createdAt} < ${r.to} AND ${liveOnly(req)}`)
      .orderBy(desc(orders.createdAt));
    const head = ["order", "status", "created", "paid", "customer", "phone", "email", "city", "binding", "pages", "qty", "total_pkr", "payment", "courier", "tracking"];
    const lines = list.map((o) => {
      const a = o.shippingAddress as { fullName?: string; city?: string };
      return [o.orderNumber, o.status, o.createdAt, o.paidAt, a.fullName, o.contactPhone, o.contactEmail, a.city, o.binding, o.pageCount, o.qty, (o.totalMinor / 100).toFixed(0), o.paymentProvider, o.courier, o.trackingNumber].map(csvCell).join(",");
    });
    void audit(req, "export.orders_csv", null, { rows: list.length, from: r.from.toISOString(), to: r.to.toISOString() });
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="truekeeps-orders-${label}.csv"`);
    res.setHeader("Cache-Control", "no-store");
    res.send([head.join(","), ...lines].join("\n"));
  }),
);

/* ── daily summary (9:00 Pakistan time) ─────────────────────────── */

register(
  "notify.daily",
  async () => {
    const db = requireOpsDb();
    const today = pktMidnight(Date.now());
    const [y] = await rows(
      db,
      sql`SELECT count(*)::int AS n, coalesce(sum(total_minor),0)::bigint AS minor FROM orders
          WHERE livemode = true AND status IN ('paid','in_production','shipped','delivered') AND paid_at >= ${new Date(today - DAY)} AND paid_at < ${new Date(today)}`,
    );
    const actions = await needsAction(db);
    await notifyEvent("daily_summary", {
      key: new Date(today).toISOString().slice(0, 10),
      vars: { paidCount: num(y.n), revenue: formatPKR(num(y.minor)), actionCount: actions.length },
    });
    log.info({ paid: num(y.n), actions: actions.length }, "[notify] daily summary queued");
  },
  { retryLimit: 2 },
);
schedule("notify.daily", "0 9 * * *", 24 * 3600_000);

/* ── promo codes (owner) ───────────────────────────────────────── */

/** Every code with how many standing orders used it and what it took off. */
adminConsoleRouter.get(
  "/api/admin/promos",
  owner,
  asyncHandler(async (_req, res) => {
    const db = requireOpsDb();
    const list = await db.select().from(promoCodes).orderBy(desc(promoCodes.createdAt));
    const used = await db
      .select({ code: orders.promoCode, n: sql<number>`count(*)::int`, off: sql<number>`coalesce(sum(${orders.discountMinor}), 0)::int` })
      .from(orders)
      .where(and(sql`${orders.promoCode} IS NOT NULL`, inArray(orders.status, LIVE_ORDER_STATUSES)))
      .groupBy(orders.promoCode);
    const byCode = new Map(used.map((u) => [u.code, u]));
    res.json(list.map((p) => ({ ...p, uses: byCode.get(p.code)?.n ?? 0, discountGivenMinor: byCode.get(p.code)?.off ?? 0 })));
  }),
);

const promoRow = (b: ReturnType<typeof promoInputSchema.parse>) => ({
  code: b.code,
  kind: b.kind,
  value: b.value,
  startsAt: b.startsAt ? new Date(b.startsAt) : null,
  endsAt: b.endsAt ? new Date(b.endsAt) : null,
  maxUses: b.maxUses ?? null,
  perCustomer: b.perCustomer === undefined ? 1 : b.perCustomer,
  minSubtotalMinor: b.minSubtotalMinor ?? null,
  active: b.active ?? true,
  note: b.note ?? null,
});

adminConsoleRouter.post(
  "/api/admin/promos",
  owner,
  asyncHandler(async (req, res) => {
    const body = parse(promoInputSchema, req.body, res);
    if (!body) return;
    const db = requireOpsDb();
    const [clash] = await db.select({ id: promoCodes.id }).from(promoCodes).where(eq(promoCodes.code, body.code)).limit(1);
    if (clash) return res.status(409).json({ error: `There is already a code ${body.code}.` });
    const [row] = await db
      .insert(promoCodes)
      .values({ ...promoRow(body), createdBy: req.staff?.userId ?? null })
      .returning();
    void audit(req, "promo.create", { type: "promo", id: row.id }, { code: row.code, kind: row.kind, value: row.value });
    res.status(201).json(row);
  }),
);

adminConsoleRouter.patch(
  "/api/admin/promos/:id",
  owner,
  asyncHandler(async (req, res) => {
    const body = parse(promoInputSchema, req.body, res);
    if (!body) return;
    const db = requireOpsDb();
    const [clash] = await db.select({ id: promoCodes.id }).from(promoCodes).where(eq(promoCodes.code, body.code)).limit(1);
    if (clash && clash.id !== req.params.id) return res.status(409).json({ error: `There is already a code ${body.code}.` });
    const [row] = await db
      .update(promoCodes)
      .set({ ...promoRow(body), updatedAt: new Date() })
      .where(eq(promoCodes.id, req.params.id))
      .returning();
    if (!row) return res.status(404).json({ error: "No such code" });
    void audit(req, "promo.update", { type: "promo", id: row.id }, { code: row.code, active: row.active, kind: row.kind, value: row.value });
    res.json(row);
  }),
);

/* ── customer messages sent by hand (docs/adr/025) ─────────────── */

/** Due messages nobody has sent yet (Overview › Messages to send). */
adminConsoleRouter.get(
  "/api/admin/ops/messages/to-send",
  asyncHandler(async (_req, res) => {
    res.json({ rows: await messagesToSend(requireOpsDb()) });
  }),
);

const keyOf = (k: string): MessageKey | null => ((MESSAGE_KEYS as readonly string[]).includes(k) ? (k as MessageKey) : null);

/** Someone tapped WhatsApp or Email for a message (or ticked it): it is sent. */
adminConsoleRouter.post(
  "/api/admin/ops/orders/:id/messages/:key",
  asyncHandler(async (req, res) => {
    const key = keyOf(req.params.key);
    if (!key) return res.status(404).json({ error: "No such message" });
    const body = parse(markMessageSchema, req.body, res);
    if (!body) return;
    const db = requireOpsDb();
    const [order] = await db.select({ id: orders.id }).from(orders).where(eq(orders.id, req.params.id)).limit(1);
    if (!order) return res.status(404).json({ error: "Order not found" });
    const by = req.staff?.name || req.staff?.email || "staff";
    // the first send counts; a second tap (WhatsApp, then email) keeps it
    await db.insert(orderMessages).values({ orderId: order.id, key, channel: body.channel, sentBy: by }).onConflictDoNothing();
    void audit(req, "message.sent", { type: "order", id: order.id }, { message: key, channel: body.channel });
    const [row] = await db.select().from(orderMessages).where(and(eq(orderMessages.orderId, order.id), eq(orderMessages.key, key))).limit(1);
    res.status(201).json({ sent: row ? { channel: row.channel, by: row.sentBy, at: row.sentAt } : null });
  }),
);

/** Undo: the message goes back to "to send". */
adminConsoleRouter.delete(
  "/api/admin/ops/orders/:id/messages/:key",
  asyncHandler(async (req, res) => {
    const key = keyOf(req.params.key);
    if (!key) return res.status(404).json({ error: "No such message" });
    await requireOpsDb().delete(orderMessages).where(and(eq(orderMessages.orderId, req.params.id), eq(orderMessages.key, key)));
    void audit(req, "message.unsent", { type: "order", id: req.params.id }, { message: key });
    res.json({ ok: true });
  }),
);

/** The owner's words for the three messages (Admin › Notifications › Customer messages). */
adminConsoleRouter.get(
  "/api/admin/ops/messages/templates",
  owner,
  asyncHandler(async (_req, res) => {
    res.json({ templates: await getTemplates(), defaults: DEFAULT_MESSAGES, labels: MESSAGE_LABEL });
  }),
);

adminConsoleRouter.put(
  "/api/admin/ops/messages/templates",
  owner,
  asyncHandler(async (req, res) => {
    const body = parse(messageTemplatesSchema, req.body, res);
    if (!body) return;
    await storage.setSetting(TEMPLATES_SETTING, body, req.staff?.userId ?? null);
    void audit(req, "messages.templates", { type: "setting", id: TEMPLATES_SETTING }, {});
    res.json({ templates: await getTemplates() });
  }),
);

/** The owner's message to the printer (Admin › Notifications › Customer messages › Message to printer). */
adminConsoleRouter.get(
  "/api/admin/ops/messages/printer",
  owner,
  asyncHandler(async (_req, res) => {
    res.json({ template: printerTemplateFrom(await storage.getSetting(PRINTER_TEMPLATE_SETTING)), default: DEFAULT_PRINTER_TEMPLATE });
  }),
);

adminConsoleRouter.put(
  "/api/admin/ops/messages/printer",
  owner,
  asyncHandler(async (req, res) => {
    const body = parse(printerTemplateSchema, req.body, res);
    if (!body) return;
    await storage.setSetting(PRINTER_TEMPLATE_SETTING, body.template, req.staff?.userId ?? null);
    void audit(req, "messages.printer", { type: "setting", id: PRINTER_TEMPLATE_SETTING }, {});
    res.json({ template: printerTemplateFrom(await storage.getSetting(PRINTER_TEMPLATE_SETTING)) });
  }),
);

/* ── print settings (owner, docs/adr/026) ──────────────────────── */

adminConsoleRouter.get(
  "/api/admin/ops/print-settings",
  owner,
  asyncHandler(async (_req, res) => {
    res.json(await getPrintSettings());
  }),
);

adminConsoleRouter.put(
  "/api/admin/ops/print-settings",
  owner,
  asyncHandler(async (req, res) => {
    const body = parse(printSettingsSchema, req.body, res);
    if (!body) return;
    const before = await getPrintSettings();
    await storage.setSetting(PRINT_SETTINGS_KEY, body, req.staff?.userId ?? null);
    void audit(req, "print.settings", { type: "setting", id: PRINT_SETTINGS_KEY }, { sheetDpi: `${before.sheetDpi} → ${body.sheetDpi}` });
    res.json(await getPrintSettings());
  }),
);

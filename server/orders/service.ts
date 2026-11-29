/**
 * Order service — creating orders, confirming payments, background sweeps.
 *
 * Route handlers stay thin; everything that decides money lives here.
 *
 * Creating an order (createOrder):
 *  1. idempotency: the client sends a key per checkout attempt; a second
 *     request with the same key (double-click, network retry) returns the
 *     FIRST order instead of making a second one
 *  2. price is re-quoted from shared/pricing.ts — the browser's total is
 *     never used
 *  3. the book document is frozen onto the order (what we print)
 *  4. a gateway session is opened for the exact total; if the gateway is
 *     down, the order stays pending without a session and a retry with the
 *     same key opens one
 *
 * Confirming a payment (confirmPayment) — the ONLY path to "paid":
 *  1. ask the gateway for the session's status (redirects are unsigned,
 *     webhooks can be lost — both just call this)
 *  2. require paid AND amount == order total AND currency PKR AND the
 *     gateway's order number (when present) == ours
 *  3. compare-and-set pending/expired → paid; only the winner of a race
 *     records the payment row and sends the confirmation email
 *
 * Bank transfer (2026-11-21, shared/payments.ts): an order can also be
 * placed with no gateway at all. It waits as pending_payment for
 * BANK_TRANSFER_WINDOW_DAYS while the customer transfers the money and sends
 * the screenshot on WhatsApp; an admin then marks it paid
 * (markBankTransferPaid), which is the same transition, email and print
 * render as a card payment. Which methods checkout offers is an owner switch
 * (getPaymentSettings).
 *
 * Sweeps ("orders.sweep" job): every 5 minutes, re-check pending orders
 * (catches payments whose webhook AND redirect were both lost) and expire
 * ones older than 24h. Scheduled through the job queue; transitions are
 * compare-and-set, so an overlapping run would be harmless anyway.
 */

import { formatOrderNumber, orderDay, ORDER_SERIAL_START } from "@shared/order-number";
import type { Order } from "@shared/schema";
import { coverPhotoIdOf, type BuilderDocument } from "@shared/document";
import { printedPageCount, quote } from "@shared/pricing";
import { LIVE_ORDER_STATUSES, PAYABLE, type CreateOrderBody, type OrderStatus } from "@shared/orders";
import { storage } from "../storage";
import { applyPromo, PromoError } from "./promo";
import { startPrintJob } from "../print/pipeline";
import { notifyOrder } from "../notify/outbox";
import { syncCommissionSoon } from "../affiliates/commissions";
import type { OrderCredit } from "../affiliates/attribution";
import { config } from "../config";
import { log } from "../logger";
import { register, schedule } from "../jobs";
import { paymentProvider } from "../payments";
import { emailProvider } from "../email";
import { bankTransferEmail } from "../email/templates";
import {
  BANK_DETAILS,
  BANK_TRANSFER_PROVIDER,
  BANK_TRANSFER_WINDOW_DAYS,
  DEFAULT_PAYMENT_SETTINGS,
  SUPPORT_WHATSAPP,
  paymentSettingsSchema,
  whatsappLink,
  type PaymentSettings,
} from "@shared/payments";

/** How long a customer has to pay before the order is expired. */
export const PAYMENT_WINDOW_MS = 24 * 60 * 60 * 1000;

export class OrderError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
  }
}

/* ── order numbers ─────────────────────────────────────────────── */

/**
 * TK-301126-100: the Pakistan date, then that day's count from 100
 * (shared/order-number.ts, docs/adr/029). The count is taken from the
 * database before the insert, so a retry after a clash takes a fresh one.
 */
async function newOrderNumber(now = new Date()): Promise<string> {
  const day = orderDay(now);
  return formatOrderNumber(day.label, await storage.nextOrderSerial(day.key, ORDER_SERIAL_START));
}

const isUniqueViolation = (e: unknown) => (e as { code?: string })?.code === "23505";

/* ── payment methods (owner switch) ────────────────────────────── */

/** What the owner has switched on (admin "Payment methods"); the default until then. */
export async function getPaymentSettings(): Promise<PaymentSettings> {
  const parsed = paymentSettingsSchema.safeParse(await storage.getSetting("payments"));
  return parsed.success ? parsed.data : DEFAULT_PAYMENT_SETTINGS;
}

/** The methods checkout can offer right now: card also needs a configured gateway. */
export async function availableMethods(): Promise<{ card: boolean; bankTransfer: boolean }> {
  const s = await getPaymentSettings();
  return { card: s.card && Boolean(paymentProvider), bankTransfer: s.bankTransfer };
}

export const isBankTransfer = (o: Pick<Order, "paymentProvider">) => o.paymentProvider === BANK_TRANSFER_PROVIDER;

/* ── checkout URLs ─────────────────────────────────────────────── */

/**
 * The order id goes in the PATH: Safepay appends `?tracker=…` to the
 * return URL without checking for an existing query string (observed in
 * the sandbox), which would corrupt a `?order=` parameter.
 */
function returnUrls(order: Order) {
  return {
    redirectUrl: `${config.appUrl}/api/payments/return/${order.id}`,
    cancelUrl: `${config.appUrl}/api/payments/cancel/${order.id}`,
  };
}

/** Fresh hosted-checkout URL for a payable order (opens a session if missing). */
export async function checkoutUrlFor(order: Order): Promise<{ order: Order; checkoutUrl: string }> {
  if (isBankTransfer(order)) throw new OrderError("This order is paid by bank transfer", 409, "BANK_TRANSFER");
  if (!paymentProvider) throw new OrderError("Payments are not available right now", 503, "PAYMENTS_DISABLED");
  if (!PAYABLE.includes(order.status as OrderStatus)) {
    throw new OrderError("This order can't be paid any more", 409, "NOT_PAYABLE");
  }
  let current = order;
  if (!current.providerRef) {
    const { providerRef } = await paymentProvider.createSession({
      orderNumber: current.orderNumber,
      amountMinor: current.totalMinor,
      currency: "PKR",
    });
    current = (await storage.updateOrder(current.id, { providerRef })) ?? current;
  }
  const checkoutUrl = await paymentProvider.checkoutUrl(current.providerRef!, returnUrls(current));
  return { order: current, checkoutUrl };
}

/* ── create ────────────────────────────────────────────────────── */

/**
 * Photo ids the book prints whose original isn't in the media store: everything
 * placed on a page, plus the cover photo (coverPhotoIdOf). Photos
 * sitting unused in the library don't hold an order up.
 */
export async function photosWithoutOriginals(projectId: string, doc: BuilderDocument): Promise<string[]> {
  const known = new Set(doc.photos.map((p) => p.id));
  const printed = new Set(doc.pages.flatMap((pg) => pg.slots.map((s) => s.photoId)).filter((id) => known.has(id)));
  const cover = coverPhotoIdOf(doc);
  if (cover) printed.add(cover);
  const rows = await storage.getUploadedPhotos(projectId);
  const ready = new Set(rows.filter((r) => r.originalUploadedAt).map((r) => r.id));
  return Array.from(printed).filter((id) => !ready.has(id));
}

export async function createOrder(
  user: { id: string; email: string; phone?: string | null },
  body: CreateOrderBody,
  /** the affiliate to credit (server/affiliates/attribution.ts), worked out by the route */
  credit: OrderCredit | null = null,
): Promise<{ order: Order; checkoutUrl: string | null }> {
  const methods = await availableMethods();
  const bank = body.method === "bank_transfer";
  if (bank ? !methods.bankTransfer : !methods.card) {
    throw new OrderError(bank ? "Bank transfer isn't available right now" : "Card payments aren't available right now", 503, "PAYMENTS_DISABLED");
  }

  // 1. idempotency
  const existing = await storage.getOrderByIdempotencyKey(user.id, body.idempotencyKey);
  if (existing) return isBankTransfer(existing) ? { order: existing, checkoutUrl: null } : checkoutUrlFor(existing);

  // one standing order per book, unless they asked for another copy (a Back
  // press after ordering used to land on the order form again)
  if (!body.again) {
    const mine = await storage.listOrdersForUser(user.id);
    const live = mine.find((o) => o.projectId === body.projectId && LIVE_ORDER_STATUSES.includes(o.status as OrderStatus));
    if (live) throw new OrderError(`You've already ordered this book (${live.orderNumber}).`, 409, "ALREADY_ORDERED");
  }

  // the book must actually be designed: title page + at least one photo page
  const doc = body.document;
  if (doc.pages.length < 2 || doc.photos.length === 0) {
    throw new OrderError("Finish designing your book before ordering", 400, "BOOK_INCOMPLETE");
  }
  // We print from the HD originals, so all of them must be here before money
  // changes hands. The client shows this first; this is the part that holds.
  const waiting = await photosWithoutOriginals(body.projectId, doc);
  if (waiting.length) {
    throw new OrderError(
      `${waiting.length} of your photos ${waiting.length === 1 ? "is" : "are"} still uploading. Your book will be ready to order once they finish.`,
      409,
      "PHOTOS_PENDING",
    );
  }

  // 2. authoritative price: from the saved book's page count and the address
  //    the customer submitted, never from a total sent by the browser
  const q = quote({ binding: body.binding, qty: body.qty, printedPages: printedPageCount(doc.pages), address: body.address });

  // 2b. a promo code comes off the book price (never delivery), checked here
  //     whatever the checkout showed (server/orders/promo.ts)
  let promo: Awaited<ReturnType<typeof applyPromo>> | null = null;
  if (body.promoCode?.trim()) {
    try {
      promo = await applyPromo(body.promoCode, user.id, q.subtotalMinor);
    } catch (err) {
      if (err instanceof PromoError) throw new OrderError(err.message, 400, "PROMO_INVALID");
      throw err;
    }
  }
  const discountMinor = promo?.discountMinor ?? 0;

  // 3. insert (retry on a clash; the unique index is the last word on numbers)
  let order: Order | undefined;
  for (let attempt = 0; attempt < 5 && !order; attempt++) {
    try {
      order = await storage.createOrder(
        {
          orderNumber: await newOrderNumber(),
          userId: user.id,
          projectId: body.projectId,
          status: "pending_payment",
          currency: q.currency,
          unitMinor: q.unitMinor,
          subtotalMinor: q.subtotalMinor,
          shippingMinor: q.shippingMinor,
          totalMinor: q.totalMinor - discountMinor,
          promoCode: promo?.promo.code ?? null,
          discountMinor,
          affiliateId: credit?.affiliateId ?? null,
          affiliateSource: credit?.source ?? null,
          priceListVersion: q.priceListVersion,
          binding: q.binding,
          finish: body.finish,
          qty: q.qty,
          pageCount: doc.pages.length,
          title: doc.title.trim() || "Untitled book",
          occasion: doc.occasion,
          themeKey: doc.themeId,
          documentSnapshot: doc,
          shippingAddress: body.address,
          contactEmail: user.email,
          // a gift goes to the recipient's address, but its updates go to the buyer
          contactPhone: body.gift?.phone ?? body.address.phone,
          contactName: body.gift?.name ?? body.address.fullName,
          isGift: Boolean(body.gift),
          // a bank transfer is real money wherever the live site runs
          paymentProvider: bank ? BANK_TRANSFER_PROVIDER : paymentProvider!.name,
          livemode: bank ? config.isProd : paymentProvider!.livemode,
          idempotencyKey: body.idempotencyKey,
          expiresAt: new Date(Date.now() + (bank ? BANK_TRANSFER_WINDOW_DAYS * 24 * 60 * 60 * 1000 : PAYMENT_WINDOW_MS)),
        },
        { kind: "created", actor: "user", toStatus: "pending_payment", note: null },
      );
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      // same idempotency key racing in from a second tab → return that one
      const raced = await storage.getOrderByIdempotencyKey(user.id, body.idempotencyKey);
      if (raced) return isBankTransfer(raced) ? { order: raced, checkoutUrl: null } : checkoutUrlFor(raced);
    }
  }
  if (!order) throw new OrderError("Could not create the order, please try again", 500, "ORDER_CREATE_FAILED");

  // remember the phone for next time (profile convenience, not required)
  if (!user.phone) void storage.updateUser(user.id, { phone: body.gift?.phone ?? body.address.phone }).catch(() => undefined);

  // 4a. bank transfer: no gateway; the customer gets the instructions by email too
  if (bank) {
    void sendBankTransferInstructions(order);
    return { order, checkoutUrl: null };
  }

  // 4b. gateway session + checkout URL
  try {
    return await checkoutUrlFor(order);
  } catch (err) {
    log.error({ err, orderId: order.id }, "[orders] gateway session failed");
    throw new OrderError("The payment page couldn't be opened. Please try again in a moment.", 502, "GATEWAY_UNAVAILABLE");
  }
}

/* ── confirm ───────────────────────────────────────────────────── */

export type ConfirmActor = "webhook" | "redirect" | "poll" | "reconcile";

/**
 * Ask the gateway whether this order is paid and, if so, mark it paid.
 * Safe to call any number of times from anywhere.
 */
export async function confirmPayment(orderId: string, actor: ConfirmActor, providerEventId?: string): Promise<Order | undefined> {
  const order = await storage.getOrder(orderId);
  if (!order || !order.providerRef || !paymentProvider) return order;
  if (order.status !== "pending_payment" && order.status !== "expired") return order;
  if (order.paymentProvider !== paymentProvider.name) return order; // config changed mid-flight

  const status = await paymentProvider.fetchStatus(order.providerRef);
  if (!status.paid) return order;

  const amountOk = status.amountMinor === order.totalMinor && (status.currency ?? "PKR") === order.currency;
  const numberOk = !status.orderNumber || status.orderNumber === order.orderNumber;
  if (!amountOk || !numberOk) {
    log.error(
      { orderId, expected: order.totalMinor, got: status.amountMinor, gotNumber: status.orderNumber },
      "[orders] PAYMENT MISMATCH — not marking paid",
    );
    await storage.addOrderEvent({
      orderId,
      kind: "amount_mismatch",
      actor,
      note: `Gateway reported ${status.amountMinor} ${status.currency} for ${status.orderNumber}; expected ${order.totalMinor} ${order.currency}`,
    });
    void notifyOrder("payment_mismatch", order, { reported: `${status.amountMinor ?? "?"} ${status.currency ?? ""} (${status.orderNumber ?? "no number"})` });
    return order;
  }

  const paid = await storage.transitionOrder(
    orderId,
    ["pending_payment", "expired"],
    "paid",
    { kind: "status", actor, note: `Payment confirmed with ${paymentProvider.name}` },
    { paidAt: new Date() },
  );
  if (!paid) return storage.getOrder(orderId); // someone else confirmed first

  await storage.recordPayment({
    orderId,
    provider: paymentProvider.name,
    providerRef: order.providerRef,
    // one row per captured session even if several confirmers race
    providerEventId: providerEventId ?? `${order.providerRef}:captured`,
    amountMinor: status.amountMinor!,
    currency: status.currency ?? "PKR",
    status: "succeeded",
    source: actor,
    raw: { state: status.state },
  });

  log.info({ orderId, orderNumber: order.orderNumber, actor, livemode: order.livemode }, "[orders] paid");
  // The customer's confirmation and the staff alert go through the outbox
  // (stored, retried, routed by Admin → Notifications).
  void notifyOrder("order_paid", paid);
  if (paid.affiliateId) syncCommissionSoon(paid.id);
  // Paid means it will be printed: start the print job now. It is a database
  // row, so the reconciler finishes it even if this process dies right here.
  void startPrintJob(paid.id).catch((err) => log.error({ err, orderId: paid.id }, "[orders] print job not started; the reconciler will"));
  return paid;
}

/**
 * An admin saw the transfer arrive: mark the bank transfer order paid. The
 * same compare-and-set transition as a card payment, so a double click is
 * one payment, one email and one print render.
 */
export async function markBankTransferPaid(orderId: string, adminId: string, reference?: string): Promise<Order> {
  const order = await storage.getOrder(orderId);
  if (!order) throw new OrderError("Order not found", 404, "NOT_FOUND");
  if (!isBankTransfer(order)) throw new OrderError("This order is paid by card; its payment is confirmed by the gateway", 409, "NOT_BANK_TRANSFER");
  if (order.status !== "pending_payment" && order.status !== "expired") {
    throw new OrderError(`This order is already ${order.status.replace(/_/g, " ")}`, 409, "NOT_PAYABLE");
  }
  const paid = await storage.transitionOrder(
    orderId,
    ["pending_payment", "expired"],
    "paid",
    { kind: "status", actor: "admin", note: `Bank transfer received${reference ? ` (ref ${reference})` : ""}` },
    { paidAt: new Date() },
  );
  if (!paid) throw new OrderError("The order changed meanwhile. Reload and try again.", 409, "CHANGED");
  await storage.recordPayment({
    orderId,
    provider: BANK_TRANSFER_PROVIDER,
    // the bank's reference when noted, else our order number (the column is required)
    providerRef: reference || order.orderNumber,
    providerEventId: `${orderId}:bank_transfer`,
    amountMinor: order.totalMinor,
    currency: order.currency,
    status: "succeeded",
    source: "admin",
    raw: { reference: reference ?? null, by: adminId },
  });
  log.info({ orderId, orderNumber: order.orderNumber, adminId }, "[orders] bank transfer marked paid");
  // same as a card payment: confirmation + staff alert via the outbox, then the print job
  void notifyOrder("order_paid", paid);
  if (paid.affiliateId) syncCommissionSoon(paid.id);
  void startPrintJob(paid.id).catch((err) => log.error({ err, orderId: paid.id }, "[orders] print job not started; the reconciler will"));
  return paid;
}

async function sendBankTransferInstructions(order: Order) {
  try {
    const tpl = bankTransferEmail({
      orderNumber: order.orderNumber,
      title: order.title,
      totalMinor: order.totalMinor,
      orderUrl: `${config.appUrl}/orders/${order.id}`,
      bank: BANK_DETAILS,
      whatsappDisplay: SUPPORT_WHATSAPP.display,
      whatsappUrl: whatsappLink(`Payment for order ${order.orderNumber}`),
      holdDays: BANK_TRANSFER_WINDOW_DAYS,
    });
    await emailProvider.send({ to: order.contactEmail, ...tpl, idempotencyKey: `order-bank-${order.id}` });
  } catch (err) {
    log.error({ err, orderId: order.id }, "[orders] bank transfer email failed");
  }
}

/* ── sweeps ────────────────────────────────────────────────────── */

let sweeping = false;

/** One pass: re-check pending orders, then expire the ones past their window. */
export async function sweepOrders(now = new Date()): Promise<{ checked: number; paid: number; expired: number }> {
  if (sweeping) return { checked: 0, paid: 0, expired: 0 };
  sweeping = true;
  let checked = 0,
    paid = 0,
    expired = 0;
  try {
    // give the customer 3 minutes on the payment page before polling
    const pending = await storage.listPendingOrders(new Date(now.getTime() - 3 * 60 * 1000), 100);
    for (const o of pending) {
      checked++;
      try {
        const after = await confirmPayment(o.id, "reconcile");
        if (after?.status === "paid") {
          paid++;
          continue;
        }
        if (o.expiresAt && o.expiresAt < now) {
          const ex = await storage.transitionOrder(o.id, ["pending_payment"], "expired", {
            kind: "status",
            actor: "system",
            note: isBankTransfer(o) ? `No bank transfer within ${BANK_TRANSFER_WINDOW_DAYS} days` : "No payment within 24 hours",
          });
          if (ex) expired++;
        }
      } catch (err) {
        log.warn({ err, orderId: o.id }, "[orders] sweep: status check failed");
      }
    }
  } finally {
    sweeping = false;
  }
  if (paid || expired) log.info({ checked, paid, expired }, "[orders] sweep");
  return { checked, paid, expired };
}

// Every 5 minutes through the job queue: with pg-boss, one server runs each
// tick even if several are up (it used to be a timer in every process).
register("orders.sweep", async () => void (await sweepOrders()), { retryLimit: 0, expireInSeconds: 4 * 60 });
schedule("orders.sweep", "*/5 * * * *", 5 * 60 * 1000);

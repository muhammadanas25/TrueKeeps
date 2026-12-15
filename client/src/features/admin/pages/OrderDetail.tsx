/**
 * Order page (canvas "Orders, cleaner" O3, approved 2026-11-30; before that
 * A4Order): what happens next, then everything about the order.
 *
 * Layout, after the owner's Shopify references:
 *  - header: the order number, its coloured status, its tags, arrows to the
 *    newer / older order, and "More actions" (rebuild the print file, copy
 *    the customer's link, mark refunded, cancel). The two that can't be
 *    undone live in the menu, away from the everyday buttons
 *  - "Next step" card first, under the number: a five-step progress bar
 *    (placed, paid, at printer, shipped, delivered) and the ONE button for the
 *    next move: Payment received (bank transfer), Mark sent to printer, Mark
 *    shipped (with courier and tracking right there), Mark delivered.
 *    Only the moves the order's rules allow (shared/orders.ts) are offered;
 *    "paid" is never set by hand except through Payment received
 *  - main column: the book and what was paid, the print files (only the
 *    printer's ZIP of JPEGs, the PDFs only for an old version without one;
 *    downloads named "Customer Name - 02 DEC 2026 - TK-021226-104.zip"),
 *    the customer messages, the timeline. The ZIP goes to the printer with
 *    "Send ZIP" then "Send message" (SendToPrinter.tsx, docs/adr/032), then
 *    "Mark sent to printer" moves the order on
 *  - side column: tags, the customer (Call / WhatsApp / Copy), where it
 *    ships (Copy / Maps, then courier and tracking), the affiliate
 */

import { createContext, useContext, useState } from "react";
import { WhatsAppIcon } from "@/components/WhatsAppIcon";
import { Link, useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ChevronDown, ChevronLeft, ChevronRight, Copy, Download, MapPin, Phone, RefreshCw } from "lucide-react";
import { TRANSITIONS, STATUS_LABEL, type OrderStatus } from "@shared/orders";
import { printFileName } from "@shared/order-number";
import { printerMessage } from "@shared/printer-message";
import { SendToPrinter } from "../SendToPrinter";
import { cleanTags, STARTER_TAGS } from "@shared/order-tags";
import { TCS_TRACKING } from "@shared/messages";
import { adminFetch, useAdminQuery, type OrderDetail, type PrintJob, type StaffMe } from "../api";
import { day, lookOf, money, printTone, waLink, when } from "../format";
import { ErrorNote, Loading, Pill, StatusPill, TagChip } from "../parts";
import { MessagesCard } from "../Messages";
import { PhotoRequestCard } from "../PhotoRequestCard";
import { CustomerCopyCard } from "../CustomerCopyCard";
import { isEditableStatus, isOpen, PHOTO_STATE_LABEL, type PhotoRequestState } from "@shared/photo-request";

const STEPS = ["Placed", "Paid", "At printer", "Shipped", "Delivered"] as const;
const STEP_OF: Partial<Record<OrderStatus, number>> = { pending_payment: 0, expired: 0, paid: 1, in_production: 2, shipped: 3, delivered: 4 };
const COURIERS = ["TCS", "Leopards", "PostEx", "M&P", "Trax"];

function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="oc-btn sm"
      onClick={() => {
        void navigator.clipboard?.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
    >
      <Copy size={14} aria-hidden /> {done ? "Copied" : label}
    </button>
  );
}

export function OrderDetailPage({ id, me }: { id: string; me: StaffMe }) {
  const qc = useQueryClient();
  const [, navigate] = useLocation();
  const q = useAdminQuery<OrderDetail>(["order", id], `/api/admin/ops/orders/${id}`, { refetchInterval: 30_000 });
  const [courier, setCourier] = useState<string | null>(null);
  const [tracking, setTracking] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [bankRef, setBankRef] = useState("");
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);

  if (q.error) return <ErrorNote error={q.error} />;
  if (!q.data) return <Loading />;
  const { order: o, printJobs, events, notifications, customer, book } = q.data;
  const a = o.shippingAddress;
  const status = o.status as OrderStatus;
  const look = lookOf(status);
  const job = printJobs[0];
  // asked for sharper photos and not answered yet: the order can't print (ADR 038)
  const waitingPhotos = Boolean(q.data.photos?.request && isOpen(q.data.photos.request.state));
  // what the hold is waiting for, and the way out, for the print file's buttons
  const asIs = () => void act(() => adminFetch(`/api/admin/ops/orders/${o.id}/photos/as-is`, { method: "POST", body: {} }), "Stopped waiting. The order can print as it is.");
  const photoHold = { label: PHOTO_STATE_LABEL[(q.data.photos?.request?.state ?? "waiting") as PhotoRequestState] ?? "Waiting for photos", asIs };
  const buyer = o.contactName ?? a.fullName;
  const addressText = [a.fullName, a.line1, a.line2, `${a.city}, ${a.province}${a.postalCode ? " " + a.postalCode : ""}`, a.phone, a.altPhone ? `Other number: ${a.altPhone}` : ""]
    .filter(Boolean)
    .join("\n");
  const c = courier ?? o.courier ?? "TCS";
  const t = tracking ?? o.trackingNumber ?? "";
  const moves = TRANSITIONS[status] ?? [];
  const bank = o.paymentProvider === "bank_transfer";

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ["order", id] });
    void qc.invalidateQueries({ queryKey: ["orders"] });
  };
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    setMsg(null);
    setMenu(false);
    try {
      await fn();
      setMsg({ tone: "ok", text: ok });
      await refresh();
    } catch (e) {
      setMsg({ tone: "bad", text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  const patch = (body: Record<string, unknown>, ok: string) => act(() => adminFetch(`/api/admin/orders/${o.id}`, { method: "PATCH", body }), ok);
  const move = (to: OrderStatus, ok: string) => patch({ status: to, courier: c, trackingNumber: t }, ok);
  const danger = (to: "cancelled" | "refunded") => {
    const label = to === "cancelled" ? "Cancel" : "Mark refunded";
    if (window.confirm(`${label} ${o.orderNumber}? The customer will be told. This can't be undone.`)) void move(to, to === "cancelled" ? "Order cancelled" : "Marked refunded");
  };
  /**
   * Owner only: delete the order for good (test orders, mostly). Typing the
   * order number is the confirmation; the server checks it again.
   */
  const remove = async () => {
    setMenu(false);
    const typed = window.prompt(
      `Delete ${o.orderNumber} for good?\n\nIts payments, print files list and timeline are removed too, and it can't be brought back. ` +
        `For a real customer's order, cancel or refund it instead.\n\nType ${o.orderNumber} to delete it:`,
    );
    if (typed === null) return;
    if (typed.trim().toUpperCase() !== o.orderNumber.toUpperCase()) {
      setMsg({ tone: "bad", text: `Not deleted: the number typed didn't match ${o.orderNumber}.` });
      return;
    }
    setBusy(true);
    try {
      await adminFetch(`/api/admin/ops/orders/${o.id}`, { method: "DELETE", body: { confirm: typed.trim() } });
      await qc.invalidateQueries({ queryKey: ["orders"] });
      navigate("/orders");
    } catch (e) {
      setMsg({ tone: "bad", text: (e as Error).message });
      setBusy(false);
    }
  };
  const rebuild = () => act(() => adminFetch(`/api/admin/orders/${o.id}/print-files/render`, { method: "POST", body: {} }), job ? "Rebuilding as a new version. The old one is kept." : "Building the print file. This page refreshes by itself.");
  const download = async (version: number, kind: string) => {
    try {
      const r = await adminFetch<{ url: string }>(`/api/admin/ops/orders/${o.id}/print/${version}/${kind}`);
      window.location.href = r.url;
    } catch (e) {
      setMsg({ tone: "bad", text: (e as Error).message });
    }
  };
  const saveTags = (tags: string[]) => act(() => adminFetch(`/api/admin/ops/orders/${o.id}/tags`, { method: "PUT", body: { tags } }), "Tags saved");

  const timeline = [
    ...events.map((e) => ({
      at: e.createdAt,
      what: e.toStatus ? `${STATUS_LABEL[e.toStatus as OrderStatus] ?? e.toStatus}` : e.kind === "note" || e.kind === "tag" ? e.note ?? "Note" : e.kind.replace(/_/g, " "),
      who: e.kind === "tag" ? "" : `${e.actor}${e.toStatus && e.note ? ` · ${e.note}` : ""}`,
      tone: e.kind === "amount_mismatch" ? "#9E1F3B" : e.toStatus ? lookOf(e.toStatus).dot : "#888F8E",
    })),
    ...(q.data.messages ?? [])
      .filter((m) => m.sent)
      .map((m) => ({
        at: m.sent!.at,
        what: `${m.label} message sent${m.sent!.channel === "whatsapp" ? " on WhatsApp" : m.sent!.channel === "email" ? " by email" : ""}`,
        who: m.sent!.by ?? "staff",
        tone: "#1C4D48",
      })),
    ...notifications.map((n) => ({
      at: n.createdAt,
      what: `${n.channel === "whatsapp" ? "WhatsApp" : "Email"} to ${n.audience === "customer" ? "customer" : n.recipient}: ${n.event.replace(/_/g, " ")}`,
      who: `${n.status}${n.error ? ` · ${n.error}` : ""}`,
      tone: n.status === "failed" ? "#9E1F3B" : "#595080",
    })),
  ].sort((x, y) => y.at.localeCompare(x.at));

  const nb = q.data.neighbours;
  return (
    <BlurrySpots.Provider value={q.data.printCheck?.blurry.length ?? 0}>
    <WaitingPhotos.Provider value={waitingPhotos}>
    <PhotoHold.Provider value={waitingPhotos ? photoHold : null}>
      <div className="oc-ohead">
        <Link href="/orders" className="oc-iconbtn" aria-label="Back to orders">
          <ArrowLeft size={18} aria-hidden />
        </Link>
        <h1>{o.orderNumber}</h1>
        <StatusPill status={status} big />
        {!o.livemode ? <Pill tone="warn">TEST order: never print</Pill> : null}
        {o.isGift ? <Pill tone="bad">GIFT: no price or invoice in the parcel</Pill> : null}
        {(o.tags ?? []).map((tg) => (
          <TagChip key={tg} tag={tg} />
        ))}
        <span className="spacer" />
        {nb?.newer ? (
          <Link href={`/orders/${nb.newer.id}`} className="oc-iconbtn" aria-label={`Newer order ${nb.newer.orderNumber}`} title={nb.newer.orderNumber}>
            <ChevronLeft size={18} aria-hidden />
          </Link>
        ) : (
          <span className="oc-iconbtn" aria-disabled="true" aria-label="No newer order">
            <ChevronLeft size={18} aria-hidden />
          </span>
        )}
        {nb?.older ? (
          <Link href={`/orders/${nb.older.id}`} className="oc-iconbtn" aria-label={`Older order ${nb.older.orderNumber}`} title={nb.older.orderNumber}>
            <ChevronRight size={18} aria-hidden />
          </Link>
        ) : (
          <span className="oc-iconbtn" aria-disabled="true" aria-label="No older order">
            <ChevronRight size={18} aria-hidden />
          </span>
        )}
        <div className="oc-menu" onKeyDown={(e) => e.key === "Escape" && setMenu(false)}>
          <button type="button" className="oc-btn" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>
            More actions <ChevronDown size={14} aria-hidden />
          </button>
          {menu ? (
            <div role="menu" aria-label="More actions">
              <button type="button" role="menuitem" disabled={busy || !["paid", "in_production", "shipped", "delivered"].includes(status)} onClick={() => void rebuild()}>
                {job ? `Rebuild print file (version ${job.version + 1})` : "Build print file now"}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  void navigator.clipboard?.writeText(`${window.location.origin}/orders/${o.id}`);
                  setMenu(false);
                  setMsg({ tone: "ok", text: "Customer's order link copied (they must be signed in to open it)" });
                }}
              >
                Copy the customer's order link
              </button>
              {moves.includes("refunded") ? (
                <button type="button" role="menuitem" className="danger" disabled={busy} onClick={() => danger("refunded")}>
                  Mark refunded…
                </button>
              ) : null}
              {moves.includes("cancelled") ? (
                <button type="button" role="menuitem" className="danger" disabled={busy} onClick={() => danger("cancelled")}>
                  Cancel order…
                </button>
              ) : null}
              {q.data.canSeeMoney ? (
                <button type="button" role="menuitem" className="danger" disabled={busy} onClick={() => void remove()}>
                  Delete order…
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
      <p className="oc-sub oc-osub">
        Placed {when(o.createdAt)} · {bank ? "bank transfer" : o.paymentProvider === "safepay" ? "card" : o.paymentProvider} · {money(o.totalMinor)}
        {waitingPhotos ? " · delivery date paused" : o.deliverBy ? ` · deliver by ${day(o.deliverBy)}` : ""}
      </p>

      {q.data.customerCopy ? (
        <CustomerCopyCard orderId={o.id} name={(buyer || "The customer").trim().split(/\s+/)[0]} copy={q.data.customerCopy} busy={busy} act={act} />
      ) : null}
      {q.data.printCheck ? (
        <PrintCheckCard
          check={q.data.printCheck}
          placedAt={o.createdAt}
          // once per order: after the customer answered (or staff printed as is), don't ask again
          canAsk={isEditableStatus(status) && !q.data.photos?.request}
          // edit the book now (e.g. staff already have the original), no message to the customer yet
          canEdit={isEditableStatus(status) && !waitingPhotos}
          onEdit={() =>
            void act(async () => {
              await adminFetch(`/api/admin/ops/orders/${o.id}/photos/edit`, { method: "POST", body: {} });
              navigate(`~/admin/edit/${o.id}`);
            }, "Opening the book")
          }
          busy={busy}
          onAsk={() => void act(() => adminFetch(`/api/admin/ops/orders/${o.id}/photos/ask`, { method: "POST", body: {} }), "Asked. The customer is emailed their link; WhatsApp it too from the Photos card.")}
        />
      ) : book.flagged ? (
        <p className="oc-note warn">
          {book.flagged} photo{book.flagged > 1 ? "s were" : " was"} flagged as likely to print soft, and the customer approved the book with {book.flagged > 1 ? "them" : "it"}. Under the refund policy that isn't a print fault.
        </p>
      ) : null}
      {q.data.photos ? (
        <PhotoRequestCard
          orderId={o.id}
          photos={q.data.photos}
          busy={busy}
          onAsIs={asIs}
          onSay={(tone, text) => setMsg({ tone, text })}
        />
      ) : null}
      {msg ? (
        <p className={`oc-note ${msg.tone}`} role="status">
          {msg.text}
        </p>
      ) : null}

      <div className="oc-cols">
        <div className="main">
          <NextStep
            o={o}
            buyer={buyer}
            template={q.data.printerTemplate}
            job={job}
            busy={busy}
            courier={c}
            tracking={t}
            setCourier={setCourier}
            setTracking={setTracking}
            bankRef={bankRef}
            setBankRef={setBankRef}
            onMove={move}
            onSaveTracking={() => void patch({ courier: c, trackingNumber: t }, "Courier and tracking saved")}
            onPaid={() => {
              if (window.confirm(`Mark ${o.orderNumber} as paid by bank transfer? Only once ${money(o.totalMinor)} is in the account.`))
                void act(() => adminFetch(`/api/admin/orders/${o.id}/mark-paid`, { method: "POST", body: bankRef.trim() ? { reference: bankRef.trim() } : {} }), "Marked paid. Confirmation sent and print file started.");
            }}
            onDownload={download}
            waitingPhotos={waitingPhotos}
          />

          <section className="oc-card" aria-labelledby="bk">
            <h2 id="bk">Book</h2>
            <div className="oc-row" style={{ flexWrap: "nowrap" }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <b style={{ color: "#2A1E5C" }}>"{o.title}"</b>
                <div className="oc-sub">
                  {o.binding} · {o.pageCount} pages · {o.finish}
                  {o.qty > 1 ? ` · ${o.qty} copies` : " · 1 copy"}
                </div>
              </div>
              <b style={{ color: "#2A1E5C" }}>{money(o.totalMinor)}</b>
            </div>
            <div className="oc-lines">
              {q.data.canSeeMoney ? (
                <>
                  <span>Books</span>
                  <span className="r">{money(o.subtotalMinor)}</span>
                  {o.discountMinor ? (
                    <>
                      <span>Promo {o.promoCode}</span>
                      <span className="r">−{money(o.discountMinor)}</span>
                    </>
                  ) : null}
                  <span>Shipping</span>
                  <span className="r">{o.shippingMinor ? money(o.shippingMinor) : "Free"}</span>
                </>
              ) : null}
              <b style={{ color: "#2A1E5C" }}>Total</b>
              <b className="r" style={{ color: "#2A1E5C" }}>
                {money(o.totalMinor)}
              </b>
              <span className="oc-small" style={{ gridColumn: "1 / -1" }}>
                {bank ? "Bank transfer" : o.paymentProvider === "safepay" ? "Card (Safepay)" : o.paymentProvider}
                {o.paidAt ? ` · paid ${when(o.paidAt)}` : " · not paid yet"}
                {o.providerRef ? ` · ref ${o.providerRef}` : ""}
              </span>
              {me.role === "admin" && q.data.payments.length
                ? q.data.payments.map((p) => (
                    <span key={p.id} className="oc-small" style={{ gridColumn: "1 / -1" }}>
                      {p.status} · {money(p.amountMinor)} · via {p.source} · {when(p.createdAt)}
                    </span>
                  ))
                : null}
            </div>
          </section>

          <PrintFiles o={o} buyer={buyer} template={q.data.printerTemplate} jobs={printJobs} busy={busy} onRebuild={() => void rebuild()} onDownload={download} />

          {q.data.messages?.length ? (
            <MessagesCard
              orderId={o.id}
              name={(a.fullName || "the customer").trim().split(/\s+/)[0]}
              contact={[a.phone || o.contactPhone, o.contactEmail].filter(Boolean).join(" · ")}
              messages={q.data.messages}
              onChanged={() => void qc.invalidateQueries({ queryKey: ["order", id] })}
            />
          ) : null}

          <section className="oc-card" aria-labelledby="tl">
            <h2 id="tl">Timeline</h2>
            <form
              className="oc-row"
              onSubmit={(e) => {
                e.preventDefault();
                if (note.trim()) void patch({ note: note.trim() }, "Note added").then(() => setNote(""));
              }}
            >
              <label className="oc-sr" htmlFor="note">
                Internal note
              </label>
              <input id="note" className="oc-input" style={{ flex: 1 }} placeholder="Leave a note for the team (customers never see it)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
              <button className="oc-btn dark sm" disabled={busy || !note.trim()}>
                Post
              </button>
            </form>
            <ol className="oc-tl">
              {timeline.map((x, i) => (
                <li key={i}>
                  <time className="oc-small">{when(x.at)}</time>
                  <span className="dot" style={{ background: x.tone }} />
                  <span style={{ display: "flex", flexDirection: "column" }}>
                    <b style={{ color: "#2A1E5C", fontWeight: 600 }}>{x.what}</b>
                    {x.who ? <span className="oc-small">{x.who}</span> : null}
                  </span>
                </li>
              ))}
            </ol>
          </section>
        </div>

        <div className="side">
          <TagsCard tags={o.tags ?? []} known={q.data.knownTags ?? []} busy={busy} onSave={(tags) => void saveTags(tags)} />

          <section className="oc-card" aria-labelledby="cu">
            <h2 id="cu">Customer</h2>
            <div>
              <b style={{ fontSize: 16, color: "#2A1E5C" }}>{buyer}</b>
              <div className="oc-sub">
                {customer.orders > 1 ? `${customer.orders} orders` : "First order"}
                {customer.spentMinor !== null ? ` · ${money(customer.spentMinor)} paid in total` : ""}
                {customer.since ? ` · since ${day(customer.since)}` : ""}
              </div>
            </div>
            <b style={{ fontSize: 17, color: "#2A1E5C", letterSpacing: "0.02em" }}>{o.contactPhone}</b>
            <div className="oc-row">
              <a className="oc-btn dark sm" href={`tel:${o.contactPhone}`}>
                <Phone size={14} aria-hidden /> Call
              </a>
              <a className="oc-btn sm" href={waLink(o.contactPhone)} target="_blank" rel="noreferrer">
                <WhatsAppIcon size={14} /> WhatsApp
              </a>
              <CopyButton text={o.contactPhone} label="Copy" />
            </div>
            <a href={`mailto:${o.contactEmail}`} className="oc-small" style={{ overflowWrap: "anywhere" }}>
              {o.contactEmail}
            </a>
          </section>

          <section className="oc-card" aria-labelledby="sh">
            <h2 id="sh">{o.isGift ? "Ship to (a gift: no price or invoice in the parcel)" : "Ship to"}</h2>
            <address style={{ fontStyle: "normal", fontSize: 15, lineHeight: "22px", color: "#2A1E5C", whiteSpace: "pre-line" }}>{addressText}</address>
            <div className="oc-row">
              <CopyButton text={addressText} label="Copy address" />
              <a className="oc-btn sm" target="_blank" rel="noreferrer" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([a.line1, a.line2, a.city, "Pakistan"].filter(Boolean).join(", "))}`}>
                <MapPin size={14} aria-hidden /> Open in Maps
              </a>
            </div>
            {o.courier || o.trackingNumber ? (
              <div className="oc-small" style={{ color: "#2A1E5C" }}>
                <b>{o.courier || "Courier"}</b> · {o.trackingNumber || "no tracking yet"}
                {/tcs/i.test(o.courier ?? "") && o.trackingNumber ? (
                  <>
                    {" "}
                    ·{" "}
                    <a href={TCS_TRACKING} target="_blank" rel="noreferrer">
                      Track on TCS
                    </a>
                  </>
                ) : null}
              </div>
            ) : (
              <p className="oc-small" style={{ margin: 0 }}>
                Courier and tracking are added when it ships.
              </p>
            )}
          </section>

          {q.data.affiliate ? <AffiliateCard orderId={o.id} info={q.data.affiliate} onChanged={() => void qc.invalidateQueries({ queryKey: ["order", o.id] })} /> : null}
        </div>
      </div>
    </PhotoHold.Provider>
    </WaitingPhotos.Provider>
    </BlurrySpots.Provider>
  );
}

/** The order waits for the customer's sharper photos: no "Send ZIP" anywhere (ADR 038). */
const WaitingPhotos = createContext(false);

/**
 * While the order waits (WaitingPhotos): what for, in staff words, and "Print
 * as is" (owner, 2026-12-11: after a rebuild the printer buttons seemed to
 * disappear; they are held, and now say so and offer the way out).
 */
const PhotoHold = createContext<{ label: string; asIs: () => void } | null>(null);

/** How many spots of this order will print blurry: "Send ZIP" asks once when there are any. */
const BlurrySpots = createContext(0);

/** "1,280 x 853" */
const px = (n: number) => n.toLocaleString("en-US");
/** "12 x 12 in", "5.2 x 9 in" */
const inch = (n: number) => String(Math.round(n * 10) / 10);

/**
 * Print check (ADR 036): the spots that will print blurry, measured with the
 * same rule the customer saw on step 6, and how many others are fine.
 */
function PrintCheckCard({
  check,
  placedAt,
  canAsk,
  canEdit,
  busy,
  onAsk,
  onEdit,
}: {
  /** staff may open the book in the editor and send an update for approval */
  canEdit: boolean;
  onEdit: () => void;
  check: NonNullable<OrderDetail["printCheck"]>;
  placedAt: string;
  /** a paid order not already waiting for photos */
  canAsk: boolean;
  busy: boolean;
  onAsk: () => void;
}) {
  const n = check.blurry.length;
  const editBtn = canEdit ? (
    <button type="button" className="oc-btn" disabled={busy} onClick={onEdit} title="Open the book, put in better photos or change pages, then send it to the customer to approve. Nothing is sent until then.">
      Edit book
    </button>
  ) : null;
  if (!n) {
    return check.fine || editBtn ? (
      <div className="oc-row">
        {check.fine ? <span className="oc-small">Print check: all {check.fine} photo spots print sharp.</span> : null}
        {editBtn}
      </div>
    ) : null;
  }
  return (
    <section className="oc-card" aria-labelledby="pc">
      <div className="oc-card-head">
        <h2 id="pc">Print check</h2>
        <Pill tone="warn">{n} blurry</Pill>
      </div>
      <p className="oc-sub">
        Measured from the customer's photos at their printed size.{" "}
        {check.warned ? `The customer saw these warnings and approved on ${when(placedAt)}.` : `Ordered on ${when(placedAt)}, before the album listed these spots to the customer.`}
      </p>
      <div className="oc-table-wrap">
        <table className="oc-table">
          <thead>
            <tr>
              <th>Spot</th>
              <th>Printed size</th>
              <th>Photo</th>
              <th>DPI</th>
              <th>Result</th>
            </tr>
          </thead>
          <tbody>
            {check.blurry.map((r, i) => (
              <tr key={i}>
                <td>{r.spot}</td>
                <td>
                  {inch(r.inches.w)} x {inch(r.inches.h)} in
                </td>
                <td>{r.px ? `${px(r.px.w)} x ${px(r.px.h)}` : "unknown"}</td>
                <td>{r.dpi}</td>
                <td>
                  <Pill tone="bad">Blurry</Pill>
                </td>
              </tr>
            ))}
            {check.fine ? (
              <tr>
                <td>
                  {check.fine} other spot{check.fine > 1 ? "s" : ""}
                </td>
                <td />
                <td />
                <td>OK</td>
                <td>
                  <Pill tone="ok">Fine</Pill>
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      {canAsk || editBtn ? (
        <div className="oc-row">
          {canAsk ? (
          <button
            type="button"
            className="oc-btn primary"
            disabled={busy}
            onClick={() => window.confirm(`Ask the customer for sharper copies of ${n} photo${n > 1 ? "s" : ""}? The order waits and won't print until they answer.`) && onAsk()}
          >
            Ask for sharper photos
          </button>
          ) : null}
          {editBtn}
        </div>
      ) : null}
    </section>
  );
}

/** The progress bar and the one button for what happens next. */
function NextStep(p: {
  o: OrderDetail["order"];
  buyer: string;
  /** the owner's printer message template */
  template: string;
  job: PrintJob | undefined;
  busy: boolean;
  courier: string;
  tracking: string;
  setCourier: (v: string) => void;
  setTracking: (v: string) => void;
  bankRef: string;
  setBankRef: (v: string) => void;
  onMove: (to: OrderStatus, ok: string) => void;
  onSaveTracking: () => void;
  onPaid: () => void;
  onDownload: (version: number, kind: string) => void;
  /** waiting for the customer's sharper photos: nothing to send yet (ADR 038) */
  waitingPhotos: boolean;
}) {
  const { o, job, busy } = p;
  const status = o.status as OrderStatus;
  const step = STEP_OF[status];
  const closed = step === undefined;
  const bank = o.paymentProvider === "bank_transfer";
  const zip = job?.state === "checked" ? job.files?.find((f) => f.kind === "jpegs") : undefined;
  const fileLine = !job
    ? "The print file starts within 10 minutes of payment."
    : job.state === "checked"
      ? `The print file is checked${zip?.sheets ? `: ${zip.sheets} sheet${zip.sheets > 1 ? "s" : ""} and ${zip.coversTogether === false ? "the two covers" : "the Top and Back"}, ${zip.dpi ?? 300} dpi` : ""}. Send the ZIP, then the message, then mark it sent.`
      : job.state === "failed"
        ? "The print file failed. Rebuild it from More actions before sending."
        : "The print file is being built. This page refreshes by itself.";

  let title = "";
  let text: string = "";
  let body: JSX.Element | null = null;
  if (status === "pending_payment" || status === "expired") {
    if (bank) {
      title = status === "expired" ? "The transfer window ended, still unpaid" : "Waiting for the bank transfer";
      text = `Check the account for ${money(o.totalMinor)}, then confirm. The customer is emailed and the print file starts.`;
      body = (
        <div className="oc-row" style={{ alignItems: "flex-end" }}>
          <label className="oc-field" style={{ flex: "1 1 220px" }}>
            Bank reference (optional)
            <input value={p.bankRef} onChange={(e) => p.setBankRef(e.target.value)} maxLength={80} />
          </label>
          <button className="oc-btn primary lg" disabled={busy} onClick={p.onPaid}>
            Payment received
          </button>
        </div>
      );
    } else {
      title = status === "expired" ? "The card payment never came" : "Waiting for the card payment";
      text = "Safepay confirms the payment by itself. Nothing to do yet.";
    }
  } else if (status === "paid" && p.waitingPhotos) {
    title = "Waiting for photos";
    text = "We asked the customer for sharper photos. This order doesn't print until they answer, or you choose Print as is on the Photos card.";
  } else if (status === "paid") {
    title = "Next: send it to the printer";
    text = fileLine;
    body = (
      <div className="oc-row">
        {zip && job ? <PrinterButtons o={o} buyer={p.buyer} template={p.template} sheets={zip.sheets} version={job.version} onDownload={() => p.onDownload(job.version, "jpegs")} /> : null}
        <button className="oc-btn primary lg" disabled={busy || !o.livemode} title={!o.livemode ? "A test order must not be printed" : undefined} onClick={() => p.onMove("in_production", "Sent to the printer")}>
          Mark sent to printer
        </button>
      </div>
    );
  } else if (status === "in_production") {
    title = "Next: mark it shipped";
    text = "Add the courier and tracking number. The customer is told it has shipped, with the tracking link.";
    body = (
      <>
        <div className="oc-row" style={{ alignItems: "flex-end" }}>
          <label className="oc-field">
            Courier
            <input list="couriers" value={p.courier} onChange={(e) => p.setCourier(e.target.value)} maxLength={40} style={{ width: 160 }} />
            <datalist id="couriers">
              {COURIERS.map((x) => (
                <option key={x} value={x} />
              ))}
            </datalist>
          </label>
          <label className="oc-field" style={{ flex: "1 1 220px" }}>
            Tracking number
            <input value={p.tracking} onChange={(e) => p.setTracking(e.target.value)} maxLength={80} />
          </label>
        </div>
        <div className="oc-row">
          <button className="oc-btn primary lg" disabled={busy || !p.tracking.trim()} title={!p.tracking.trim() ? "Add the tracking number first" : undefined} onClick={() => p.onMove("shipped", "Marked shipped. The customer is told.")}>
            Mark shipped
          </button>
          <button className="oc-btn" disabled={busy} onClick={p.onSaveTracking}>
            Save without shipping
          </button>
        </div>
      </>
    );
  } else if (status === "shipped") {
    title = "Next: mark it delivered";
    text = `${o.courier || "Courier"} ${o.trackingNumber ?? ""}. Mark it delivered once the courier confirms.`;
    body = (
      <div className="oc-row">
        <button className="oc-btn primary lg" disabled={busy} onClick={() => p.onMove("delivered", "Marked delivered")}>
          Mark delivered
        </button>
        {/tcs/i.test(o.courier ?? "") ? (
          <a className="oc-btn lg" href={TCS_TRACKING} target="_blank" rel="noreferrer">
            Track on TCS
          </a>
        ) : null}
      </div>
    );
  } else if (status === "delivered") {
    title = "Delivered";
    text = "All done. The review request becomes ready to send 3 days after delivery.";
  } else {
    title = `This order is ${lookOf(status).label.toLowerCase()}`;
    text = "Nothing more to do.";
  }

  return (
    <section className="oc-card oc-next" aria-labelledby="nx">
      <ol className="oc-steps" aria-label="Progress">
        {STEPS.map((s, i) => {
          const done = !closed && i <= step!;
          return (
            <li key={s} className={done ? (i === step ? "now" : "done") : ""} aria-current={!closed && i === step ? "step" : undefined}>
              {/* the steps done so far take the order's current colour */}
              <span className="bar" style={done ? { background: lookOf(status).dot } : undefined} />
              {s}
            </li>
          );
        })}
      </ol>
      <h2 id="nx">{title}</h2>
      <p className="oc-sub" style={{ margin: "-6px 0 0" }}>
        {text}
      </p>
      {body}
      {o.deliverBy && !closed && step! < 4 && !p.waitingPhotos ? <p className="oc-small" style={{ margin: 0 }}>Promised by {day(o.deliverBy)}.</p> : null}
    </section>
  );
}

/** "Send ZIP" and "Send message" for this order (SendToPrinter.tsx), with its file name and printer message. */
function PrinterButtons({ o, buyer, template, sheets, version, onDownload, size }: { o: OrderDetail["order"]; buyer: string; template: string; sheets?: number; version: number; onDownload: () => void; size?: "lg" | "sm" }) {
  const order = { customer: buyer, orderNumber: o.orderNumber, placedAt: o.createdAt };
  const blurry = useContext(BlurrySpots);
  const hold = useContext(PhotoHold);
  if (useContext(WaitingPhotos)) {
    return (
      <span className="oc-row" style={{ gap: 8, alignItems: "center" }}>
        <span className="oc-small">On hold: {hold?.label.toLowerCase() ?? "waiting for photos"} (see Photos above). Nothing goes to the printer until then.</span>
        {hold ? (
          <button
            type="button"
            className="oc-btn sm"
            onClick={() => window.confirm("Stop waiting and print with the photos as they are? This is noted on the order.") && hold.asIs()}
          >
            Print as is…
          </button>
        ) : null}
      </span>
    );
  }
  return (
    <SendToPrinter
      orderId={o.id}
      version={version}
      fileName={printFileName({ ...order, kind: "jpegs", version, ext: ".zip" })}
      message={printerMessage({ ...order, finish: o.finish, pageCount: o.pageCount, sheets, qty: o.qty, binding: o.binding }, template)}
      onDownload={onDownload}
      size={size}
      blurry={blurry}
    />
  );
}

/** The print files of the latest version, downloads named for the customer. */
function PrintFiles({ o, buyer, template, jobs, busy, onRebuild, onDownload }: { o: OrderDetail["order"]; buyer: string; template: string; jobs: PrintJob[]; busy: boolean; onRebuild: () => void; onDownload: (v: number, k: string) => void }) {
  const job = jobs[0];
  const status = o.status as OrderStatus;
  const [pr, prTone] = printTone(job?.state, job?.problems?.length ?? 0);
  return (
    <section className="oc-card" aria-labelledby="pf">
      <div className="oc-card-head">
        <h2 id="pf">Print file</h2>
        <Pill tone={prTone}>{pr}</Pill>
        {job ? <span className="oc-small">version {job.version}</span> : null}
      </div>
      {!job ? (
        ["paid", "in_production", "shipped", "delivered"].includes(status) ? (
          <div className="oc-row">
            <span className="oc-sub" style={{ flex: "1 1 240px" }}>
              Not built yet. The safety check starts it within 10 minutes, or start it now.
            </span>
            <button className="oc-btn primary sm" disabled={busy} onClick={onRebuild}>
              <RefreshCw size={14} aria-hidden /> Build print file now
            </button>
          </div>
        ) : (
          <p className="oc-sub">Made once the order is paid.</p>
        )
      ) : (
        <>
          {job.state === "failed" ? <p className="oc-note bad">Failed after {job.attempts} tries: {job.lastError}</p> : null}
          {job.state !== "checked" && job.state !== "failed" ? <p className="oc-sub">Working on it (try {job.attempts}). This page refreshes by itself.</p> : null}
          {/* Only the printer's ZIP of JPEGs (owner, 2026-11-30: "remove the pdf from
              order admin page"). The two PDFs are still made, because the JPEGs are
              rendered from them; they show only for an old version that has no ZIP. */}
          {(job.files ?? []).filter((f, _i, all) => f.kind === "jpegs" || !all.some((x) => x.kind === "jpegs")).map((f) => (
            <div key={f.kind} className="oc-row" style={{ padding: 12, border: "1px solid #DEE2E1", borderRadius: 10 }}>
              <div style={{ flex: "1 1 240px", minWidth: 0 }}>
                <b style={{ color: "#2A1E5C", overflowWrap: "anywhere" }}>
                  {printFileName({ customer: buyer, orderNumber: o.orderNumber, placedAt: o.createdAt, kind: f.kind, version: job.version, ext: f.key.slice(f.key.lastIndexOf(".")) })}
                </b>
                <div className="oc-small">
                  {f.kind === "jpegs"
                    ? f.sheets
                      ? `Sheets for the printer: ${f.sheets} sheet${f.sheets > 1 ? "s" : ""} (two pages side by side) + ${f.coversTogether === false ? "front cover, spine and back cover" : "Top and Back (back, spine, front)"} · ${f.dpi ?? 300} dpi`
                      : `${f.pages} JPEGs: front cover, every page by sheet, back cover · 300 dpi (made before sheets)`
                    : f.kind === "cover"
                      ? `${f.pages} page${f.pages > 1 ? "s" : ""}${f.pages > 1 ? ": front, back" : ""}`
                      : `${f.pages} page${f.pages > 1 ? "s" : ""}`}{" "}
                  · {(f.bytes / 1e6).toFixed(1)} MB · {f.backupKey ? "2 copies" : "1 copy"}
                </div>
                <div className="oc-mono" title={f.sha256} style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
                  sha256 {f.sha256.slice(0, 12)}…{f.sha256.slice(-6)}
                </div>
              </div>
              <div className="oc-row">
                {f.kind === "jpegs" ? <PrinterButtons o={o} buyer={buyer} template={template} sheets={f.sheets} version={job.version} onDownload={() => onDownload(job.version, f.kind)} size="sm" /> : null}
                <button className="oc-btn sm" onClick={() => onDownload(job.version, f.kind)}>
                  <Download size={14} aria-hidden /> Download
                </button>
              </div>
            </div>
          ))}
          {job.problems?.length ? (
            <div className="oc-note warn">
              {job.problems.map((x, i) => (
                <div key={i}>
                  {x.page >= 0 ? `Page ${x.page + 1}, slot ${x.slot + 1}: ` : ""}
                  {x.reason}
                </div>
              ))}
            </div>
          ) : null}
          {jobs.length > 1 ? <span className="oc-small">{jobs.length - 1} older version(s) kept. Rebuild from More actions.</span> : null}
        </>
      )}
    </section>
  );
}

/** The order's staff tags: remove with ×, add by typing or from the ones the team uses. */
function TagsCard({ tags, known, busy, onSave }: { tags: string[]; known: string[]; busy: boolean; onSave: (tags: string[]) => void }) {
  const [draft, setDraft] = useState("");
  const suggestions = Array.from(new Set([...known, ...STARTER_TAGS])).filter((t) => !tags.includes(t)).slice(0, 8);
  const add = (t: string) => {
    const next = cleanTags([...tags, t]);
    if (next.length !== tags.length) onSave(next);
    setDraft("");
  };
  return (
    <section className="oc-card" aria-labelledby="tg">
      <h2 id="tg">Tags</h2>
      {tags.length ? (
        <div>
          {tags.map((t) => (
            <TagChip key={t} tag={t} onRemove={busy ? undefined : () => onSave(tags.filter((x) => x !== t))} />
          ))}
        </div>
      ) : (
        <p className="oc-small" style={{ margin: 0 }}>
          No tags yet.
        </p>
      )}
      <form
        className="oc-row"
        style={{ flexWrap: "nowrap" }}
        onSubmit={(e) => {
          e.preventDefault();
          if (draft.trim()) add(draft);
        }}
      >
        <label className="oc-sr" htmlFor="new-tag">
          New tag
        </label>
        <input id="new-tag" className="oc-input" style={{ flex: 1, minHeight: 40 }} placeholder="Add a tag" value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={24} />
        <button className="oc-btn sm" disabled={busy || !draft.trim()}>
          Add
        </button>
      </form>
      {suggestions.length ? (
        <div className="oc-row oc-small" style={{ gap: 6 }}>
          Used before:
          {suggestions.map((s) => (
            <button key={s} type="button" className="oc-btn sm" style={{ minHeight: 30, borderStyle: "dashed", fontWeight: 600 }} disabled={busy} onClick={() => add(s)}>
              + {s}
            </button>
          ))}
        </div>
      ) : null}
      <p className="oc-small" style={{ margin: 0 }}>
        Only the team sees tags.
      </p>
    </section>
  );
}

/** Who is credited with this order, the commission, and changing it by hand. */
function AffiliateCard({ orderId, info, onChanged }: { orderId: string; info: NonNullable<OrderDetail["affiliate"]>; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const picker = useAdminQuery<Array<{ id: string; name: string; code: string; active: boolean }>>(["admin", "affiliates-picker"], editing ? "/api/admin/affiliates-picker" : null);
  const [pick, setPick] = useState(info.affiliate?.id ?? "");
  const [note, setNote] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await adminFetch(`/api/admin/orders/${orderId}/affiliate`, { method: "PUT", body: { affiliateId: pick || null, note: note.trim() || undefined } });
      setEditing(false);
      onChanged();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="oc-card" aria-labelledby="af">
      <div className="oc-card-head">
        <h2 id="af">Affiliate</h2>
        {!editing ? (
          <button className="oc-btn sm" onClick={() => setEditing(true)}>
            {info.affiliate ? "Change" : "Add"}
          </button>
        ) : null}
      </div>
      {info.affiliate ? (
        <div className="oc-small">
          <Link href={`/affiliates/${info.affiliate.id}`}>
            <b>{info.affiliate.name}</b>
          </Link>{" "}
          · ?ref={info.affiliate.code} · {info.affiliate.commission}
        </div>
      ) : (
        <div className="oc-small">No affiliate link was used for this order.</div>
      )}
      {info.lines.map((l, i) => (
        <div className="oc-small" key={i}>
          {l.kind === "clawback" ? "Taken back" : "Commission"} {money(l.amount)} · {l.affiliate} · {l.state}
        </div>
      ))}
      {editing ? (
        <div style={{ display: "grid", gap: 10, marginTop: 8 }}>
          <label className="oc-field">
            Credit this order to
            <select value={pick} onChange={(e) => setPick(e.target.value)}>
              <option value="">No affiliate</option>
              {(picker.data ?? []).map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} (?ref={a.code}){a.active ? "" : ", paused"}
                </option>
              ))}
            </select>
          </label>
          <label className="oc-field">
            Why <span className="oc-small">(kept in the log)</span>
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Customer said Mahnoor sent them" maxLength={300} />
          </label>
          <div className="oc-row">
            <button className="oc-btn primary sm" disabled={busy} onClick={() => void save()}>
              Save
            </button>
            <button className="oc-btn sm" onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
          {err ? <p className="oc-note bad">{err}</p> : null}
        </div>
      ) : null}
    </section>
  );
}

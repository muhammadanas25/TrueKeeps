/**
 * Orders: every order at a glance (canvas "Orders, cleaner" O1/O2, approved
 * 2026-11-30, after the owner's Shopify references).
 *
 * What changed from the exception-first list (A4Orders):
 *  - opens on All, newest first, one line per order, 50 a page
 *  - each row is shaded in its status colour and carries a coloured status
 *    pill (format.ts STATUS_LOOK: red unpaid, yellow paid, orange at printer,
 *    blue shipped, green delivered, grey and crossed out when closed)
 *  - a "Today at a glance" strip on top: what came in, what waits on whom
 *  - staff tags: a Tags column, a Tag filter, and add/remove on many orders
 *  - City and Date filters next to the search
 *  - on a phone the rows become cards with the same colours
 *
 * Kept: search by order number, name, email, city or any 4+ digits of the
 * phone; tick rows to send paid orders to the printer together.
 *
 * Export CSV (Owner): a small menu with From and To dates, both included,
 * in Pakistan days (owner, 2026-12-10: "select custom dates then print
 * order csv"); quick picks for the last 7, 30 and 90 days.
 */

import { useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { Download, Search, X } from "lucide-react";
import { DEFAULT_EXPORT_DAYS, exportRange, pktDay } from "@shared/export-range";
import { adminFetch, useAdminQuery, type OrderList, type OrderRow, type StaffMe, type TodayStrip } from "../api";
import { ago, day, lookOf, money, placed } from "../format";
import { ErrorNote, Loading, StatusPill, TagChip } from "../parts";

const VIEWS = [
  ["all", "All", null],
  ["action", "Needs action", "#CA3A58"],
  ["unpaid", "Awaiting payment", lookOf("pending_payment").dot],
  ["paid", "Paid, to print", lookOf("paid").dot],
  ["printer", "At printer", lookOf("in_production").dot],
  ["shipped", "Shipped", lookOf("shipped").dot],
  ["delivered", "Delivered", lookOf("delivered").dot],
  ["closed", "Cancelled", lookOf("cancelled").dot],
] as const;
type View = (typeof VIEWS)[number][0];
type Period = "" | "today" | "7d" | "30d";

/** "5 Dec", "5 Dec · late", "once paid" or "—" for a closed order. */
function deliverText(r: OrderRow): { text: string; late: boolean } {
  if (lookOf(r.status).closed) return { text: "—", late: false };
  if (!r.deliverBy) return { text: "once paid", late: false };
  const late = ["paid", "in_production"].includes(r.status) && new Date(r.deliverBy).getTime() < Date.now() + 86400_000;
  return { text: `${day(r.deliverBy)}${late ? " · late" : ""}`, late };
}

const payLabel = (p: string) => (p === "bank_transfer" ? "Bank" : p === "safepay" ? "Card" : p);
/** "hardcover · 13 pages" → "Hardcover · 13 pp", so the row fits with its tags on a laptop. */
const shortBook = (b: string) => b.replace(/^\w/, (c) => c.toUpperCase()).replace(/ pages\b/, " pp");

export function OrdersPage({ me }: { me: StaffMe }) {
  const [view, setView] = useState<View>("all");
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  const [tag, setTag] = useState("");
  const [city, setCity] = useState("");
  const [period, setPeriod] = useState<Period>("");
  const [page, setPage] = useState(1);
  const [test, setTest] = useState(false);
  const [sel, setSel] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "info" | "bad"; text: string } | null>(null);
  const [newTag, setNewTag] = useState("");
  const qc = useQueryClient();
  const [, go] = useLocation();

  useEffect(() => {
    const t = setTimeout(() => {
      setQ(typed.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [typed]);

  const params = new URLSearchParams({ view, page: String(page) });
  if (q) params.set("q", q);
  if (tag) params.set("tag", tag);
  if (city) params.set("city", city);
  if (period) params.set("period", period);
  if (test) params.set("test", "1");
  const list = useAdminQuery<OrderList>(["orders", params.toString()], `/api/admin/ops/orders?${params}`);
  const rows = list.data?.rows ?? [];
  const chosen = useMemo(() => rows.filter((r) => sel[r.id]), [rows, sel]);
  const chosenTags = useMemo(() => Array.from(new Set(chosen.flatMap((r) => r.tags))), [chosen]);
  const pages = list.data ? Math.max(1, Math.ceil(list.data.total / list.data.pageSize)) : 1;
  const filtered = Boolean(q || tag || city || period);
  const allTicked = rows.length > 0 && rows.every((r) => sel[r.id]);

  const refresh = () => void qc.invalidateQueries({ queryKey: ["orders"] });
  const pick = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setPage(1);
    setSel({});
  };

  /** Move each ticked order one step; orders the move doesn't fit are listed back. */
  const bulkMove = async (status: "in_production" | "delivered", from: string, label: string) => {
    setBusy(true);
    setMsg(null);
    let ok = 0;
    const skipped: string[] = [];
    for (const r of chosen) {
      if (r.status !== from) {
        skipped.push(r.orderNumber);
        continue;
      }
      try {
        await adminFetch(`/api/admin/orders/${r.id}`, { method: "PATCH", body: { status, note: `${label} (several at once)` } });
        ok++;
      } catch (e) {
        skipped.push(`${r.orderNumber} (${(e as Error).message})`);
      }
    }
    setBusy(false);
    setSel({});
    setMsg({ tone: skipped.length ? "bad" : "info", text: `${label}: ${ok} done.${skipped.length ? ` Not changed: ${skipped.join(", ")}.` : ""}` });
    refresh();
  };

  const bulkTags = async (body: { add?: string[]; remove?: string[] }, done: string) => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await adminFetch<{ changed: number }>("/api/admin/ops/orders/tags", { method: "POST", body: { ids: chosen.map((c) => c.id), ...body } });
      setMsg({ tone: "info", text: `${done} on ${r.changed} order${r.changed === 1 ? "" : "s"}.` });
      setNewTag("");
      refresh();
    } catch (e) {
      setMsg({ tone: "bad", text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="oc-head">
        <h1>Orders</h1>
        <label className="oc-check oc-small">
          <input type="checkbox" checked={test} onChange={(e) => pick(setTest)(e.target.checked)} /> Include test orders
        </label>
        {me.role === "admin" ? (
          <ExportCsv test={test} />
        ) : null}
      </div>

      {list.data ? <Today t={list.data.today} /> : null}

      <section className="oc-card flush oc-olist" aria-label="Orders">
        <div className="oc-otabs" role="tablist" aria-label="Views">
          {VIEWS.map(([k, label, dot]) => (
            <button key={k} type="button" role="tab" aria-selected={view === k} onClick={() => pick(setView)(k)}>
              {dot ? <span className="dot" style={{ background: dot }} aria-hidden /> : null}
              {label}
              {list.data?.counts?.[k] !== undefined ? <span className="n">{list.data.counts[k]}</span> : null}
            </button>
          ))}
        </div>

        <div className="oc-ofilters">
          <label className="oc-osearch">
            <Search size={16} aria-hidden color="#595080" />
            <span className="oc-sr">Search orders</span>
            <input type="search" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Order number, name, phone, email or city" />
          </label>
          <label className="oc-ofilter">
            Tag
            <select value={tag} onChange={(e) => pick(setTag)(e.target.value)}>
              <option value="">Any</option>
              {(list.data?.tags ?? []).map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </label>
          <label className="oc-ofilter">
            City
            <select value={city} onChange={(e) => pick(setCity)(e.target.value)}>
              <option value="">Any</option>
              {(list.data?.cities ?? []).map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <label className="oc-ofilter">
            Date
            <select value={period} onChange={(e) => pick(setPeriod)(e.target.value as Period)}>
              <option value="">Any time</option>
              <option value="today">Today</option>
              <option value="7d">Last 7 days</option>
              <option value="30d">Last 30 days</option>
            </select>
          </label>
          {filtered ? (
            <button
              type="button"
              className="oc-btn link sm"
              onClick={() => {
                setTyped("");
                setQ("");
                setTag("");
                setCity("");
                setPeriod("");
                setPage(1);
              }}
            >
              <X size={14} aria-hidden /> Clear filters
            </button>
          ) : null}
        </div>

        {chosen.length ? (
          <div className="oc-bulk" role="region" aria-label="Selected orders">
            <b>{chosen.length} selected</b>
            <button className="oc-btn primary sm" disabled={busy} onClick={() => void bulkMove("in_production", "paid", "Sent to printer")}>
              Send to printer
            </button>
            <button className="oc-btn sm onDark" disabled={busy} onClick={() => void bulkMove("delivered", "shipped", "Marked delivered")}>
              Mark delivered
            </button>
            <form
              className="oc-row"
              onSubmit={(e) => {
                e.preventDefault();
                if (newTag.trim()) void bulkTags({ add: [newTag] }, `Tag "${newTag.trim().toLowerCase()}" added`);
              }}
            >
              <label className="oc-sr" htmlFor="bulk-tag">
                Tag to add
              </label>
              <input id="bulk-tag" className="oc-input sm" list="known-tags" placeholder="Add a tag" value={newTag} onChange={(e) => setNewTag(e.target.value)} maxLength={24} />
              <datalist id="known-tags">
                {(list.data?.tags ?? []).map((t) => (
                  <option key={t} value={t} />
                ))}
              </datalist>
              <button className="oc-btn sm onDark" disabled={busy || !newTag.trim()}>
                Add tag
              </button>
            </form>
            {chosenTags.length ? (
              <label className="oc-row" style={{ gap: 6 }}>
                <span className="oc-sr">Tag to remove</span>
                <select
                  className="oc-input sm"
                  value=""
                  disabled={busy}
                  onChange={(e) => e.target.value && void bulkTags({ remove: [e.target.value] }, `Tag "${e.target.value}" removed`)}
                >
                  <option value="">Remove a tag…</option>
                  {chosenTags.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <button className="oc-btn link sm" style={{ color: "#fff", marginLeft: "auto" }} onClick={() => setSel({})}>
              Clear
            </button>
          </div>
        ) : null}
        {msg ? <p className={`oc-note ${msg.tone}`} style={{ margin: "0 12px 10px" }}>{msg.text}</p> : null}
        {list.error ? <ErrorNote error={list.error} /> : null}

        {!list.data ? (
          <div style={{ padding: 12 }}>
            <Loading />
          </div>
        ) : rows.length === 0 ? (
          <p className="oc-empty">{filtered ? "No orders match these filters." : view === "action" ? "Nothing needs action. Nice." : "No orders here."}</p>
        ) : (
          <>
            <div className="oc-table-wrap oc-owide">
              <table className="oc-otable">
                <thead>
                  <tr>
                    <th>
                      <input
                        type="checkbox"
                        aria-label="Select all on this page"
                        checked={allTicked}
                        onChange={() => setSel(allTicked ? {} : Object.fromEntries(rows.map((r) => [r.id, true])))}
                      />
                    </th>
                    <th>Order</th>
                    <th>Date</th>
                    <th>Customer</th>
                    <th>Phone</th>
                    <th>City</th>
                    <th className="num">Total</th>
                    <th>Status</th>
                    <th>Deliver by</th>
                    <th>Book</th>
                    <th>Payment</th>
                    <th>Tags</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const look = lookOf(r.status);
                    const due = deliverText(r);
                    return (
                      <tr
                        key={r.id}
                        className={`${look.closed ? "closed" : ""}${sel[r.id] ? " sel" : ""}`}
                        style={{ background: sel[r.id] ? "#EEEAF8" : look.row }}
                        onClick={(e) => {
                          // the row opens the order, except clicks on its own controls
                          if (!(e.target as HTMLElement).closest("a, button, input, label")) go(`/orders/${r.id}`);
                        }}
                      >
                        <td>
                          <input type="checkbox" aria-label={`Select ${r.orderNumber}`} checked={Boolean(sel[r.id])} onChange={() => setSel({ ...sel, [r.id]: !sel[r.id] })} />
                        </td>
                        <td className="strong">
                          <Link href={`/orders/${r.id}`}>{r.orderNumber}</Link>
                        </td>
                        <td>{placed(r.createdAt)}</td>
                        <td className="strong">
                          {r.customer || "—"}
                          {r.gift ? <span className="oc-flag">GIFT</span> : null}
                          {!r.livemode ? <span className="oc-flag">TEST</span> : null}
                        </td>
                        <td>
                          <a href={`tel:${r.phone}`}>{r.phone}</a>
                        </td>
                        <td>{r.city}</td>
                        <td className="num strong">{money(r.total)}</td>
                        <td>
                          <StatusPill status={r.status} short />
                        </td>
                        <td className={due.late ? "late" : ""}>{due.text}</td>
                        <td>{shortBook(r.book)}</td>
                        <td>{payLabel(r.paymentProvider)}</td>
                        <td className="tags">
                          {r.tags.map((t) => (
                            <TagChip key={t} tag={t} />
                          ))}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <ul className="oc-ocards">
              {rows.map((r) => {
                const look = lookOf(r.status);
                return (
                  <li key={r.id}>
                    <Link href={`/orders/${r.id}`} className={look.closed ? "closed" : ""} style={{ background: look.row }}>
                      <b>{r.customer || "—"}</b>
                      <b className="num">{money(r.total)}</b>
                      <span className="meta">
                        {r.orderNumber} · {r.city} · {placed(r.createdAt)}
                      </span>
                      <span className="st">
                        <StatusPill status={r.status} short />
                      </span>
                      {r.tags.length || r.gift || !r.livemode ? (
                        <span className="tags">
                          {r.gift ? <span className="oc-flag">GIFT</span> : null}
                          {!r.livemode ? <span className="oc-flag">TEST</span> : null}
                          {r.tags.map((t) => (
                            <TagChip key={t} tag={t} />
                          ))}
                        </span>
                      ) : null}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </>
        )}

        <div className="oc-row oc-small" style={{ justifyContent: "space-between", padding: "10px 12px" }}>
          <span>
            {list.data?.total ?? 0} orders · page {page} of {pages}
          </span>
          <span className="oc-row">
            <button className="oc-btn sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
              Previous
            </button>
            <button className="oc-btn sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>
              Next
            </button>
          </span>
        </div>
      </section>
    </>
  );
}

/** Today at a glance: six numbers, each with the one hint that matters. */
/** "Export CSV": pick From and To (Pakistan days, both included), then download. */
function ExportCsv({ test }: { test: boolean }) {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(() => pktDay(new Date(), DEFAULT_EXPORT_DAYS - 1));
  const [to, setTo] = useState(() => pktDay());
  const range = exportRange(from, to);
  const today = pktDay();
  const quick = (days: number) => {
    setFrom(pktDay(new Date(), days - 1));
    setTo(today);
  };
  const href = `/api/admin/ops/export/orders.csv?from=${from}&to=${to}${test ? "&test=1" : ""}`;
  return (
    <div className="oc-menu" onKeyDown={(e) => e.key === "Escape" && setOpen(false)}>
      <button type="button" className="oc-btn" aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((v) => !v)}>
        <Download size={16} aria-hidden="true" /> Export CSV
      </button>
      {open ? (
        <div role="dialog" aria-label="Export orders as CSV" className="oc-export">
          <div className="oc-row" style={{ gap: 8 }}>
            <label className="oc-field" style={{ flex: 1 }}>
              From
              <input type="date" value={from} max={today} onChange={(e) => setFrom(e.target.value)} />
            </label>
            <label className="oc-field" style={{ flex: 1 }}>
              To
              <input type="date" value={to} max={today} onChange={(e) => setTo(e.target.value)} />
            </label>
          </div>
          <div className="oc-row" style={{ gap: 6 }}>
            {[7, 30, 90].map((d) => (
              <button key={d} type="button" className="oc-btn sm" onClick={() => quick(d)}>
                Last {d} days
              </button>
            ))}
          </div>
          {range.ok ? (
            <a className="oc-btn primary" href={href} onClick={() => setOpen(false)}>
              Download CSV · {range.days} day{range.days === 1 ? "" : "s"}
            </a>
          ) : (
            <span className="oc-small" role="alert" style={{ color: "#9E1F3B", fontWeight: 600 }}>
              {range.error}
            </span>
          )}
          <span className="oc-small">Orders placed on these days, Pakistan time{test ? ", test orders included" : ""}.</span>
        </div>
      ) : null}
    </div>
  );
}

function Today({ t }: { t: TodayStrip }) {
  const diff = t.ordersToday - t.ordersYesterday;
  const tiles: Array<{ label: string; value: string; hint: string; tone?: "bad" | "ok" }> = [
    { label: "Orders today", value: String(t.ordersToday), hint: diff === 0 ? "same as yesterday" : `${diff > 0 ? "+" : ""}${diff} vs yesterday`, tone: diff > 0 ? "ok" : undefined },
    t.paidTodayMinor !== null
      ? { label: "Paid today", value: money(t.paidTodayMinor), hint: `${t.paidToday} order${t.paidToday === 1 ? "" : "s"}` }
      : { label: "Paid today", value: String(t.paidToday), hint: "orders" },
    { label: "Awaiting payment", value: String(t.unpaid), hint: t.unpaidOldest ? `oldest ${ago(t.unpaidOldest)}` : "none waiting", tone: t.unpaid ? "bad" : undefined },
    { label: "To print", value: String(t.toPrint), hint: t.toPrintLate ? `${t.toPrintLate} due within a day` : "all on time", tone: t.toPrintLate ? "bad" : undefined },
    { label: "At printer", value: String(t.atPrinter), hint: t.atPrinterOldest ? `oldest ${ago(t.atPrinterOldest)}` : "none" },
    { label: "Delivered this week", value: String(t.deliveredWeek), hint: "last 7 days" },
  ];
  return (
    <section className="oc-today" aria-label="Today at a glance">
      {tiles.map((x) => (
        <div key={x.label}>
          <span>{x.label}</span>
          <b>{x.value}</b>
          <span className={x.tone ? `oc-tone-${x.tone}` : ""}>{x.hint}</span>
        </div>
      ))}
    </section>
  );
}


/**
 * "<name> changed the album after ordering" on the admin order page (ADR 042;
 * design canvas "Make changes before approving", Admin boards).
 *
 * What: when the customer's own copy of the book differs from the order's
 * book, this card says so: when it was last saved, what changed (Cover, Page 6,
 * Style…), whether the page count (the price) changed, and what step 6 told
 * them if "Update my order" couldn't apply it. Three actions:
 *   - See their version: both books side by side, page by page (lazy-loaded,
 *     it brings the book renderer and its CSS only when opened);
 *   - Use their version: it becomes the order's next version, print files rebuild;
 *   - Keep as ordered: hides the card until the customer changes something again.
 *
 * Why: until now a customer's changes after ordering lived only in their copy,
 * and nothing on the admin side showed them (owner, 2026-12-15, TK-041226-100).
 */
import { lazy, Suspense, useState } from "react";
import { Loader2, PenLine } from "lucide-react";
import { adminFetch, type OrderDetail } from "./api";
import { when } from "./format";
import { Pill } from "./parts";

const CustomerCopyCompare = lazy(() => import("./CustomerCopyCompare"));

export function CustomerCopyCard({
  orderId,
  name,
  copy,
  busy,
  act,
}: {
  orderId: string;
  /** the customer's first name, for the words */
  name: string;
  copy: NonNullable<OrderDetail["customerCopy"]>;
  busy: boolean;
  /** the order page's runner: busy state, the result note, a refresh */
  act: (fn: () => Promise<unknown>, ok: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  if (copy.kept && !open) return null;
  const pages = copy.pagesAfter === copy.pagesBefore ? `Same ${copy.pagesAfter} pages, same price` : `${copy.pagesBefore} pages on the order, ${copy.pagesAfter} in theirs`;

  const use = () => {
    const ask = copy.priceChanges
      ? `${name}'s version has ${copy.pagesAfter} pages; the order was paid for ${copy.pagesBefore}. Put it on the order anyway? Settle the price difference with ${name} yourself.`
      : `Put ${name}'s version on the order? The current book is kept as a version and the print files rebuild.`;
    if (!window.confirm(ask)) return;
    setOpen(false);
    void act(() => adminFetch(`/api/admin/ops/orders/${orderId}/customer-copy/use`, { method: "POST", body: {} }), `${name}'s version is on the order. The print files are rebuilding.`);
  };
  const keep = () => {
    setOpen(false);
    void act(() => adminFetch(`/api/admin/ops/orders/${orderId}/customer-copy/keep`, { method: "POST", body: {} }), `Kept as ordered. You'll see this again if ${name} changes the album.`);
  };

  return (
    <section className="oc-card oc-copy" aria-labelledby="cc">
      <div className="oc-card-head">
        <PenLine size={18} aria-hidden className="oc-copy-icon" />
        <h2 id="cc">{name} changed the album after ordering</h2>
        <Pill tone="warn">Not on the order yet</Pill>
      </div>
      <p className="oc-sub">
        Last changed {when(copy.editedAt)}. The order still prints its own book; this version is what {name} sees when opening the album.
        {copy.customerTold ? ` ${name} was told: "${copy.customerTold}"` : ""}
      </p>
      <div className="oc-row">
        <b style={{ color: "#2A1E5C" }}>What changed:</b>
        {copy.changes.map((c) => (
          <span key={c} className="oc-copy-chip">
            {c}
          </span>
        ))}
        <span className={copy.priceChanges ? "oc-small oc-tone-warn" : "oc-small"}>{pages}</span>
      </div>
      <div className="oc-row">
        <button type="button" className="oc-btn" onClick={() => setOpen(true)} disabled={busy}>
          See their version
        </button>
        <button type="button" className="oc-btn primary" onClick={use} disabled={busy}>
          Use their version
        </button>
        <button type="button" className="oc-btn link" onClick={keep} disabled={busy}>
          Keep as ordered
        </button>
      </div>
      <p className="oc-small">Use their version makes it the order's next version (the current one is kept), rebuilds the print files and answers a photo request that is still waiting.</p>
      {open ? (
        <Suspense
          fallback={
            <div className="oc-copy-veil" role="status">
              <Loader2 className="tke-spin" size={22} /> Opening both books…
            </div>
          }
        >
          <CustomerCopyCompare orderId={orderId} name={name} busy={busy} onClose={() => setOpen(false)} onUse={use} onKeep={keep} />
        </Suspense>
      ) : null}
    </section>
  );
}

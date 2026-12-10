/**
 * "Waiting for photos" on the admin order page (ADR 038; design canvas
 * "Photo QA and re-approval flow", board 1).
 *
 * What: the latest ask for sharper photos: when it was asked, the next
 * automatic reminder, the paused delivery date, each spot with the
 * customer's answer, and the buttons Edit book / Upload photos for them /
 * Copy link / Print as is. Below, the three messages (Ask, Reminder,
 * Updated album ready) ready to WhatsApp, copy or email, and the book's
 * versions (only the approved one prints).
 *
 * "Upload photos for them" opens the customer's own page: staff use it for
 * photos that came on WhatsApp, so there is one way photos arrive.
 */
import { useState } from "react";
import { Link } from "wouter";
import { Copy, Mail, PenLine, Upload } from "lucide-react";
import { WhatsAppIcon } from "@/components/WhatsAppIcon";
import { PHOTO_STATE_LABEL, isOpen, spotLabel } from "@shared/photo-request";
import type { OrderDetail, PhotoRequestView } from "./api";
import { when } from "./format";
import { Pill } from "./parts";

const ANSWER: Record<PhotoRequestView["spots"][number]["answer"], string> = { waiting: "Waiting", kept: "Kept as it is", new: "New photo" };

export function PhotoRequestCard({
  orderId,
  photos,
  busy,
  onAsIs,
  onSay,
}: {
  orderId: string;
  photos: NonNullable<OrderDetail["photos"]>;
  busy: boolean;
  onAsIs: () => void;
  onSay: (tone: "ok" | "bad", text: string) => void;
}) {
  const r = photos.request;
  const [shown, setShown] = useState<string | null>(null);
  const open = r ? isOpen(r.state) : false;
  // staff started editing without asking the customer: nothing has gone to them yet
  const staffOnly = Boolean(r && r.state === "received" && !r.receivedAt && !r.sentAt);
  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onSay("ok", `${what} copied`);
    } catch {
      onSay("bad", "Couldn't copy. Select it and copy by hand.");
    }
  };
  // which message fits now: ask while waiting with no reminder sent, reminder after, ready once sent for approval
  const due = !r ? null : r.state === "review" ? "photos_ready" : r.state === "waiting" ? (r.remindersSent ? "photos_remind" : "photos_ask") : null;

  return (
    <section className="oc-card" aria-labelledby="ph">
      <div className="oc-card-head">
        <h2 id="ph">Photos</h2>
        {r ? <Pill tone={open ? "warn" : "ok"}>{staffOnly ? "Staff editing" : PHOTO_STATE_LABEL[r.state]}</Pill> : null}
      </div>
      {r ? (
        <>
          <dl className="oc-ph-facts">
            <div>
              <dt>{staffOnly ? "Started" : "Asked"}</dt>
              <dd>
                {when(r.askedAt)}
                {r.askedBy ? ` · ${r.askedBy}` : ""}
              </dd>
            </div>
            {r.state === "waiting" ? (
              <div>
                <dt>Next reminder</dt>
                <dd>{r.nextReminderAt ? `${when(r.nextReminderAt)}, automatic` : "None left"}</dd>
              </div>
            ) : null}
            <div>
              <dt>Delivery date</dt>
              <dd>{open ? "Paused, moves when this is done" : "Moved by the time it waited"}</dd>
            </div>
            {r.resolvedAt ? (
              <div>
                <dt>Done</dt>
                <dd>
                  {when(r.resolvedAt)}
                  {r.resolvedBy ? ` · ${r.resolvedBy}` : ""}
                </dd>
              </div>
            ) : null}
          </dl>

          <ul className="oc-ph-spots">
            {r.spots.map((s) => (
              <li key={s.key}>
                <span>
                  <b>{spotLabel(s)}</b> <span className="oc-small">{s.dpi} dpi</span>
                </span>
                <span className={"oc-ph-ans " + s.answer}>
                  {ANSWER[s.answer]}
                  {s.answer === "new" && s.px?.w ? ` · ${Math.min(s.px.w, s.px.h).toLocaleString("en-US")} px` : ""}
                </span>
              </li>
            ))}
          </ul>

          {open ? (
            <div className="oc-row">
              <Link href={`~/admin/edit/${orderId}`} className="oc-btn primary">
                <PenLine size={14} aria-hidden /> {r.state === "review" ? "See what was sent" : r.hasDraft ? "Continue editing" : "Edit book"}
              </Link>
              <a className="oc-btn" href={`${r.link}?add=1`} target="_blank" rel="noopener noreferrer">
                <Upload size={14} aria-hidden /> Upload photos for them
              </a>
              <button type="button" className="oc-btn" onClick={() => void copy(r.link, "Customer's link")}>
                <Copy size={14} aria-hidden /> Copy link
              </button>
              <button
                type="button"
                className="oc-btn"
                disabled={busy}
                onClick={() => window.confirm("Stop waiting and print with the photos as they are? This is noted on the order.") && onAsIs()}
              >
                Print as is
              </button>
            </div>
          ) : null}

          {open ? (
            <div className="oc-ph-msgs">
              {r.messages.map((m) => (
                <div key={m.key} className={"oc-ph-msg" + (m.key === due ? " due" : "")}>
                  <button type="button" className="oc-ph-msg-h" onClick={() => setShown(shown === m.key ? null : m.key)} aria-expanded={shown === m.key}>
                    <b>{m.label}</b>
                    {m.key === due ? <Pill tone="warn">Send now</Pill> : null}
                  </button>
                  {shown === m.key ? <pre className="oc-ph-text">{m.text}</pre> : null}
                  <div className="oc-row">
                    {m.whatsappUrl ? (
                      <a className="oc-btn sm" href={m.whatsappUrl} target="_blank" rel="noopener noreferrer">
                        <WhatsAppIcon size={14} /> WhatsApp
                      </a>
                    ) : null}
                    <button type="button" className="oc-btn sm" onClick={() => void copy(m.text, "Message")}>
                      <Copy size={14} aria-hidden /> Copy
                    </button>
                    <a className="oc-btn sm" href={m.mailtoUrl}>
                      <Mail size={14} aria-hidden /> Email
                    </a>
                  </div>
                </div>
              ))}
              <p className="oc-small">The Ask, Reminder and Updated album emails go out by themselves. WhatsApp is by hand until the WhatsApp API is connected.</p>
            </div>
          ) : null}
        </>
      ) : null}

      {photos.versions.length ? (
        <div>
          <h3 className="oc-ph-sub">Versions</h3>
          <ul className="oc-ph-spots">
            {photos.versions.map((v, i) => (
              <li key={v.version}>
                <span>
                  <b>v{v.version}</b> · {v.note ?? ""}
                </span>
                <span className="oc-small">
                  {when(v.createdAt)}
                  {i === photos.versions.length - 1 ? " · prints" : ""}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

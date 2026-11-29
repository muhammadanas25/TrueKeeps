/**
 * PolicyDocView — Aamir's designed policy page (handoff "truekeeps-policy-pages",
 * 29 November 2026): Privacy, Cancellation, and Refund and Reprint.
 *
 * What: the reference HTML (pages/*.html) ported to React, drawn from the
 * parsed Markdown in shared/policy-docs.ts so the words are exactly his.
 *  1. Indigo band: eyebrow (the title), the h1 with the Rose brush stroke
 *     behind one phrase, the lead, and the key points with Rose line icons
 *     (3 columns for 6 points, 2 for 4, 1 on a phone).
 *  2. Body on Lavender White, one reading column: date, sections, flower
 *     bullet lists, tables that turn into stacked cards on a phone (CSS
 *     only, each cell carries its column name in data-label).
 *  3. The indigo "Contact us" box.
 * Our own Nav and Footer go around it, as the handoff asks.
 *
 * Styles: policy-doc.css, every rule under `.tk-policy` at two classes or
 * more, so production's different stylesheet order (see the CSS load-order
 * pitfall) can't let landing.css's `.lp h1` win.
 */

import { Fragment, type ReactNode } from "react";
import { Link } from "wouter";
import { inlineRuns, type DocBlock, type PolicyDoc } from "@shared/policy-docs";
import "./policy-doc.css";

/* Rose line icons from the handoff (assets/icons), stroke = currentColor. */
const ICONS: Record<string, ReactNode> = {
  lock: (
    <>
      <rect x="4" y="11" width="16" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </>
  ),
  pinOff: (
    <>
      <path d="M12 21s-6-5.5-6-11a6 6 0 0 1 12 0c0 5.5-6 11-6 11z" />
      <circle cx="12" cy="10" r="2" />
      <path d="M3 3l18 18" />
    </>
  ),
  eye: (
    <>
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  printer: (
    <>
      <path d="M6 9V3h12v6" />
      <rect x="3" y="9" width="18" height="8" rx="2" />
      <path d="M6 14h12v7H6z" />
    </>
  ),
  tagOff: (
    <>
      <path d="M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z" />
      <circle cx="7.5" cy="7.5" r="1.5" />
      <path d="M2 2l20 20" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  chat: <path d="M21 12a8 8 0 0 1-11.6 7.1L3 21l1.9-6.4A8 8 0 1 1 21 12z" />,
  bank: (
    <>
      <path d="M3 10h18L12 4 3 10z" />
      <path d="M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 21h18" />
    </>
  ),
  box: (
    <>
      <path d="M21 8l-9-5-9 5v8l9 5 9-5z" />
      <path d="M3 8l9 5 9-5M12 13v8" />
    </>
  ),
  truck: (
    <>
      <path d="M1 4h14v11H1z" />
      <path d="M15 8h4l4 4v3h-8z" />
      <circle cx="6" cy="18" r="2" />
      <circle cx="18" cy="18" r="2" />
    </>
  ),
};

/** Each page's key-point icons, in the order of its "At a glance" list (as in pages/*.html). */
const POINT_ICONS: Record<string, string[]> = {
  privacy: ["lock", "pinOff", "eye", "printer", "tagOff", "clock"],
  cancellation: ["chat", "printer", "clock", "bank"],
  "refund-and-reprint": ["printer", "box", "truck", "chat"],
};

function Icon({ name }: { name: string }) {
  return (
    <svg className="tk-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      {ICONS[name] ?? ICONS.eye}
    </svg>
  );
}

/** The Rose brush stroke behind the headline phrase (assets/brush-stroke.svg). */
function Brush() {
  return (
    <svg aria-hidden="true" viewBox="0 0 300 60" preserveAspectRatio="none">
      <path fill="#EE4266" d="M6,20 C26,12 52,15 80,12 C120,8 160,11 200,9 C236,7 266,8 292,13 C297,15 298,19 294,22 C298,27 297,33 292,36 C296,41 294,47 286,49 C250,53 214,50 178,52 C140,54 100,51 64,54 C40,56 20,54 9,50 C3,47 5,42 9,39 C3,35 2,30 7,27 C2,25 2,22 6,20 Z" />
      <path fill="#EE4266" opacity="0.85" d="M288,15 C294,14 299,15 300,17 C297,18 292,18 288,17 Z M284,47 C291,47 297,49 299,51 C293,52 287,51 283,50 Z M4,24 C1,24 0,26 1,27 C3,27 5,26 6,25 Z" />
      <path fill="#CA3A58" opacity="0.45" d="M20,44 C70,40 130,43 190,41 C230,40 262,41 284,43 C262,46 228,46 190,47 C130,48 70,47 20,47 Z" />
    </svg>
  );
}

/** Inline Markdown: **bold** and [links] (site links route in-app). */
function Inline({ text }: { text: string }) {
  return (
    <>
      {inlineRuns(text).map((r, k) =>
        r.t === "b" ? (
          <strong key={k}>{r.v}</strong>
        ) : r.t === "a" ? (
          r.href.startsWith("/") ? (
            <Link key={k} href={r.href}>
              {r.v}
            </Link>
          ) : (
            <a key={k} href={r.href} target="_blank" rel="noreferrer">
              {r.v}
            </a>
          )
        ) : (
          <Fragment key={k}>{r.v}</Fragment>
        ),
      )}
    </>
  );
}

function Block({ b, inContact }: { b: DocBlock; inContact?: boolean }) {
  if (b.kind === "list")
    return (
      <ul className="tk-list">
        {b.items.map((li) => (
          <li key={li}>
            <Inline text={li} />
          </li>
        ))}
      </ul>
    );
  if (b.kind === "table")
    return (
      <div className="tk-table">
        <table>
          <thead>
            <tr>
              {b.head.map((h) => (
                <th scope="col" key={h}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {b.rows.map((r) => (
              <tr key={r[0]}>
                {r.map((c, k) => (
                  <td data-label={b.head[k]} key={k}>
                    <Inline text={c} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  // a bold-only line in the contact box is a white "strong" line, as designed
  if (inContact && b.strong) return <p className="tk-strong">{b.text.slice(2, -2)}</p>;
  return (
    <p>
      <Inline text={b.text} />
    </p>
  );
}

/** The designed policy page body (between our Nav and Footer). */
export function PolicyDocView({ slug, doc }: { slug: string; doc: PolicyDoc }) {
  const icons = POINT_ICONS[slug] ?? [];
  return (
    <main className="tk-policy">
      <section className="tk-hero">
        <div className="tk-wrap-wide">
          <p className="tk-eyebrow">{doc.title}</p>
          <h1>
            {doc.headline.before}
            <span className="tk-brush">
              {doc.headline.brush}
              <Brush />
            </span>
            {doc.headline.after}
          </h1>
          <p className="tk-lead">
            <Inline text={doc.lead} />
          </p>
          <ul className={`tk-points ${doc.points.length > 4 ? "tk-points--3" : "tk-points--2"}`}>
            {doc.points.map((p, k) => (
              <li className="tk-point" key={p.title}>
                <Icon name={icons[k]} />
                <div>
                  <h3>{p.title}</h3>
                  <p>
                    <Inline text={p.text} />
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </section>
      <section className="tk-body">
        <div className="tk-wrap">
          <p className="tk-updated">Last updated: {doc.updated}</p>
          {doc.sections.map((s) => (
            <Fragment key={s.h}>
              <h2>{s.h}</h2>
              {s.blocks.map((b, k) => (
                <Block b={b} key={k} />
              ))}
            </Fragment>
          ))}
          <aside className="tk-contact" aria-labelledby="tk-contact-h">
            <h2 id="tk-contact-h">{doc.contact.h}</h2>
            {doc.contact.blocks.map((b, k) => (
              <Block b={b} inContact key={k} />
            ))}
          </aside>
        </div>
      </section>
    </main>
  );
}

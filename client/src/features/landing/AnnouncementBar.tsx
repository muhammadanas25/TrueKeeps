/**
 * AnnouncementBar — the thin dark pink (Rose 600) strip above the top bar
 * (owner, 2026-12-10, pink at the owner's request; canvas "Truekeeps: Home
 * reviews, announcement bar, cover adjust", boards 1 and 2; docs/adr/035). The words come from Admin ›
 * Announcement bar through GET /api/announcement.
 *
 * Behaviour:
 *  - No messages (the bar is off, or every message is off): nothing drawn.
 *  - One message: just the words, a link when it has one.
 *  - Several: Previous / Next arrows, and it moves on by itself every few
 *    seconds (the admin sets how many). It holds still while the pointer is
 *    over it, while it has keyboard focus, for a while after a touch, and
 *    while the tab is hidden, so nobody loses a message they're reading.
 *  - Phones: one line, cut with "…" if a message is long.
 *
 * It is drawn by Nav, so every public page has it; the album builder and the
 * admin have their own headers and don't. The prerendered HTML has no bar (it
 * isn't known at build time); it appears once the page has loaded.
 */

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { PublicAnnouncement } from "@shared/announcement";

export function AnnouncementBar() {
  const { data } = useQuery<PublicAnnouncement>({ queryKey: ["/api/announcement"], staleTime: 60_000 });
  const messages = data?.messages ?? [];
  const [i, setI] = useState(0);
  const [held, setHeld] = useState(false);
  const count = messages.length;
  const at = count ? i % count : 0;

  // move on by itself, unless held or hidden
  useEffect(() => {
    if (count < 2 || held) return;
    const t = window.setInterval(() => {
      if (document.visibilityState === "visible") setI((n) => n + 1);
    }, Math.max(3, data?.seconds ?? 6) * 1000);
    return () => window.clearInterval(t);
  }, [count, held, data?.seconds]);

  if (!count) return null;
  const m = messages[at];
  const go = (d: number) => setI((n) => (((n + d) % count) + count) % count);
  // a touch holds it for a few seconds, then it carries on
  const touch = () => {
    setHeld(true);
    window.setTimeout(() => setHeld(false), 8000);
  };

  const words = m.href ? (
    m.href.startsWith("/") ? (
      <Link href={m.href} className="lp-ann-text">
        {m.text}
      </Link>
    ) : (
      <a href={m.href} className="lp-ann-text" target="_blank" rel="noopener noreferrer">
        {m.text}
      </a>
    )
  ) : (
    <span className="lp-ann-text">{m.text}</span>
  );

  return (
    <div
      className="lp-ann"
      role="region"
      aria-label="Announcement"
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
      onTouchStart={touch}
    >
      {count > 1 ? (
        <button type="button" className="lp-ann-arrow" aria-label="Previous announcement" onClick={() => go(-1)}>
          <ChevronLeft size={16} aria-hidden="true" />
        </button>
      ) : null}
      {/* polite only when the visitor moves it; the timer changes stay quiet */}
      <div className="lp-ann-slot" aria-live={held ? "polite" : "off"} key={m.id}>
        {words}
      </div>
      {count > 1 ? (
        <button type="button" className="lp-ann-arrow" aria-label="Next announcement" onClick={() => go(1)}>
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}

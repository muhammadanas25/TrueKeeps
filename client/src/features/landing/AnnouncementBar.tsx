/**
 * AnnouncementBar — the thin dark pink (Rose 600) strip above the top bar
 * (owner, 2026-12-10, pink at the owner's request; canvas "Truekeeps: Home
 * reviews, announcement bar, cover adjust", boards 1 and 2; docs/adr/035). The words come from Admin ›
 * Announcement bar through GET /api/announcement.
 *
 * Behaviour (owner, 2026-12-10: "use the 4 second loop, hide the arrows,
 * keep it swipeable"):
 *  - No messages (the bar is off, or every message is off): nothing drawn.
 *  - One message: just the words, a link when it has one.
 *  - Several: it moves on every 4 seconds (ANNOUNCEMENT_LOOP_SECONDS), with
 *    no arrows. A sideways swipe (or a mouse drag) goes to the next or the
 *    previous message; with the bar focused, the arrow keys do too. It holds
 *    still while the pointer is over it, while it has focus, for a few
 *    seconds after a touch, and while the tab is hidden.
 *  - A swipe never also opens the message's link.
 *  - The new message slides in from the side it was swiped from (no slide
 *    for people who ask for less motion).
 *  - Phones: one line, cut with "…" if a message is long.
 *
 * It is drawn by Nav, so every public page has it; the album builder and the
 * admin have their own headers and don't. The prerendered HTML has no bar (it
 * isn't known at build time); it appears once the page has loaded.
 */

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { ANNOUNCEMENT_LOOP_SECONDS, type PublicAnnouncement } from "@shared/announcement";

/** A sideways move this long, and longer than it is tall, is a swipe. */
const SWIPE_PX = 40;

export function AnnouncementBar() {
  const { data } = useQuery<PublicAnnouncement>({ queryKey: ["/api/announcement"], staleTime: 60_000 });
  const messages = data?.messages ?? [];
  const [i, setI] = useState(0);
  const [held, setHeld] = useState(false);
  /** which side the current message came in from: 1 = next (from the right) */
  const [dir, setDir] = useState<1 | -1>(1);
  const start = useRef<{ x: number; y: number } | null>(null);
  const swiped = useRef(false);
  const touchTimer = useRef(0);
  const count = messages.length;
  const at = count ? i % count : 0;

  // move on by itself every 4 seconds, unless held or the tab is hidden
  useEffect(() => {
    if (count < 2 || held) return;
    const t = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        setDir(1);
        setI((n) => n + 1);
      }
    }, ANNOUNCEMENT_LOOP_SECONDS * 1000);
    return () => window.clearInterval(t);
  }, [count, held]);
  useEffect(() => () => window.clearTimeout(touchTimer.current), []);

  if (!count) return null;
  const m = messages[at];
  const go = (d: 1 | -1) => {
    setDir(d);
    setI((n) => (((n + d) % count) + count) % count);
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (count < 2 || !e.isPrimary) return;
    start.current = { x: e.clientX, y: e.clientY };
    swiped.current = false;
    if (e.pointerType !== "mouse") {
      // a touch holds it for a few seconds, then it carries on
      setHeld(true);
      window.clearTimeout(touchTimer.current);
      touchTimer.current = window.setTimeout(() => setHeld(false), 6000);
    }
  };
  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const s0 = start.current;
    start.current = null;
    if (!s0) return;
    const dx = e.clientX - s0.x;
    const dy = e.clientY - s0.y;
    if (Math.abs(dx) >= SWIPE_PX && Math.abs(dx) > Math.abs(dy)) {
      swiped.current = true;
      go(dx < 0 ? 1 : -1);
    }
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (count < 2) return;
    if (e.key === "ArrowRight") go(1);
    else if (e.key === "ArrowLeft") go(-1);
  };
  /** the click that ends a swipe doesn't open the link */
  const onClickCapture = (e: React.MouseEvent) => {
    if (swiped.current) {
      e.preventDefault();
      e.stopPropagation();
      swiped.current = false;
    }
  };

  const words = m.href ? (
    m.href.startsWith("/") ? (
      <Link href={m.href} className="lp-ann-text" draggable={false}>
        {m.text}
      </Link>
    ) : (
      <a href={m.href} className="lp-ann-text" target="_blank" rel="noopener noreferrer" draggable={false}>
        {m.text}
      </a>
    )
  ) : (
    <span className="lp-ann-text">{m.text}</span>
  );

  return (
    <div
      className={"lp-ann" + (count > 1 ? " can-swipe" : "")}
      role="region"
      aria-roledescription={count > 1 ? "carousel" : undefined}
      aria-label={count > 1 ? `Announcement ${at + 1} of ${count}. Swipe, or use the arrow keys, for the others` : "Announcement"}
      tabIndex={count > 1 ? 0 : undefined}
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerCancel={() => (start.current = null)}
      onKeyDown={onKeyDown}
      onClickCapture={onClickCapture}
    >
      {/* polite only while the visitor is moving it; the timer's changes stay quiet */}
      <div className={"lp-ann-slot " + (dir === 1 ? "from-right" : "from-left")} aria-live={held ? "polite" : "off"} key={m.id + ":" + i}>
        {words}
      </div>
    </div>
  );
}

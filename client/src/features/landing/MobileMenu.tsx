/**
 * MobileMenu — the side drawer that holds the site's links on phones and
 * small tablets (owner, 2026-12-04: "on mobile view we need an option, maybe
 * a side bar... also add Privacy, Reviews"; canvas "Truekeeps: Phone menu",
 * board A, approved: https://claude.ai/artifact/SBcLmPnj7rKsbi4xNpZ4vu).
 *
 * What: a menu button at the right of the landing nav (shown only where the
 * nav's links are hidden, 1100 px and under) opens a white panel from the
 * right over the dimmed page. It holds the same six links as the desktop top
 * bar, and nothing else (owner, 2026-12-10: "in header and 3-line menu keep
 * these options only"): How it works, Know your album, Occasions, Reviews,
 * Privacy, FAQs. Below them, Start my album. Sign in and the account stay in
 * the top bar (AccountMenu), and WhatsApp help is the floating Help button.
 *
 * Behaviour:
 *  1. Opening pushes a history entry, so the phone's Back button closes the
 *     menu instead of leaving the page. The cross, a tap on the dimmed page
 *     and Escape close it the same way (history.back()), so the entry never
 *     piles up.
 *  2. A link inside goes back first and then navigates, for the same reason:
 *     no leftover entry for Back to land on.
 *  3. While open: the page doesn't scroll, focus moves to the close button,
 *     Tab stays inside the panel, and focus returns to the menu button after.
 *  4. Reduced motion: no slide, it just appears.
 *  5. The panel is rendered into <body> (a portal): the nav has a backdrop
 *     blur, and a blurred parent would pin a fixed panel inside the nav bar.
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useLocation } from "wouter";
import { ChevronRight, Menu, X } from "lucide-react";
import { TKLogo } from "./primitives";

/** The six links, the same as the desktop top bar's (sections.tsx Nav). */
const SITE_LINKS: Array<[string, string]> = [
  ["How it works", "/#how"],
  ["Know your album", "/#book"],
  ["Occasions", "/#occasions"],
  ["Reviews", "/review"],
  ["Privacy", "/policies/privacy"],
  ["FAQs", "/questions"],
];

const MARK = "tkMenu";

export function MobileMenu({ startHref }: { startHref: string }) {
  const [open, setOpen] = useState(false);
  const [, navigate] = useLocation();
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);
  /** where to go once Back has removed the menu's history entry */
  const pending = useRef<string | null>(null);

  const show = () => {
    history.pushState({ ...(history.state ?? {}), [MARK]: true }, "");
    setOpen(true);
  };
  /** Close by going back over the menu's entry (popstate does the rest). */
  const close = useCallback(() => {
    if (history.state?.[MARK]) history.back();
    else setOpen(false);
  }, []);
  /** Close, then go to `href` (in-app routes; hash links scroll on the home page). */
  const go = (href: string) => {
    pending.current = href;
    close();
    if (!history.state?.[MARK]) {
      pending.current = null;
      navigate(href);
    }
  };

  // Back closes the menu; a link waiting for that then navigates
  useEffect(() => {
    if (!open) return;
    const onPop = () => {
      setOpen(false);
      const href = pending.current;
      pending.current = null;
      if (href) {
        navigate(href);
        const hash = href.split("#")[1];
        // the home page's sections: scroll there once the page has drawn (it
        // may still be loading when coming from another page)
        if (hash) {
          let tries = 0;
          const seek = () => {
            const el = document.getElementById(hash);
            if (el) el.scrollIntoView({ block: "start" });
            else if (tries++ < 30) setTimeout(seek, 50);
          };
          setTimeout(seek, 0);
        }
      }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [open, navigate]);

  // page lock, first focus, Escape, Tab kept inside, focus back after
  useEffect(() => {
    if (!open) return;
    const trigger = button.current;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeBtn.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") return close();
      if (e.key !== "Tab" || !panel.current) return;
      const items = panel.current.querySelectorAll<HTMLElement>("a[href], button:not([disabled])");
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      trigger?.focus({ preventScroll: true });
    };
  }, [open, close]);

  /** An in-app link: a real <a> (long-press, new tab), routed through go(). */
  const link = (label: string, href: string, className: string, extra?: ReactNode) => (
    <a
      key={href}
      href={href}
      className={className}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        go(href);
      }}
    >
      {label}
      {extra}
    </a>
  );

  return (
    <>
      <button ref={button} type="button" className="lp-menu-btn" aria-label="Open the menu" aria-expanded={open} aria-controls="lp-menu" onClick={show}>
        <Menu size={22} aria-hidden="true" />
      </button>
      {open
        ? createPortal(
        <div className="lp-menu-veil" onClick={close}>
          <nav id="lp-menu" ref={panel} className="lp-menu" aria-label="Menu" onClick={(e) => e.stopPropagation()}>
            <div className="lp-menu-top">
              <TKLogo size={17} />
              <button ref={closeBtn} type="button" className="lp-menu-x" aria-label="Close the menu" onClick={close}>
                <X size={22} aria-hidden="true" />
              </button>
            </div>

            <div className="lp-menu-main">{SITE_LINKS.map(([l, h]) => link(l, h, "lp-menu-link", <ChevronRight size={18} aria-hidden="true" />))}</div>

            {link("Start my album", startHref, "lp-btn lp-btn-main lp-menu-start")}
          </nav>
        </div>,
          document.body,
        )
        : null}
    </>
  );
}

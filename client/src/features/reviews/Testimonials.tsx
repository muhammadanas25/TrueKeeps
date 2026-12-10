/**
 * The published reviews' carousel and its small pieces, shared by /review
 * (features/reviews/index.tsx) and the home page (landing/HomeReviews.tsx).
 *
 * What: "In their own words", the reviews in a native scroll-snap rail. The
 * card nearest the middle is straight, the others tilt 6 degrees (design
 * "Truekeeps-Review-Page"); dots and Previous / Next follow the scroll. Styles
 * are reviews.css, every rule under `.rv-page`, so a page that shows this
 * wraps it in an element with that class.
 *
 * Real reviews only: callers pass what GET /api/reviews returned, which is
 * published reviews only (docs/adr/031).
 */

import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { ChevronLeft, ChevronRight, Star } from "lucide-react";
import type { PublicReview } from "@shared/reviews";
import flower from "../landing/assets/flower-bullet.svg";
import "./reviews.css";


/** 1 to 5 stars, read out as "n out of 5 stars". */
export function Stars({ n, size = 16 }: { n: number; size?: number }) {
  return (
    <span className="rv-stars" role="img" aria-label={`${n} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Star key={i} size={size} strokeWidth={1.8} fill={i <= n ? "currentColor" : "none"} aria-hidden="true" />
      ))}
    </span>
  );
}

/** The Rose flower mark (the reviews' avatar and bullet). */
export function Flower({ size = 20 }: { size?: number }) {
  return <img src={flower} alt="" width={size} height={size} aria-hidden="true" />;
}



/** Scroll a rail to card `i`, centred. */
export const scrollToCard = (rail: HTMLElement | null, i: number) => {
  const card = rail?.children[i] as HTMLElement | undefined;
  if (!rail || !card) return;
  rail.scrollTo({ left: card.offsetLeft - (rail.clientWidth - card.offsetWidth) / 2, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
};

/** Which card is nearest the middle of a rail, kept up to date as it scrolls. */
export function useCentred(rail: React.RefObject<HTMLElement | null>, count: number) {
  const [i, setI] = useState(0);
  useEffect(() => {
    const el = rail.current;
    if (!el) return;
    let raf = 0;
    const measure = () => {
      raf = 0;
      const mid = el.scrollLeft + el.clientWidth / 2;
      let best = 0;
      let dist = Infinity;
      Array.from(el.children).forEach((c, k) => {
        const h = c as HTMLElement;
        const d = Math.abs(h.offsetLeft + h.offsetWidth / 2 - mid);
        if (d < dist) {
          dist = d;
          best = k;
        }
      });
      setI(best);
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(measure);
    };
    measure();
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      el.removeEventListener("scroll", onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [rail, count]);
  return i;
}

/** Previous (outlined) / Next (solid) round buttons under a rail. */
export function RailButtons({ onPrev, onNext, atStart, atEnd, label }: { onPrev: () => void; onNext: () => void; atStart: boolean; atEnd: boolean; label: string }) {
  return (
    <div className="rv-arrows">
      <button type="button" className="rv-round" onClick={onPrev} disabled={atStart} aria-label={`Previous ${label}`}>
        <ChevronLeft size={18} />
      </button>
      <button type="button" className="rv-round solid" onClick={onNext} disabled={atEnd} aria-label={`Next ${label}`}>
        <ChevronRight size={18} />
      </button>
    </div>
  );
}

/**
 * "In their own words": the published reviews in a swipe carousel. Used by
 * /review (all published reviews) and the home page (the ones ticked for it),
 * which adds a "See all reviews" link through `more`.
 */
export function Testimonials({ reviews, more }: { reviews: PublicReview[]; more?: { href: string; label: string } }) {
  const rail = useRef<HTMLDivElement>(null);
  const at = useCentred(rail, reviews.length);
  // start on the second card when there are three or more, as drawn (one each side)
  useEffect(() => {
    if (reviews.length >= 3) requestAnimationFrame(() => rail.current && scrollToCard(rail.current, 1));
  }, [reviews.length]);
  return (
    <section className="rv-sec" id="reviews" aria-labelledby="rv-t-h">
      <div className="lp-wrap rv-head">
        <h2 id="rv-t-h">In their own words</h2>
        <p>Real reviews from people who made an album with us.</p>
      </div>
      <div ref={rail} className="rv-rail rv-quotes" tabIndex={0} aria-label="Reviews, scroll sideways for more">
        {reviews.map((r, k) => (
          <figure key={r.id} className={"rv-card rv-quote" + (k < at ? " tilt-l" : k > at ? " tilt-r" : "")} aria-current={k === at ? "true" : undefined}>
            <span className="rv-avatar">
              <Flower size={22} />
            </span>
            <figcaption>{r.name}</figcaption>
            <div className="rv-quote-stars">
              <Stars n={r.rating} />
              <b>{r.rating.toFixed(1)}</b>
            </div>
            <blockquote>“{r.body}”</blockquote>
          </figure>
        ))}
      </div>
      {reviews.length > 1 || more ? (
        <div className="rv-rail-foot">
          {reviews.length > 1 ? (
            <>
              <div className="rv-dots" aria-hidden="true">
                {reviews.map((r, k) => (
                  <i key={r.id} className={k === at ? "on" : ""} />
                ))}
              </div>
              <p className="rv-swipe">Swipe to see more</p>
            </>
          ) : null}
          <div className="rv-arrows-row">
            {reviews.length > 1 ? (
              <RailButtons label="review" atStart={at === 0} atEnd={at === reviews.length - 1} onPrev={() => scrollToCard(rail.current, at - 1)} onNext={() => scrollToCard(rail.current, at + 1)} />
            ) : null}
            {more ? (
              <Link href={more.href} className="rv-btn rv-btn-line rv-more-link">
                {more.label}
              </Link>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}


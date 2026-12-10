/**
 * HomeReviews — the reviews ticked for the home page, between Occasions and
 * "Pakistan's Online Album Maker" (owner, 2026-12-10: "for the review section
 * we already added the option to show reviews on front page, need to now show
 * reviews", and the spot the owner marked; canvas "Truekeeps: Home reviews,
 * announcement bar, cover adjust", boards 1 and 2).
 *
 * What: the review page's "In their own words" carousel (reviews/
 * Testimonials.tsx), fed by GET /api/reviews?home=1: only reviews the team
 * published AND ticked "Show on home page" in Admin › Reviews, plus a "See
 * all reviews" link to /review.
 *
 * Nothing to show, nothing drawn: no sample reviews (PRODUCT.md, never
 * fabricate proof), and the prerendered home page never has the section;
 * it appears once the reviews have loaded in the browser.
 */

import { useQuery } from "@tanstack/react-query";
import type { PublicReview } from "@shared/reviews";
import { Testimonials } from "../reviews/Testimonials";

export function HomeReviews() {
  const { data } = useQuery<PublicReview[]>({ queryKey: ["/api/reviews?home=1"], staleTime: 60_000 });
  if (!data?.length) return null;
  return (
    <div className="rv-page rv-embed">
      <Testimonials reviews={data} more={{ href: "/review", label: "See all reviews" }} />
    </div>
  );
}

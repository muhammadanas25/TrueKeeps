/**
 * LandingPage — the TrueKeeps marketing page.
 *
 * Composition ported verbatim from the updated prototype shell
 * (`~/Downloads/landing.jsx`): Nav → Hero → HowItWorks →
 * BookDivider → KnowAlbum → TrustBar → BookDivider → Occasions → HomeReviews → PlainFacts → FinalCTA → Footer (plus the phone-only StickyCTA), with
 * reveal-on-scroll handled by useScrollReveal (see that hook for the
 * motion-gating rationale).
 *
 * Rendered by pages/home.tsx; lazy-loaded at the route level so the
 * landing bundle stays independent of the builder/editor chunks.
 */

import "./landing.css";
import { useScrollReveal } from "./use-scroll-reveal";
import { BookDivider, FinalCTA, Footer, Hero, HowItWorks, KnowAlbum, Nav, Occasions, PlainFacts, StickyCTA } from "./sections";
import { TrustBar } from "./trust-bar";
import { HomeReviews } from "./HomeReviews";

export default function LandingPage() {
  useScrollReveal();
  return (
    <div className="lp">
      <Nav />
      <Hero />
      <HowItWorks />
      {/* light sections alternate lavender / grey; each opens with a hairline in its own colour (owner, 2026-11-27/28) */}
      <BookDivider tone="warm" />
      <KnowAlbum />
      {/* the indigo proof banner; it replaced the grey strip under the hero (owner, 2026-11-29) */}
      <TrustBar />
      <BookDivider />
      <Occasions />
      {/* reviews ticked for the home page in Admin › Reviews; nothing when none (owner, 2026-12-10) */}
      <HomeReviews />
      <PlainFacts />
      <FinalCTA />
      <Footer />
      <StickyCTA />
    </div>
  );
}

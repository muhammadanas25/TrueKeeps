/**
 * TrustBar — the indigo proof banner between "Know your album" and
 * "Occasions" (owner, 2026-11-29; canvas "Truekeeps: Trust bar", boards C1
 * desktop and C2 phone, https://claude.ai/artifact/2pq98rA6R4MucdwywkdQja).
 *
 * What: four points, each an icon over a two-line label, cream on Indigo.
 * It replaces the grey TrustStrip that sat under the hero.
 *
 * Why these four (canvas note r2): every line is something the site can
 * prove today.
 *  1. Preview every page, live — the builder's live preview.
 *  2. Printed on real photo paper — the Noritsu QSS prints on silver-halide
 *     photo paper, not ink (docs/adr/026 print sheets).
 *  3. Encrypted and private to you — HTTPS-only with HSTS, photos in a
 *     private Cloudflare bucket that encrypts at rest, read through
 *     short-lived signed links. Links to the Privacy Policy (Aamir's
 *     words, shared/policy-docs.ts, ADR 028).
 *  4. Questions? WhatsApp us — opens the chat. Keeps the designer's
 *     question-mark bubble (owner, 2026-12-10: tried the WhatsApp logo here,
 *     asked for the bubble back; every other WhatsApp button has the logo).
 * "Prepaid, secure checkout" from the designer's file was dropped: prepaid is
 * our rule, not a benefit, and is explained at checkout and in the FAQ.
 *
 * Icons: the designer's filled SVGs (truekeeps-trust-bar/icons), plus a lock
 * drawn in the same filled style for item 3. Inner details are cut-outs
 * (even-odd or separate subpaths), so they show the band colour through.
 * `fill="currentColor"` lets CSS set the colour.
 */

import type { ReactNode } from "react";
import { Link } from "wouter";
import { SUPPORT_WHATSAPP } from "@shared/payments";

/** One filled icon: a square viewBox and its paths. */
function Glyph({ box, children }: { box: number; children: ReactNode }) {
  return (
    <svg className="lp-tb-icon" viewBox={`0 0 ${box} ${box}`} fill="currentColor" aria-hidden="true" focusable="false">
      {children}
    </svg>
  );
}

const EyeIcon = () => (
  <Glyph box={168.82}>
    <path d="M 79.12 42.54 C 55.29 45.53 39.42 67.25 42.59 90.17 C 45.75 112.99 66.85 129.19 89.7 126.28 C 112.75 123.35 129.24 102.15 126.29 79.06 C 123.39 56.31 102.78 39.56 79.12 42.54 M 114.45 136.43 C 94.88 145.73 73.88 145.64 54.6 136.53 C 31.8 125.72 13.42 105.74 0 84.35 C 13.34 63.04 31.5 43.29 54.17 32.42 C 73.6 23.1 95.23 23.09 114.65 32.4 C 137.36 43.31 155.45 63.03 168.82 84.34 C 155.52 105.51 137.36 125.47 114.45 136.43" />
    <path d="M 61.62 73.59 C 65.52 76.96 70.21 76.6 73.32 73.61 C 76.52 70.55 77.11 65.62 73.66 61.57 C 84.75 56.37 97.83 59.73 104.9 69.5 C 112.14 79.51 111.04 93.28 102.46 102.06 C 93.86 110.88 80.12 112.2 69.96 105.11 C 59.92 98.1 56.19 84.82 61.62 73.59" />
  </Glyph>
);

const SparklesIcon = () => (
  <Glyph box={154.39}>
    <path d="M 60.38 136.11 L 71.25 102.98 C 71.77 101.73 72.96 100.44 74.26 100.02 L 107.39 89.13 L 74.24 78.28 C 73 77.77 71.68 76.54 71.26 75.24 L 60.38 42.12 L 49.66 74.78 C 49.08 76.56 47.82 77.86 46.06 78.44 L 13.38 89.14 L 46.5 100 C 48 100.61 49.16 101.89 49.66 103.44 Z M 68.14 143.42 C 66.88 147.31 63.65 149.37 60.12 149.28 C 56.52 149.18 53.71 146.83 52.54 143.2 L 41.2 108.32 L 4.96 96.46 C 1.57 95.36 0.04 91.37 0.28 88.39 C 0.55 84.91 2.81 82.45 6.3 81.31 L 41.16 69.96 L 52.86 34.12 C 53.96 30.73 57.48 28.95 60.62 29.04 C 63.95 29.12 66.94 31.14 68.06 34.57 L 79.61 69.96 L 114.95 81.46 C 118.56 82.64 120.61 85.88 120.5 89.37 C 120.41 92.9 118.14 95.81 114.53 96.98 L 79.58 108.34 Z" />
    <path d="M 122.57 69.23 C 121.9 71.27 119.58 72.45 117.86 72.34 C 116.2 72.24 114.23 70.85 113.63 69.03 L 106.67 47.66 L 86.18 41.04 C 83.68 40.23 81.93 38.51 82.04 35.91 C 82.15 33.29 84.15 32.04 86.66 31.22 L 106.66 24.74 L 113.47 3.75 C 114.14 1.68 115.87 0.2 117.88 0.1 C 119.85 0 121.99 1.27 122.66 3.31 L 129.63 24.73 L 150.55 31.52 C 152.64 32.2 154.14 33.89 154.25 35.91 C 154.34 37.83 153.02 40.07 151.02 40.72 L 129.62 47.68 Z" />
    <path d="M 125.13 150.66 C 124.55 152.45 122.75 153.88 121.35 154.12 C 119.78 154.39 116.94 153.39 116.38 151.68 L 111.41 136.73 L 97.75 132.34 C 95.48 131.61 93.98 129.61 94.07 127.36 C 94.18 125.05 95.92 123.55 98.21 122.81 L 111.44 118.57 L 115.87 104.8 C 116.52 102.77 118.32 101.27 120.26 101.17 C 122.58 101.06 124.5 102.54 125.23 104.82 L 129.66 118.55 L 143.82 123.12 C 145.38 123.62 146.74 125.45 146.99 126.84 C 147.25 128.29 146.26 131.31 144.64 131.84 L 129.65 136.78 Z" />
    <path d="M 29.09 45.55 C 29.08 48.58 26.89 50.51 24.55 50.65 C 21.95 50.8 19.52 48.72 19.49 45.82 L 19.44 40.98 L 15.21 41.07 C 12.46 41.12 10.37 39.44 9.92 36.97 C 9.48 34.58 11.16 31.59 14.07 31.5 L 19.45 31.33 L 19.48 26.53 C 19.5 23.77 21.66 21.9 24 21.78 C 26.62 21.64 29.04 23.58 29.07 26.52 L 29.11 31.41 L 33.32 31.35 C 36.31 31.31 38.54 33.16 38.69 35.91 C 38.84 38.43 36.85 41.01 33.94 41.01 L 29.1 41.01 Z" />
  </Glyph>
);

const LockIcon = () => (
  <Glyph box={130}>
    <path
      fillRule="evenodd"
      d="M38 60 V42 A27 27 0 0 1 92 42 V60 H79 V42 A14 14 0 0 0 51 42 V60 Z M26 60 H104 A9 9 0 0 1 113 69 V117 A9 9 0 0 1 104 126 H26 A9 9 0 0 1 17 117 V69 A9 9 0 0 1 26 60 Z M65 77 A10 10 0 0 0 60 95.7 V108 H70 V95.7 A10 10 0 0 0 65 77 Z"
    />
  </Glyph>
);

const ChatIcon = () => (
  <Glyph box={118.33}>
    <path d="M 57.54 70.47 C 53.96 71.5 52.55 75.17 53.64 78.14 C 54.7 81.04 57.85 82.59 60.74 81.77 C 63.94 80.88 65.7 77.63 64.85 74.54 C 64.03 71.59 60.96 69.48 57.54 70.47 M 53.11 57.07 C 53.23 61.38 55.26 64.5 59.46 64.4 C 62.92 64.32 65.49 61.11 65.06 57.34 C 64.99 56.76 65.18 55.34 65.29 54.61 C 74.76 51.43 79.91 41.77 77.74 32.29 C 75.57 22.87 66.58 16.43 56.8 17.65 C 47.46 18.82 39.96 26.87 40.13 36.78 C 40.18 40.23 43.14 42.51 46.15 42.43 C 49.45 42.34 51.81 39.79 51.91 36.31 C 52.04 32.17 55.48 29.18 59.41 29.29 C 62.97 29.38 66.09 32.23 66.46 35.98 C 66.81 39.59 64.2 42.8 60.58 43.81 C 54.49 45.5 52.92 50.98 53.11 57.07 M 100.44 99.44 L 31.99 99.48 L 10.1 116.75 C 8.4 118.09 5.92 118.33 3.92 117.43 C 2.2 116.66 0.6 114.63 0.6 112.07 L 0.62 17.55 C 0.62 7.76 8.51 0 18.24 0 L 100.1 0 C 109.83 0 117.71 7.78 117.71 17.52 L 117.73 81.68 C 117.74 91.15 110.43 99.44 100.44 99.44" />
  </Glyph>
);

/** The label, split where the design breaks it (two short lines under each icon). */
function Label({ a, b }: { a: string; b: string }) {
  return (
    <span className="lp-tb-label">
      {a}
      <br />
      {b}
    </span>
  );
}

/** The indigo four-point banner (C1/C2). Points 3 and 4 are links. */
export function TrustBar() {
  return (
    <section className="lp-tb" aria-label="Why Truekeeps">
      <div className="lp-wrap lp-tb-grid">
        <div className="lp-tb-item">
          <EyeIcon />
          <Label a="Preview every" b="page, live" />
        </div>
        <div className="lp-tb-item">
          <SparklesIcon />
          <Label a="Printed on real" b="photo paper" />
        </div>
        <Link className="lp-tb-item lp-tb-link" href="/policies/privacy">
          <LockIcon />
          <Label a="Encrypted and" b="private to you" />
        </Link>
        <a className="lp-tb-item lp-tb-link" href={`https://wa.me/${SUPPORT_WHATSAPP.digits}`} target="_blank" rel="noreferrer">
          <ChatIcon />
          <Label a="Questions?" b="WhatsApp us" />
        </a>
      </div>
    </section>
  );
}

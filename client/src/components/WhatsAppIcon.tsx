/**
 * WhatsAppIcon — the WhatsApp logo, for every link or button that opens
 * WhatsApp (owner, 2026-12-10: "make the message icon to whatsapp").
 *
 * Why not Lucide (the brand kit's icon set): Lucide has no brand logos, and
 * a generic chat bubble doesn't tell people the tap opens WhatsApp. The shapes
 * are Simple Icons' WhatsApp glyph (CC0), the same one react-icons ships as
 * SiWhatsapp, copied here so no page pulls the whole icon set into its bundle.
 *
 * Colour (owner, 2026-12-10: "the true colour of WhatsApp, not blended",
 * then "keep it full"): the logo as WhatsApp shows it, filling the whole
 * square. A WhatsApp-green (#25D366) speech bubble with its tail, and inside
 * it the white bubble outline and the white handset. It reads the same on
 * the indigo bars, white pages and Rose buttons, and no longer takes the
 * text colour.
 *
 * Approach: the glyph's one compound path is split into its three pieces
 * (absolute coordinates, same 24×24 box). The outer bubble is drawn green at
 * full size; the outline (outer minus inner edge) and the handset are drawn
 * white at 78% about the centre, so a band of green shows all round.
 */

/** WhatsApp's own green. */
export const WHATSAPP_GREEN = "#25D366";

/** The bubble's outer edge, tail included. */
const BUBBLE =
  "M20.463 3.488 A11.815 11.815 0 0 0 12.05 0 C5.495 0 0.16 5.335 0.157 11.892 C0.157 13.988 0.704 16.034 1.745 17.837 L0.057 24 L6.362 22.346 A11.882 11.882 0 0 0 12.045 23.794 L12.05 23.794 C18.604 23.794 23.94 18.459 23.943 11.901 A11.821 11.821 0 0 0 20.463 3.488 Z";

/** The inner edge of the bubble outline. */
const INNER =
  "M12.05 21.785 L12.046 21.785 A9.87 9.87 0 0 1 7.015 20.407 L6.654 20.193 L2.913 21.175 L3.911 17.527 L3.676 17.153 A9.86 9.86 0 0 1 2.166 11.893 C2.167 6.443 6.602 2.009 12.054 2.009 C14.694 2.009 17.176 3.039 19.042 4.907 A9.825 9.825 0 0 1 21.935 11.901 C21.932 17.351 17.498 21.785 12.05 21.785 Z";

/** The handset. */
const HANDSET =
  "M17.472 14.382 C17.175 14.233 15.714 13.515 15.442 13.415 C15.169 13.316 14.971 13.267 14.772 13.565 C14.575 13.862 14.005 14.531 13.832 14.729 C13.659 14.928 13.485 14.952 13.188 14.804 C12.891 14.654 11.933 14.341 10.798 13.329 C9.915 12.541 9.318 11.568 9.145 11.27 C8.972 10.973 9.127 10.812 9.275 10.664 C9.409 10.531 9.573 10.317 9.721 10.144 C9.87 9.97 9.919 9.846 10.019 9.647 C10.118 9.449 10.069 9.276 9.994 9.127 C9.919 8.978 9.325 7.515 9.078 6.92 C8.836 6.341 8.591 6.42 8.409 6.41 C8.236 6.402 8.038 6.4 7.839 6.4 C7.641 6.4 7.319 6.474 7.047 6.772 C6.775 7.069 6.007 7.788 6.007 9.251 C6.007 10.713 7.072 12.126 7.22 12.325 C7.369 12.523 9.316 15.525 12.297 16.812 C13.006 17.118 13.559 17.301 13.991 17.437 C14.703 17.664 15.351 17.632 15.862 17.555 C16.433 17.47 17.62 16.836 17.868 16.142 C18.116 15.448 18.116 14.853 18.041 14.729 C17.967 14.605 17.769 14.531 17.471 14.382 Z";

/** The WhatsApp logo in its own colours, `size` px square. Decorative: the link's words say WhatsApp. */
export function WhatsAppIcon({ size = 18, className }: { size?: number; className?: string }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false" style={{ flex: "none" }}>
      <path d={BUBBLE} fill={WHATSAPP_GREEN} />
      <g transform="translate(12 12) scale(0.78) translate(-12 -12)" fill="#FFFFFF">
        <path d={`${BUBBLE} ${INNER}`} fillRule="evenodd" />
        <path d={HANDSET} />
      </g>
    </svg>
  );
}

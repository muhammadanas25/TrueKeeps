/**
 * The cover's words and the spine's words in the preview, placed by the same
 * layout the print uses (shared/cover-layout.ts), so the customer sees the
 * lines break exactly where they will print (cover spec section 2, owner
 * 2026-12-03: "preview = print", nothing cut with "...").
 *
 * Approach: the layout gives every line in inches on the 12 in cover; here
 * they are drawn as absolutely placed blocks sized from the cover's own width
 * (--pw, one inch = --pw / 12), which is the spec's "render at full size and
 * scale it" without a second, smaller layout. The browser never wraps: each
 * block is `white-space: nowrap` with the layout's lines joined by <br>, so
 * only the layout decides the breaks. Nothing measures the DOM, so a hidden
 * or scaled cover lays out the same as a visible one.
 *
 * Spine: SpineWords puts each line at its printed size and place along the
 * spine's length (sized from the spine's height with container units), turned
 * a quarter clockwise so it reads top to bottom, and centred across whatever
 * thickness the preview draws.
 *
 * The layout needs the pair's letter widths (a few KB per face, loaded once,
 * useCoverFaces); until they arrive the words are left out rather than drawn
 * somewhere else first. Books in a retired font (no metrics) keep their old
 * lettering, without the old clamp and ellipsis.
 */

import { useEffect, useReducer, type CSSProperties, type ReactNode } from "react";
import {
  COVER_IN,
  FRONT_TEXT,
  coverFacesNow,
  coverKind,
  layoutFront,
  layoutSpine,
  loadCoverFaces,
  type CoverBlock,
  type CoverFaces,
  type CoverKind,
} from "@shared/cover-layout";
import { pairById, type PairId } from "@shared/fonts";
import { spineWidthIn } from "@shared/spine";

/** The pair's metrics: null while they load, and always null for a retired font. */
export function useCoverFaces(fontId: string | null | undefined): CoverFaces | null {
  const [, loaded] = useReducer((n: number) => n + 1, 0);
  const now = coverFacesNow(fontId);
  useEffect(() => {
    if (now || !pairById(fontId)) return;
    let live = true;
    loadCoverFaces(fontId)
      .then(() => live && loaded())
      .catch(() => undefined); // a failed chunk leaves the words out; the next mount tries again
    return () => {
      live = false;
    };
  }, [fontId, now]);
  return now;
}

/** A length of `inches` on the 12 in cover, as CSS. */
const onCover = (inches: number) => `calc(var(--pw) * ${inches / COVER_IN})`;

/** One block's box: full cover width, its lines centred, at the layout's top and size. */
function blockStyle(b: CoverBlock): CSSProperties {
  return { top: onCover(b.top), fontSize: onCover(b.sizePt / 72), lineHeight: b.lineHeight };
}

/** The layout's lines, joined by line breaks (the browser adds none of its own). */
const linesOf = (lines: string[]): ReactNode[] => lines.flatMap((l, i) => (i ? [<br key={i} />, l] : [l]));

/**
 * The front cover's title and date for the spec's text styles (Minimal and
 * Just text). With `onTitle` the title is editable in place: typed text is
 * read back on blur with its line breaks turned into spaces, and the block is
 * remounted on each new title so the browser's edits never meet React's.
 */
export function CoverWords({
  kind,
  fontId,
  title,
  date,
  onTitle,
  titleMax,
}: {
  kind: Exclude<CoverKind, "photo">;
  fontId: string;
  title: string;
  date: string;
  onTitle?: (title: string) => void;
  titleMax: number;
}) {
  const faces = useCoverFaces(fontId);
  if (!faces) return pairById(fontId) ? null : <LegacyWords kind={kind} title={title} date={date} onTitle={onTitle} titleMax={titleMax} />;
  const L = layoutFront(kind, fontId as PairId, title, date, faces);
  return (
    <div className="bb-cl">
      {L.title ? (
        onTitle ? (
          <div
            key={L.title.lines.join("\n")}
            className="bb-cl-block bb-cl-title"
            style={blockStyle(L.title)}
            contentEditable
            suppressContentEditableWarning
            spellCheck={false}
            onBlur={(e) => onTitle(e.currentTarget.innerText.replace(/\s+/g, " ").trim().slice(0, titleMax) || title)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                e.currentTarget.blur();
              }
            }}
          >
            {linesOf(L.title.lines)}
          </div>
        ) : (
          <div className="bb-cl-block bb-cl-title" style={blockStyle(L.title)}>
            {linesOf(L.title.lines)}
          </div>
        )
      ) : null}
      {L.date ? (
        <div className="bb-cl-block bb-cl-date" style={blockStyle(L.date)}>
          {linesOf(L.date.lines)}
        </div>
      ) : null}
    </div>
  );
}

/**
 * A retired font's words (the books from before the pairs): the old title and
 * line-under-it styles, centred on the spec's line and box, wrapping instead
 * of being cut. The print does the same (pdf.ts coverWords).
 */
function LegacyWords({ kind, title, date, onTitle, titleMax }: { kind: Exclude<CoverKind, "photo">; title: string; date: string; onTitle?: (title: string) => void; titleMax: number }) {
  const spec = FRONT_TEXT[kind];
  return (
    <div className="bb-cl-legacy" style={{ top: (spec.centerY / COVER_IN) * 100 + "%", width: (spec.boxW / COVER_IN) * 100 + "%" }}>
      {onTitle ? (
        <div
          key={title}
          className="bb-cover-title"
          contentEditable
          suppressContentEditableWarning
          spellCheck={false}
          onBlur={(e) => onTitle(e.currentTarget.textContent?.trim().slice(0, titleMax) || title)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              e.currentTarget.blur();
            }
          }}
        >
          {title}
        </div>
      ) : (
        <div className="bb-cover-title">{title}</div>
      )}
      {date.trim() ? <div className="bb-cover-sub">{date}</div> : null}
    </div>
  );
}

/**
 * The spine's words, filling the spine element it is placed in (which must be
 * positioned). `sheets` sets the printed spine width (0.5 or 0.8 in), and so
 * the type sizes; positions along the length are the print's, as fractions of
 * the 12 in.
 */
export function SpineWords({ coverStyle, fontId, title, date, sheets }: { coverStyle: string; fontId: string; title: string; date: string; sheets: number }) {
  const faces = useCoverFaces(fontId);
  if (!faces) {
    if (pairById(fontId) || !title.trim()) return null;
    return (
      <div className="bb-spine-words">
        <span className="bb-spine-legacy">{title}</span>
      </div>
    );
  }
  const L = layoutSpine(coverKind(coverStyle), fontId as PairId, title, date, spineWidthIn(sheets), faces);
  const runs = [L.title, L.date].filter((r) => r !== null);
  return (
    <div className={"bb-spine-words bb-font-" + fontId} aria-hidden="true">
      {runs.map((r) => {
        const em = r.sizePt / 72 / COVER_IN; // the type size as a fraction of the spine's height
        return (
          <span
            key={r.role}
            className={"bb-spine-run " + r.role}
            style={{ top: (r.start / COVER_IN) * 100 + "%", fontSize: `calc(100cqh * ${em})`, transform: `translateX(calc(100cqh * ${em / 2})) rotate(90deg)` }}
          >
            {r.text}
          </span>
        );
      })}
    </div>
  );
}

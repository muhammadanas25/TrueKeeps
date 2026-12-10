/**
 * PrintMarks — the few words a customer sees when a photo won't print well
 * (ADR 036, owner-approved design "Prints blurry", 2026-12-10).
 *
 * What:
 *  - SpotMark: the dark pill on the photo itself ("Prints blurry", "Sides
 *    cut off"), so the problem is seen where it is, without opening Zoom.
 *  - FixNote: the amber note under the page with one line and a few buttons
 *    ("Too small for a full page. It will print blurry." Swap photo / Keep
 *    it, smaller / Keep full page).
 *  - FitTag: the small tag under a layout in the layout picker ("Best fit",
 *    "Prints blurry", "Cuts photos").
 *
 * Why so few words: the owner asked for short, plain messages and no marks on
 * photos that look fine at their size. The rule for WHEN is print.ts
 * (printsBlurry, cutsPhoto); this file only says it.
 */
import type { ReactNode } from "react";
import { AlertTriangle, Sparkles } from "lucide-react";
import "./print-marks.css";

/** The pill on a photo. Never takes clicks: the photo under it still does. */
export function SpotMark({ children, corner = false }: { children: ReactNode; corner?: boolean }) {
  return (
    <span className={"pm-mark" + (corner ? " pm-corner" : "")} aria-hidden="true">
      <AlertTriangle size={12} strokeWidth={2.4} />
      {children}
    </span>
  );
}

/** One button on a FixNote. `plain` is the quiet "keep as is" choice. */
export interface FixAction {
  label: string;
  on: () => void;
  plain?: boolean;
}

/** The amber note under the page. */
export function FixNote({ title, body, actions, className }: { title: string; body?: string; actions: FixAction[]; className?: string }) {
  return (
    <div className={"pm-note" + (className ? " " + className : "")} role="note">
      <div className="pm-note-line">
        <AlertTriangle size={16} strokeWidth={2.2} aria-hidden="true" />
        <span>
          <b>{title}</b>
          {body ? " " + body : null}
        </span>
      </div>
      {actions.length ? (
        <div className="pm-note-btns">
          {actions.map((a) => (
            <button key={a.label} type="button" className={a.plain ? "plain" : ""} onClick={a.on}>
              {a.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export type Fit = "best" | "blurry" | "cuts";

/** The tag under a layout in the picker. */
export function FitTag({ fit }: { fit: Fit }) {
  if (fit === "best")
    return (
      <span className="pm-tag best">
        <Sparkles size={10} aria-hidden="true" /> Best fit
      </span>
    );
  return <span className="pm-tag warn">{fit === "blurry" ? "Prints blurry" : "Cuts photos"}</span>;
}

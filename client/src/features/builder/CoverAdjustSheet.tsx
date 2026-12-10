/**
 * CoverAdjustSheet — move and zoom the cover photo in step 3, without going
 * to the editor (owner, 2026-12-10: "on cover photo need to give option to
 * user to adjust photo from here, not go to editor"; canvas "Truekeeps: Home
 * reviews, announcement bar, cover adjust", boards 4 and 5, approved).
 *
 * What: "Adjust" on step 3's cover photo card opens the flat front cover,
 * large: drag the photo to move it, the slider to zoom, Reset to start over,
 * Done to keep it. Closing any other way (the cross, a tap outside, Escape)
 * keeps the photo as it was.
 *
 * Approach: nothing new underneath. It edits the same framing the editor's
 * "Adjust photo" edits (BuilderState.coverFrame, tied to the photo it was
 * made for), with the editor's drag layer (CoverDragLayer: the photo follows
 * the finger exactly) and the editor's zoom cap (maxZoomFor: never past what
 * prints at DPI_MIN). The cover drawn here is CoverFace with the draft
 * framing, and the print crops the cover from the same framing, so what is
 * set here is what prints. Straightening stays in the editor.
 *
 * Layout: a bottom sheet on a phone, a dialog from 760 px (revert.css's
 * sheet, the builder's other questions). Keyboard: arrow keys move the photo
 * a step, + and - zoom.
 */

import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { Move, X, ZoomIn, ZoomOut } from "lucide-react";
import { CoverFace } from "./book";
import { DEFAULT_FRAMING, type BookTheme, type BuilderPhoto, type CoverStyleId, type Occasion, type Placement } from "./data";
import { CoverDragLayer, coverFrameFor, coverPhotoInches, maxZoomFor } from "./editor-v2/CoverAdjust";
import { PageLookContext, usePageLook } from "./looks";
import { clampTilt } from "./print";
import "./revert.css";

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

export function CoverAdjustSheet({
  photo,
  photos,
  coverStyle,
  theme,
  title,
  occasion,
  frame,
  onSave,
  onClose,
}: {
  photo: BuilderPhoto;
  photos: BuilderPhoto[];
  coverStyle: CoverStyleId;
  theme: BookTheme;
  title: string;
  occasion: Occasion;
  /** the saved framing (BuilderState.coverFrame) */
  frame: Placement | null;
  onSave: (frame: Placement) => void;
  onClose: () => void;
}) {
  const look = usePageLook();
  const [draft, setDraft] = useState<Placement>(() => coverFrameFor(frame, photo.id));
  const box = useRef<HTMLDivElement>(null);
  const inches = coverPhotoInches(coverStyle) ?? { w: 11, h: 11 };
  const maxZ = maxZoomFor(photo, inches, clampTilt(draft.tilt));
  const zoom = Math.min(maxZ, Math.max(1, draft.zoom));
  const patch = useCallback((p: Partial<Placement>) => setDraft((d) => ({ ...d, ...p })), []);

  // focus into the sheet; Escape closes without saving
  useEffect(() => {
    box.current?.focus();
    const onKey = (e: globalThis.KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  /** Arrow keys move the photo a step; + and - zoom. */
  const onStageKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = 0.04;
    const moves: Record<string, [number, number]> = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    if (moves[e.key]) {
      e.preventDefault();
      const [dx, dy] = moves[e.key];
      patch({ fx: clamp01(draft.fx + dx), fy: clamp01(draft.fy + dy) });
    } else if (e.key === "+" || e.key === "=") patch({ zoom: Math.min(maxZ, zoom + 0.1) });
    else if (e.key === "-") patch({ zoom: Math.max(1, zoom - 0.1) });
  };

  const pct = (zoom - 1) / Math.max(0.001, maxZ - 1);
  return (
    <div className="rv-veil" onClick={onClose}>
      <div ref={box} className="rv-sheet ca-sheet" role="dialog" aria-modal="true" aria-labelledby="ca-h" tabIndex={-1} onClick={(e) => e.stopPropagation()}>
        <span className="rv-grip" aria-hidden="true" />
        <div className="ca-head">
          <h2 id="ca-h">Adjust your cover photo</h2>
          <button type="button" className="ca-x" aria-label="Close without changing" onClick={onClose}>
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        {/* the cover, with the draft framing; the drag layer finds the photo inside it */}
        <div className="ca-stage" tabIndex={0} onKeyDown={onStageKey} aria-label="Cover photo. Drag, or use the arrow keys, to move it" role="group">
          <PageLookContext.Provider value={{ ...look, coverPhotoId: photo.id, coverFrame: draft }}>
            <CoverFace theme={theme} coverStyle={coverStyle} title={title} occasion={occasion} photos={photos} />
          </PageLookContext.Provider>
          <CoverDragLayer photo={photo} frame={draft} onFrame={patch} />
          <span className="ca-hint" aria-hidden="true">
            <Move size={15} /> Drag to move
          </span>
        </div>

        <label className="ca-zoom">
          <span>Zoom</span>
          <ZoomOut size={18} aria-hidden="true" />
          <input
            type="range"
            min={1}
            max={maxZ}
            step={0.01}
            value={zoom}
            disabled={maxZ <= 1.001}
            style={{ "--p": pct * 100 + "%" } as CSSProperties}
            onChange={(e) => patch({ zoom: Number(e.target.value) })}
          />
          <ZoomIn size={18} aria-hidden="true" />
        </label>
        <p className="ca-note">{maxZ <= 1.001 ? "This photo is already as close as it can go and still print sharp." : "The photo always fills the cover, and the zoom stops before it would print soft."}</p>

        <div className="ca-actions">
          <button type="button" className="bb-btn bb-btn-secondary bb-btn-lg" onClick={() => setDraft({ ...DEFAULT_FRAMING, photoId: photo.id })}>
            Reset
          </button>
          <button type="button" className="bb-btn bb-btn-primary bb-btn-lg ca-done" onClick={() => onSave({ ...draft, zoom })}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

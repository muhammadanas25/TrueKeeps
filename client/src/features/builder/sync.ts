/**
 * Builder ⇄ server sync — the book document's journey to Postgres.
 *
 * The reducer in state.ts is the source of truth for the *session*;
 * localStorage keeps it across reloads on this device. This hook adds
 * the third tier: `projects.document` on the server, so a book survives
 * a cleared browser, appears on another device, and can be ordered.
 *
 * Responsibilities
 *  1. RESUME — `/wizard?project=<id>` (from /books) loads the server
 *     document over whatever local draft exists.
 *  2. RECONCILE on mount — if the local draft points at a project we
 *     also have on the server, and the server copy is newer than our
 *     last successful save (edited elsewhere), adopt the server copy.
 *  3. AUTOSAVE — debounced PUT of the document whenever the book
 *     changes (not on UI-only changes like `pos` or `screen`), carrying
 *     the version we last saw. 409 → adopt the server's copy (last
 *     writer elsewhere wins, we tell the user). 401 → mint a guest
 *     session and retry. 404 → the session lost the project: redeem
 *     the claim token and retry.
 *
 * Per-project sync metadata (version, last save time) is kept in its
 * own localStorage key so this module owns it end-to-end and the
 * reducer state stays exactly what the screens expect.
 */

import { useEffect, useRef, useState } from "react";
import type { BuilderDocument } from "@shared/document";
import { DEFAULT_FINISH } from "@shared/pricing";
import { normalizeMediaUrl } from "@shared/media";
import { apiRequest } from "@/lib/queryClient";
import { getClaim, forgetClaim } from "@/lib/claims";
import { THEME_COLOUR } from "./palette";
import { useToast } from "@/hooks/use-toast";
import type { BuilderState } from "./state";
import { coverPhotoIdFor } from "./data";
import { flaggedPhotos } from "./quality";
import { blurrySpots } from "./print";

/**
 * What the customer was warned about when this was saved, for the order's
 * record (the refund policy excludes photos kept after our warning): every
 * spot that will print blurry, as step 6 lists them (print.ts blurrySpots,
 * ADR 036), then small photos from the photos step that are on a page and
 * not already listed. Undefined when there is nothing.
 */
function flaggedOnPages(s: BuilderState) {
  const spots = blurrySpots(s.pages, s.photos, { photoId: coverPhotoIdFor(s), style: s.coverStyle, frame: s.coverFrame }).map((x) => ({
    id: x.photoId,
    flag: "blurry" as const,
    where: x.where,
    dpi: Math.round(x.dpi),
  }));
  const listed = new Set(spots.map((x) => x.id));
  const onPages = new Set(s.pages.flatMap((p) => p.slots.map((x) => x.photoId)));
  const small = Array.from(flaggedPhotos(s.photos).entries())
    .filter(([id]) => onPages.has(id) && !listed.has(id))
    .map(([id, flag]) => ({ id, flag }));
  const list = [...spots, ...small].slice(0, 400);
  return list.length ? list : undefined;
}

/* ── sync metadata (localStorage) ─────────────────────────────── */

const META_KEY = "tk_sync_v1";
interface SyncMeta {
  version: number;
  /** ms epoch of our last successful save (or load) of this project */
  savedAt: number;
  /** fingerprint of the last document this device SENT, even if no reply came */
  sent?: string;
}

/**
 * Fingerprint a document, ignoring key order: the server stores it in its
 * schema's order, not the order we sent.
 */
function documentPrint(value: unknown): string {
  const canonical = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(canonical);
    if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      return Object.keys(o)
        .sort()
        .reduce<Record<string, unknown>>((out, k) => {
          if (o[k] !== undefined) out[k] = canonical(o[k]);
          return out;
        }, {});
    }
    return v;
  };
  const json = JSON.stringify(canonical(value));
  let h = 5381;
  for (let i = 0; i < json.length; i++) h = ((h << 5) + h + json.charCodeAt(i)) | 0;
  return `${json.length}-${(h >>> 0).toString(36)}`;
}
function readMeta(projectId: string): SyncMeta | null {
  try {
    const all = JSON.parse(localStorage.getItem(META_KEY) || "{}") as Record<string, SyncMeta>;
    return all[projectId] ?? null;
  } catch {
    return null;
  }
}
function writeMeta(projectId: string, meta: SyncMeta) {
  try {
    const all = JSON.parse(localStorage.getItem(META_KEY) || "{}") as Record<string, SyncMeta>;
    all[projectId] = meta;
    localStorage.setItem(META_KEY, JSON.stringify(all));
  } catch {
    /* ignore */
  }
}

/* ── state ⇄ document mapping ─────────────────────────────────── */

/** The book part of BuilderState (UI-only fields excluded). */
export function toDocument(s: BuilderState): BuilderDocument {
  return {
    v: 1,
    occasion: s.occasion,
    vibe: s.vibe,
    title: s.title,
    // inline data URLs are session-only fallbacks; never persist them
    photos: s.photos.map((p) => ({
      id: p.id,
      label: p.label,
      shade: p.shade,
      url: p.url && !p.url.startsWith("data:") ? p.url : undefined,
      w: p.w,
      h: p.h,
      hd: p.hd,
      fp: p.fp,
      name: p.name,
      taken: p.taken,
    })),
    pages: s.pages.map((pg) => ({
      id: pg.id,
      layout: pg.layout,
      slots: pg.slots.map((sl) => ({
        photoId: sl.photoId,
        fx: sl.fx,
        fy: sl.fy,
        zoom: sl.zoom,
        turn: sl.turn,
        // `|| undefined` rather than the raw value: level is the case for
        // all but a handful of placements in any book, and omitting it
        // keeps a 200-page document from carrying 600 copies of `"tilt":0`.
        tilt: sl.tilt || undefined,
        // a photo's own filter (ADR 040); absent follows the book's
        filter: sl.filter,
      })),
      caption: pg.caption,
      // Named explicitly, like every other field: the document schema is
      // non-strict, so anything not listed here is stripped in silence
      // and the user's edit is gone after one server round-trip.
      mirror: pg.mirror,
      bg: pg.bg ?? undefined,
      // a grid page's slot rectangles; without them it would print full-bleed
      frames: pg.frames?.map((f) => ({ x: f.x, y: f.y, w: f.w, h: f.h })),
    })),
    themeId: s.themeId,
    pageColor: s.pageColor,
    fontId: s.fontId,
    edge: s.edge,
    subtitle: s.subtitle,
    captionsHidden: s.captionsHidden,
    density: s.density,
    coverStyle: s.coverStyle,
    coverPattern: s.coverStyle === "pattern" ? s.coverPattern : undefined,
    coverFrame: s.coverFrame ?? undefined,
    photoFilter: s.photoFilter ?? undefined,
    customized: s.customized,
    voice: s.voice,
    qty: s.qty,
    binding: s.binding,
    finish: s.finish,
    // the photo that prints, resolved here so the server needn't guess
    coverPhotoId: coverPhotoIdFor(s),
    coverAuto: s.coverPhotoId === null,
    removedPhotoIds: s.removedPhotoIds.length ? s.removedPhotoIds : undefined,
    flagged: flaggedOnPages(s),
  };
}

export function fromDocument(d: BuilderDocument): Partial<BuilderState> {
  return {
    occasion: d.occasion,
    vibe: d.vibe,
    title: d.title,
    // normalizeMediaUrl: older books point at a public bucket that's going private
    photos: d.photos.map((p) => ({ id: p.id, label: p.label, shade: p.shade, url: normalizeMediaUrl(p.url), w: p.w, h: p.h, hd: p.hd, fp: p.fp, name: p.name, taken: p.taken })),
    pages: d.pages.map((pg) => ({
      id: pg.id,
      layout: pg.layout,
      slots: pg.slots.map((s) => ({ ...s })),
      caption: pg.caption,
      mirror: pg.mirror,
      bg: pg.bg ?? null,
      ...(pg.frames ? { frames: pg.frames.map((f) => ({ ...f })) } : null),
    })),
    themeId: d.themeId,
    // A document written before page colours existed has no field here;
    // `?? THEME_COLOUR` keeps it on the theme's own page rather than
    // patching `undefined` over the state's default.
    pageColor: d.pageColor ?? THEME_COLOUR,
    // pre-v2 documents have none of these; defaults = the pre-v2 look
    fontId: d.fontId ?? "classic",
    edge: d.edge ?? "clean",
    subtitle: d.subtitle ?? null,
    captionsHidden: d.captionsHidden ?? false,
    density: d.density,
    coverStyle: d.coverStyle,
    coverPattern: d.coverPattern ?? "floral",
    coverFrame: d.coverFrame ?? null,
    photoFilter: d.photoFilter ?? null,
    customized: d.customized ?? "none",
    voice: d.voice,
    qty: d.qty,
    binding: d.binding,
    finish: d.finish ?? DEFAULT_FINISH,
    // "let us pick" stays ours; a book saved before the choice keeps its first photo
    coverPhotoId: d.coverAuto ? null : (d.coverPhotoId ?? d.photos[0]?.id ?? null),
    removedPhotoIds: d.removedPhotoIds ?? [],
  };
}

/** Where to land when resuming a server document. */
function resumeScreen(d: BuilderDocument): BuilderState["screen"] {
  if (d.pages.length > 1) return "preview";
  if (d.photos.length > 0) return "upload";
  return "quiz";
}

/* ── the hook ─────────────────────────────────────────────────── */

export type SyncStatus = "idle" | "saving" | "saved" | "error";

interface ServerProject {
  id: string;
  document: BuilderDocument | null;
  documentVersion: number;
  updatedAt: string;
}

export function useBuilderSync(state: BuilderState, set: (patch: Partial<BuilderState>) => void) {
  const { toast } = useToast();
  const [status, setStatus] = useState<SyncStatus>("idle");
  const lastSent = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inflight = useRef(false);
  const loadedRef = useRef(false);
  // latest state for the debounced save closure
  const stateRef = useRef(state);
  stateRef.current = state;

  const adopt = (project: ServerProject) => {
    if (!project.document) return;
    const patch = fromDocument(project.document);
    set({ ...patch, projectId: project.id, screen: resumeScreen(project.document), pos: 0 });
    writeMeta(project.id, { version: project.documentVersion, savedAt: Date.now() });
    lastSent.current = JSON.stringify(project.document);
  };

  const fetchProject = async (id: string, retried = false): Promise<ServerProject | null> => {
    const res = await fetch(`/api/projects/${id}`, { credentials: "include" });
    if (res.status === 401 && !retried) {
      // no session at all (new browser, cleared cookies) → guest session,
      // then the 404 branch below can redeem the claim token
      const { ensureSession } = await import("@/features/auth/client");
      if (await ensureSession()) return fetchProject(id, true);
      return null;
    }
    if (res.status === 404) {
      // session may have lost it — try the claim token once
      const token = getClaim(id);
      if (token) {
        try {
          const claimed = await apiRequest("POST", `/api/projects/${id}/claim`, { claimToken: token });
          forgetClaim(id);
          return (await claimed.json()) as ServerProject;
        } catch {
          return null;
        }
      }
      return null;
    }
    if (!res.ok) return null;
    return (await res.json()) as ServerProject;
  };

  /* 1 + 2: resume / reconcile once on mount */
  useEffect(() => {
    if (loadedRef.current) return;
    loadedRef.current = true;
    const params = new URLSearchParams(window.location.search);
    const wanted = params.get("project");
    (async () => {
      if (wanted) {
        const project = await fetchProject(wanted);
        if (project?.document) {
          adopt(project);
        } else if (project) {
          // project exists but nothing saved yet — just attach to it
          set({ projectId: project.id });
        } else {
          toast({ title: "That book isn't available", description: "It may have been deleted or belong to another account." });
        }
        params.delete("project");
        const qs = params.toString();
        window.history.replaceState(null, "", window.location.pathname + (qs ? `?${qs}` : ""));
        return;
      }
      const localId = stateRef.current.projectId;
      if (!localId) return;
      const project = await fetchProject(localId);
      if (!project) return;
      const meta = readMeta(localId);
      const serverAt = new Date(project.updatedAt).getTime();
      // A save sent as the page closed reaches the server but its reply never
      // comes back, so the server looks newer than our last confirmed save. If
      // what's there is what this device sent, it's ours: adopting it would
      // throw away anything newer here and blame "another device" for it.
      if (project.document && meta?.sent && documentPrint(project.document) === meta.sent) {
        writeMeta(localId, { version: project.documentVersion, savedAt: Date.now(), sent: meta.sent });
        return;
      }
      // server newer than our last save by a margin → edited elsewhere
      if (project.document && (!meta || serverAt > meta.savedAt + 2000)) {
        if (meta) toast({ title: "Loaded your latest changes", description: "This book was edited on another device." });
        adopt(project);
      } else if (project.document) {
        lastSent.current = JSON.stringify(toDocument(stateRef.current));
      }
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /* 3: debounced autosave */
  const docJson = state.projectId ? JSON.stringify(toDocument(state)) : null;
  useEffect(() => {
    if (!docJson || !state.projectId) return;
    if (docJson === lastSent.current) return;
    // nothing worth saving until there's a title or a photo
    if (!state.title.trim() && state.photos.length === 0) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void save(), 1500);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [docJson, state.projectId]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (retried = false): Promise<void> => {
    const s = stateRef.current;
    const projectId = s.projectId;
    if (!projectId || inflight.current) return;
    const document = toDocument(s);
    const json = JSON.stringify(document);
    if (json === lastSent.current) return;
    inflight.current = true;
    setStatus("saving");
    const meta = readMeta(projectId);
    const version = meta?.version ?? 0;
    const sent = documentPrint(document);
    writeMeta(projectId, { version, savedAt: meta?.savedAt ?? 0, sent });
    try {
      const res = await fetch(`/api/projects/${projectId}/document`, {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ document, documentVersion: version }),
      });
      if (res.ok) {
        const data = (await res.json()) as { documentVersion: number };
        writeMeta(projectId, { version: data.documentVersion, savedAt: Date.now(), sent });
        lastSent.current = json;
        setStatus("saved");
        return;
      }
      if (res.status === 409) {
        const data = (await res.json()) as { documentVersion: number; document: BuilderDocument | null; updatedAt: string };
        if (data.document) {
          adopt({ id: projectId, document: data.document, documentVersion: data.documentVersion, updatedAt: data.updatedAt });
          toast({ title: "Updated from another device", description: "We loaded the newer version of this book." });
        } else {
          writeMeta(projectId, { version: data.documentVersion, savedAt: 0 });
        }
        setStatus("saved");
        return;
      }
      if ((res.status === 401 || res.status === 404) && !retried) {
        // 401: no session (cookie gone) → guest session; 404: session
        // doesn't own it → claim. Then retry exactly once.
        const { ensureSession } = await import("@/features/auth/client");
        await ensureSession();
        if (res.status === 404 || getClaim(projectId)) {
          const token = getClaim(projectId);
          if (token) {
            await apiRequest("POST", `/api/projects/${projectId}/claim`, { claimToken: token }).then(() => forgetClaim(projectId)).catch(() => undefined);
          }
        }
        inflight.current = false;
        return save(true);
      }
      setStatus("error");
    } catch {
      setStatus("error"); // offline — the local draft still has everything
    } finally {
      inflight.current = false;
    }
  };

  // flush a pending save when the tab goes to the background
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden" && timer.current) {
        clearTimeout(timer.current);
        void save();
      }
    };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return { status };
}

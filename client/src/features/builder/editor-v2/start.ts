/**
 * Where the v2 editor opens: the front cover, unless a screen asked for a
 * page (step 6's "Fix" next to "Page 3 will print blurry", ADR 036).
 *
 * A tiny module of its own so step 6 can set it without loading the editor's
 * code, which is split into its own chunk. Read once, when the editor mounts.
 */
let next: number | null = null;

/** Open the editor on this page (0-based index into pages), or null for the cover. */
export function openEditorAt(pageIndex: number | null): void {
  next = pageIndex;
}

/** The page asked for, if any. Read without forgetting: React may run a state initialiser twice. */
export const editorStart = (): number | null => next;

/** Forget it once the editor is up, so the next visit starts on the cover again. */
export function clearEditorStart(): void {
  next = null;
}

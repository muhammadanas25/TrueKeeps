/**
 * Checks for what changed between two copies of a book (shared/book-diff.ts,
 * ADR 042), the words on the admin order page's "changed the album" card.
 *
 *   - a copy that only went through a save round trip (keys in another
 *     order, empty values, the flagged list) is the same book
 *   - a moved photo names its page; a new title names the cover; a new font
 *     is "Style"; hiding captions is "Captions"; a new finish is "Paper finish"
 *   - pages added or removed are counted, and changedPages lists them
 *
 * Run:
 *   npx tsx shared/book-diff.test.ts
 */

import assert from "node:assert/strict";
import type { BuilderDocument } from "./document";
import { bookChanges, changedPages, sameBook } from "./book-diff";

const page = (id: string, photoId: string, fx = 0.5) => ({ id, layout: "single", caption: "", slots: [{ photoId, fx, fy: 0.5, zoom: 1, turn: 0 }] });
const book = (over: Partial<Record<string, unknown>> = {}) =>
  ({
    v: 1,
    occasion: "wedding",
    vibe: "warm",
    title: "Us",
    photos: [],
    pages: [page("p1", "a"), page("p2", "b"), page("p3", "c")],
    themeId: "gallery",
    density: "balanced",
    coverStyle: "classic",
    ...over,
  }) as unknown as BuilderDocument;

const ordered = book();

// the same book, saved again: other key order, an empty subtitle, a flagged list
const resaved = JSON.parse(JSON.stringify({ coverStyle: "classic", ...book({ subtitle: null, flagged: [{ id: "a", flag: "blurry" }] }) }));
assert.equal(sameBook(ordered, resaved), true, "a save round trip is the same book");
assert.deepEqual(bookChanges(ordered, resaved), []);

// a photo moved on the second page
const moved = book({ pages: [page("p1", "a"), page("p2", "b", 0.3), page("p3", "c")] });
assert.deepEqual(bookChanges(ordered, moved), ["Page 2"]);
assert.deepEqual(changedPages(ordered, moved), [1]);

// a new title and a new font
assert.deepEqual(bookChanges(ordered, book({ title: "Sarah & Mudassir", fontId: "classic" })), ["Cover", "Style"]);

// captions hidden, a new paper finish
assert.deepEqual(bookChanges(ordered, book({ captionsHidden: true, finish: "matte" })), ["Captions", "Paper finish"]);

// two pages added, the last page swapped
const longer = book({ pages: [page("p1", "a"), page("p2", "b"), page("p3", "z"), page("p4", "d"), page("p5", "e")] });
assert.deepEqual(bookChanges(ordered, longer), ["Page 3", "2 pages added"]);
assert.deepEqual(changedPages(ordered, longer), [2, 3, 4]);

// a page removed
assert.deepEqual(bookChanges(ordered, book({ pages: [page("p1", "a"), page("p2", "b")] })), ["1 page removed"]);

// something else that isn't one of the named groups still counts
assert.deepEqual(bookChanges(ordered, book({ occasion: "travel" })), ["Book details"]);

console.log("book-diff: all checks passed");

# ADR 041: Filters change one photo unless "All photos" is chosen

Date: 2026-12-15
Status: accepted
Amends: ADR 040 (photo filters)

## Context

ADR 040 gave the Filter tab two scopes, "This photo" and "Every photo".
"This photo" only existed once a photo had been tapped on the page. With
nothing tapped (and always on the cover's first view), the panel fell back
to "Every photo", so the first look a customer tried changed the whole
album.

Owner report, 2026-12-15: "filter is applying to all album only apply to
single photo which is showing or show option to which photo to apply",
then: "keep it default to only one photo then apply to all if explicitly
selected".

## Decision

**One photo is the default; the whole album is an explicit choice.**

The Filter panel opens with a "Photo" row above the looks
(`FilterPanel.tsx`, built in `EditorV2.tsx`):

- one tile per photo on the open spread (both pages on desktop, one page on
  a phone), each drawn in its current look; on the cover, the cover photo;
- an "All photos" tile at the end.

The picked tile is, in order: the photo tapped on the page, else the first
photo showing. It goes back to that default whenever the page turns or the
tapped photo changes, so "All photos" never carries over from an earlier
page. A choice made in the panel is never silently widened.

The look tiles preview the picked photo (the first photo showing, for
"All photos"), so what the customer sees is what they are about to change.

Data is unchanged from ADR 040:

- a single photo writes the placement's `filter` (or `coverFrame.filter`).
  Picking the album's own look clears the override instead of storing a
  copy;
- "All photos" writes the book's `photoFilter` and clears every per-photo
  override, as before. Its hint says how many photos with their own looks
  it will reset.

## Consequences

- A customer can no longer change the whole album by accident. Changing it
  takes one extra tap on "All photos".
- A spread with no photos (a title page) still shows "All photos", so the
  album-wide look is always reachable.
- Print is untouched; it already resolved each photo through
  `effectiveFilter(own, book)`.

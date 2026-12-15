# ADR 042: Staff see a customer's changes made after ordering

Date: 2026-12-15
Status: accepted (built; deploy when the owner says so)

## Context

Order TK-041226-100: the customer approved the updated album (v2, v3), then
made her own adjustments in her album. The owner: "she approved my changes of
approved photos, then make some adjustments which I can't see as admin".

An ordered book has two copies (server/orders/book-update.ts):

- the customer's working copy, `projects.document`, which her editor saves to;
- the order's book, `orders.document_snapshot`, which admin, the Print check
  and the print files read.

Her edits reach the order only through "Update my order" on step 6, and only
when it is allowed (not at the printer, same printed page count, every original
uploaded, no updated album of ours waiting for her). Whenever it isn't pressed or
isn't allowed, nothing on the admin side showed that her copy had changed.

Two more faults found on the way:

1. Approving an updated album copied it over her working copy (b7d10af,
   `pushToProject`) even if she had changed her copy since ordering, so her
   own changes were lost with no history to restore them from.
2. "Update my order" refused an order still awaiting a bank transfer, telling
   her the album was "already with the printer".

## Decision

1. **The order page shows the customer's copy when it differs** from the order's
   book (`customerCopyOf`), on orders that can still change (awaiting payment,
   paid, at the printer). It is a card above the Print check
   (client/src/features/admin/CustomerCopyCard.tsx) that shows:
   - when it was last changed;
   - what changed, in words (`shared/book-diff.ts` `bookChanges`: Cover,
     Page N, Captions, Style, Paper finish, pages added or removed);
   - whether the printed page count, and so the price, changed;
   - what step 6 told the customer, if "Update my order" was refused.
2. **See their version**: both books side by side, one page at a time
   (CustomerCopyCompare.tsx). It is drawn with the builder's own renderer, so it
   looks as the customer sees it. It opens on the changed pages, with "Show
   every page" for the rest. It is lazy-loaded, so the builder's code and CSS
   come only when it is opened.
3. **Use their version** (`useCustomerCopy`): the customer's copy becomes the
   order's next version, with the same steps as "Update my order" (`putOnOrder`).
   - The current book is kept as a version.
   - The order's title and page count follow the new book.
   - A photo request that is still waiting is answered.
   - The team is told, and the customer gets a timeline line.
   - The print files rebuild once the order is paid.

   Unlike the customer's button, staff may do this at the printer (a reprint
   is their call) and with a different page count. The page asks first, and
   any price difference is settled by hand. It is refused while an updated album
   of ours is with the customer or being prepared, and while originals are
   still uploading.
4. **Keep as ordered** (`keepAsOrdered`) hides the card for exactly that copy.
   A fingerprint of it is stored in app_settings
   `customer-copy-kept:<orderId>`, so any later change shows the card again.
5. **An approval no longer overwrites the customer's own changes.**
   `pushToProject(projectId, approved, previous)` replaces her copy only while
   it still equals the order's previous book. If not, her copy is kept and the
   card shows the difference.
6. **"Update my order" also works while a bank transfer is awaited**: nothing
   has been printed. The print file is built when the order is marked paid.

Routes (staff gate as every /api/admin route), in server/routes/customer-copy.ts:

- GET `/api/admin/ops/orders/:id/customer-copy`
- POST `/api/admin/ops/orders/:id/customer-copy/use`
- POST `/api/admin/ops/orders/:id/customer-copy/keep`

The card's data comes with GET `/api/admin/ops/orders/:id` as `customerCopy`.

## Consequences

- No migration. "Keep as ordered" lives in app_settings, which already holds
  per-feature settings.
- Changes the customer made before this release that an approval overwrote
  can't be recovered: the working copy keeps no history.
- `sameBook` moved from server/orders/book-update.ts to shared/book-diff.ts,
  so the admin view and the server compare books the same way.

Tests: `npx tsx shared/book-diff.test.ts`.

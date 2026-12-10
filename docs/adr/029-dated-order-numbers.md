# ADR 029: Dated order numbers, print files named for the customer, order tags

- Status: accepted (owner, 2026-11-30)

## Context

Order numbers were six random letters (`TK-7F3K9Q`). The owner wants to see
from the number when an order came in and roughly how many came that day,
and wants the printer's ZIP to say whose book it is
("customer_name_orderid.zip"). The orders screen is also getting staff
tags (the screen itself is a separate change; the column lands here so the
migration runs once).

## Decision

**Order numbers: `TK-DDMMYY-NNN`** (`shared/order-number.ts`), e.g.
`TK-301126-100` for the first order on 30 November 2026.

- The date is Pakistan time (UTC+5, no daylight saving), not the server's
  UTC clock, so an order at 2 am on 1 December is dated 1 December.
- Each day counts from **100** (owner's choice), so a customer can't tell
  how many orders came before theirs. Past 999 the number just grows.
- Dashes, never slashes: the number goes into links, file names and bank
  transfer references.
- The count lives in `order_counters` (one row per day) and is taken with
  `INSERT … ON CONFLICT (day) DO UPDATE SET last = last + 1 RETURNING last`.
  The row lock makes concurrent checkouts queue for that one statement, so
  no two orders share a number (checked: 20 at once got 100 to 119). The
  unique index on `orders.order_number` stays as the last word, and the
  existing retry takes a fresh number on a clash.
- The number is taken when checkout starts, before payment. An order that
  is never paid keeps its number, so a day's paid orders can have gaps
  (100, 101, 103). The admin's counts of paid orders are unaffected.
- Old orders keep their random numbers. Both shapes are accepted wherever a
  number is matched (`ORDER_NUMBER_RE`, analytics path cleaning).
- Safepay receives the number as free-text metadata; the length change
  doesn't matter there.

**Print file names** (`printFileName`): downloads from the order page are
`Usman_Tariq_TK-301126-104.zip`, `…_interior.pdf`, `…_cover.pdf`, with
`_v2` and up for rebuilds. The name is the person who placed the order,
reduced to plain ASCII letters and digits (accents dropped, other scripts
removed, `customer` when nothing is left), because R2's download header
and the printer's computer need a plain file name. The stored objects keep
their fixed keys (`print/<order>/v<n>/jpegs.zip`); only the download name
changes.

**Tags:** `orders.tags text[] not null default '{}'`, lower-case staff
labels, never shown to customers.

## The orders screens (canvas "Orders, cleaner", approved 2026-11-30)

After the owner's Shopify references:

- The list opens on **All**, one line per order, 50 a page, newest first.
  Each row is **shaded in its status colour** and carries a coloured pill
  (`STATUS_LOOK` in client format.ts): red unpaid, yellow paid (to print),
  orange at the printer, blue shipped, green delivered, grey and crossed out
  when cancelled, refunded or expired. The pill always carries the word,
  so colour is never the only signal; list pills use one short word so all
  twelve columns fit a 1440 px screen (narrower screens scroll the table).
- A "Today at a glance" strip (orders today, paid today with money for the
  Owner only, awaiting payment, to print, at printer, delivered this week).
- Views: All, Needs action, Awaiting payment, Paid to print, At printer,
  Shipped, Delivered, Cancelled. Filters: search, Tag, City, Date.
- Bulk: send to printer, mark delivered, add a tag, remove a tag. Moves
  that don't fit an order's status are skipped and listed back.
- Tags (`shared/order-tags.ts`): lower case, letters/digits/space/-, 24
  characters, 10 per order. Each change is a `tag` order event (staff only:
  the customer API returns only created/status/payment_failed events) and
  an audit row.
- Order page: a "Next step" card under the number with a five-step
  progress bar and the one button for the next move (Payment received,
  Send to printer, Mark shipped with courier and tracking inline, Mark
  delivered). Cancel and Mark refunded moved into "More actions", with
  rebuild and copy-link. Arrows to the newer / older order. Tags card at
  the top of the side column.
- On a phone the list becomes cards with the same colours.

## Consequences

- Migration `0013_order_numbers_and_tags` (additive: one table, one column
  with a default).
- MemStorage keeps its own per-day counter, so dev without a database
  behaves the same.

## Update, 2026-12-10: orders CSV for any dates

The owner asked to "select custom dates then print order csv". On the
Orders page, Export CSV (Owner only) now opens a small panel:

- From and To dates, both days included, read as Pakistan days, the same
  clock as the order numbers (`shared/export-range.ts`, with tests)
- quick picks: last 7, 30 and 90 days (90 is the default)
- a Download button that says how many days the file covers

The route takes `?from=YYYY-MM-DD&to=YYYY-MM-DD`:

- It checks the range again on the server: at most two years, and To not
  before From.
- It names the file `truekeeps-orders-<from>-to-<to>.csv`.
- It records both ends in the audit log.

`?period=` still works for old links.

## Update, 2026-12-11: the Owner can delete an order

The owner asked for an "option for owner only to delete order as some order
are test orders". It is under Order page › More actions › **Delete order…**.

**Who.** Owner only. Ops don't see the item, and the route answers 403.

**Confirming.** You type the order number, in a prompt that suggests
cancelling or refunding a real customer's order instead. The server checks
the number again.

**What it refuses.** An order whose affiliate commission was already paid
out. Deleting it would break that payout's total.

**What goes.** In one transaction:
- the order's payments, print jobs and commissions, which would otherwise
  block the delete
- the order itself, and with it (cascade) its timeline, messages, photo
  requests and revisions

**What stays.**
- Notifications keep their rows, with the order link cleared.
- Stored print files and photos stay in storage.
- The audit log records the number, status, test or live, total, buyer and
  dates ("Deleted an order" in Team › Activity).

**Order numbers.** The day's counter doesn't go back, so a deleted order's
number is never reused.

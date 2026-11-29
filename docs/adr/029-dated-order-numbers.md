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

## Consequences

- Migration `0013_order_numbers_and_tags` (additive: one table, one column
  with a default).
- MemStorage keeps its own per-day counter, so dev without a database
  behaves the same.

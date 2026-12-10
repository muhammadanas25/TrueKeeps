# ADR 037: Email sender, bank-order alert, editable printer message

- Status: accepted (owner, 2026-12-10: "deploy once ready")

## Context

The owner asked, in one message:

1. Check whether we email when a new order is received.
2. Send emails as "The Truekeeps", the name the website uses.
3. Send from order@ instead of hello@.
4. Put the number of sheets in the printer's message, plus everything the
   printer needs (paper, customer name…), and make it editable.

## Decision

**New order received.**
- Customers were already covered:
  - a bank-transfer order gets the bank details at once (in the owner's
    words, ADR 025)
  - a card order gets "confirmed" when it is paid
- The team was not. A bank-transfer order reached the team only after
  someone marked it paid.
- New staff event `order_placed`, "New order, waiting for bank transfer":
  - an email to the admins (the same default recipients as "New paid order")
  - editable and switchable in Admin › Notifications like every other rule
- Card checkouts are still announced only at payment. Most unpaid card
  checkouts are people looking at the price.

**Sender.** `emailSender()` in server/config.ts:
- Every email goes out as `The Truekeeps <order@thetruekeeps.com>`.
- The name is fixed in code, whatever name EMAIL_FROM on Railway carries.
- On our own domain the address is always order@. Resend sends from any
  address on a verified domain, so this needs no DNS change.
- Another domain (a test sender) is kept as given.
- Replies go to EMAIL_REPLY_TO when it is set.

**Printer message.**
- Now a template (`shared/printer-message.ts`), stored in
  `app_settings.printer_message`.
- Edited by the owner under Admin › Notifications › Customer messages ›
  Message to printer, with Insert buttons and a filled-in preview.
- Fill-ins: [Customer Name], [File Name], [Paper] (Luster Matte / Hot
  Glossy), [Order ID], [Sheets], [Pages], [Copies], [Binding], [Order date].
- The default adds `Sheets: [Sheets]` and `Copies: [Copies]` to the spec's
  five lines.
- [Sheets] uses the built ZIP's own sheet count, else pages ÷ 2 rounded up.
- With neither known, [Sheets] stays as the bracket rather than a guessed
  number.

## Investigated, no code change: page colour "not in the printed sheet"

I rebuilt a real order's book with a whole-book colour (Sage) and one
spread in Slate, through the same PDF and sheet-JPEG code:

- Both colours are in the JPEGs:
  - Sage page: 217,225,210
  - Slate page: 80,90,100
- The JPEGs carry an sRGB profile.
- Checkout sends the book as the customer sees it, page colours included,
  and the order keeps it.

So the files are right in general. The next step needs the affected order:

- what its saved book says
- what its ZIP shows

Possible explanations still open:

- the order was placed with the theme's own (near-white) page
- the colour is a very pale tint that the printer's automatic colour
  correction turns white

# ADR 034: A side-drawer menu on phones, and Reviews in the top bar

- Status: accepted, 2026-12-04.
  - On 2026-12-03 the owner said phones need a menu ("maybe a side bar or anything else which looks better") and asked to add Privacy and Reviews.
  - Three options were drawn on the canvas "Truekeeps: Phone menu" (https://claude.ai/artifact/SBcLmPnj7rKsbi4xNpZ4vu).
  - The owner chose A, the side drawer, on 2026-12-04.
- No migration, no API change.

## Context

At 940 px and under, the landing nav hides its links. A phone showed only the logo and the account button, so How it works, Prices, Reviews and the policies could be reached only from the footer.

## Decision

1. **A menu button** (`landing/MobileMenu.tsx`) sits at the right of the nav, after the account button. It shows only where the nav's links are hidden: 940 px and under.
2. **The drawer** is a white panel from the right, 330 px wide (at most 86% of the screen), over the dimmed page. It holds:
   - the site: How it works, The album, Occasions, Prices, Reviews (`/review`), Questions
   - Start my album
   - Your account: My albums, My orders, Account. Guests get a "Sign in" tile that opens the usual sign-in sheet.
   - Questions? WhatsApp us
   - the small print: Privacy, Shipping, Refunds, Cancellations
3. **How it behaves:**
   - Opening adds a history entry, so the phone's Back button closes the menu.
   - The cross, a tap on the dimmed page, and Escape close it through the same entry.
   - A link goes back first and then navigates, so Back never lands on a leftover menu step.
   - Links to home-page sections (`/#how` and the others) scroll there once the home page has drawn.
   - Focus moves to the close button, Tab stays inside the panel, and focus returns to the menu button afterwards.
   - The page doesn't scroll while the menu is open.
   - It slides in, or simply appears with reduced motion.
4. **It renders into `<body>`.** The nav has a backdrop blur, and a blurred parent would pin a fixed panel inside the nav bar.
5. **Desktop:** "Reviews" joins the top bar after Prices. Privacy stays in the footer with the other policies.
6. **Styles:** `landing.css` (`.lp-menu-*`). Every rule has two classes or an element, because of the CSS load-order pitfall.

## Checked

With the production build:
- At 390 px, the menu button shows on `/`, `/review`, a book page and `/questions`, with no sideways scroll.
- The drawer opens with focus on the close button and the page locked.
- Escape, Back and a tap outside each close it, and focus returns to the menu button.
- Prices, How it works (scrolled to its section) and Privacy navigate. Back afterwards goes Prices → Home, with no stray steps.
- At 1366 px, Reviews is in the top bar and the menu button is hidden.
- No console errors.

## Update 2026-12-10: the same six links everywhere

The owner asked: "in header and 3-line menu keep these options only".

- **The links:** How it works, Know your album (`/#book`), Occasions, Reviews, Privacy, FAQs. They are the same in the desktop top bar and the phone menu.
- **Prices** left the top bar. Prices stay reachable from the home page and the footer.
- **The phone menu** now holds those six links and Start my album, nothing else:
  - Sign in and the account stay in the top bar (AccountMenu).
  - WhatsApp help is the floating Help button.
  - The policies are in the footer.
- **Breakpoint:** six links need about 1100 px beside the logo and buttons, so they move into the menu at 1100 px and under (it was 940).
- **Checked:** at 1440 and 1120 px the six links fit without touching the buttons. At 1024 the menu button shows. The phone menu lists exactly the six plus Start my album, and "Know your album" and "FAQs" land in the right place.

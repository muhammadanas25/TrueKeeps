/**
 * Checks for the announcement bar's rules (shared/announcement.ts, docs/adr/035).
 *
 *   - the website gets nothing when the bar is off, and only the messages
 *     that are on, in order, without their on/off flags
 *   - an unreadable stored value shows nothing (never a broken bar)
 *   - links: pages of this site and https:// addresses only
 *   - limits: 90 letters, 10 messages; every message shows 4 seconds, and an
 *     older saved "seconds" is still read and ignored
 *
 * Run:
 *   npx tsx shared/announcement.test.ts
 */

import assert from "node:assert/strict";
import { announcementSchema, isSafeAnnouncementLink, publicAnnouncement } from "./announcement";

const msgs = [
  { id: "a", text: "Free delivery in Karachi", href: "/photo-books", on: true },
  { id: "b", text: "Saved for later", href: null, on: false },
  { id: "c", text: "Order by the 20th for Eid", href: null, on: true },
];

assert.deepEqual(publicAnnouncement({ enabled: true, seconds: 6, messages: msgs }), {
  seconds: 4,
  messages: [
    { id: "a", text: "Free delivery in Karachi", href: "/photo-books" },
    { id: "c", text: "Order by the 20th for Eid", href: null },
  ],
});
assert.deepEqual(publicAnnouncement({ enabled: false, seconds: 6, messages: msgs }).messages, [], "off: nothing");
assert.deepEqual(publicAnnouncement(undefined).messages, [], "never saved: nothing");
assert.deepEqual(publicAnnouncement({ enabled: "yes", messages: msgs }).messages, [], "unreadable: nothing");
assert.equal(publicAnnouncement({ enabled: true, messages: msgs }).seconds, 4, "no seconds saved: still 4");

for (const ok of ["/photo-books", "/review#reviews", "/policies/privacy?x=1", "https://wa.me/923000000000"]) assert.ok(isSafeAnnouncementLink(ok), ok);
for (const bad of ["javascript:alert(1)", "//evil.example", "http://plain.example", "photo-books", "/ with space", ""]) assert.ok(!isSafeAnnouncementLink(bad), bad);

const parse = (patch: Record<string, unknown>) => announcementSchema.safeParse({ enabled: true, seconds: 6, messages: msgs, ...patch });
assert.equal(parse({}).success, true);
assert.equal(parse({ seconds: undefined }).success, true, "seconds no longer needed");
assert.equal(parse({ messages: [{ id: "x", text: "a".repeat(91), href: null, on: true }] }).success, false, "over 90 letters");
assert.equal(parse({ messages: [{ id: "x", text: "   ", href: null, on: true }] }).success, false, "empty");
assert.equal(parse({ messages: [{ id: "x", text: "Hi", href: "javascript:alert(1)", on: true }] }).success, false, "unsafe link");
assert.equal(parse({ messages: Array.from({ length: 11 }, (_, k) => ({ id: String(k), text: "Hi", href: null, on: true })) }).success, false, "over 10");
const blankLink = parse({ messages: [{ id: "x", text: " Hi ", href: "  ", on: true }] });
assert.ok(blankLink.success && blankLink.data.messages[0].href === null && blankLink.data.messages[0].text === "Hi", "blank link and spaces tidied");

console.log("announcement: ok");

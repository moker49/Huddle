import { test } from "node:test";
import assert from "node:assert/strict";
import { formatHuddleMessageDate, formatMessageDay, formatMessageTimestamp, getMessageDayKey } from "../messageDates.js";
test("huddle dates abbreviate the month and omit the current year", () => {
  const now = new Date("2026-07-21T12:00:00");
  assert.equal(formatHuddleMessageDate("2026-07-04T14:46:00", now), "Jul 4");
  assert.equal(formatHuddleMessageDate("2025-07-04T14:46:00", now), "Jul 4, 2025");
});
test("message dates use a local calendar-day key and readable divider label", () => {
  assert.equal(getMessageDayKey("2026-07-04T14:46:00"), "2026-6-4");
  assert.equal(formatMessageDay("2026-07-04T14:46:00", new Date("2026-07-21")), "July 4");
  assert.equal(formatMessageDay("2025-07-04T14:46:00", new Date("2026-07-21")), "July 4, 2025");
});
test("message timestamps show only the time regardless of date", () => {
  const now = new Date("2026-07-21T18:00:00");
  assert.equal(formatMessageTimestamp("2026-07-21T10:20:00", now), "10:20 AM");
  assert.equal(formatMessageTimestamp("2026-07-04T14:46:00", now), "2:46 PM");
  assert.equal(formatMessageTimestamp("2025-07-04T14:46:00", now), "2:46 PM");
});

test("huddle dates transition through relative time and calendar days", () => {
  const now = new Date(2026, 6, 21, 15, 27);
  const ago = (minutes) => new Date(now.getTime() - minutes * 60000);
  assert.equal(formatHuddleMessageDate(new Date(now.getTime() - 59999), now), "now");
  assert.equal(formatHuddleMessageDate(ago(1), now), "1 min");
  assert.equal(formatHuddleMessageDate(ago(2), now), "2 min");
  assert.equal(formatHuddleMessageDate(ago(43), now), "43 min");
  assert.equal(formatHuddleMessageDate(ago(60), now), "2:27 pm");
  assert.equal(formatHuddleMessageDate(new Date(2026, 6, 20, 12), now), "Yesterday");
  assert.equal(formatHuddleMessageDate(new Date(2026, 6, 19, 12), now), "Sunday");
  assert.equal(formatHuddleMessageDate(new Date(2026, 6, 15, 12), now), "Wednesday");
  assert.equal(formatHuddleMessageDate(new Date(2026, 6, 14, 12), now), "Jul 14");
});

test("recent messages retain minute labels across midnight before showing Yesterday", () => {
  const now = new Date(2026, 6, 21, 0, 30);
  assert.equal(formatHuddleMessageDate(new Date(2026, 6, 20, 23, 50), now), "40 min");
  assert.equal(formatHuddleMessageDate(new Date(2026, 6, 20, 23, 30), now), "Yesterday");
});

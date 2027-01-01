import assert from "node:assert/strict";
import test from "node:test";

import {
  isTradingDay,
  previousTradingDay,
  shiftCalendarDate,
} from "../src/lib/market/trading-calendar.ts";
import {
  auctionSessionDate,
  isAfterClose,
  latestCompletedSessionDate,
} from "../src/lib/market/session-date.ts";
import { sessionSlotsForDate } from "../src/lib/market/session.ts";

test("calendar dates shift without timezone drift", () => {
  assert.equal(shiftCalendarDate("2026-01-01", -1), "2025-12-31");
  assert.equal(shiftCalendarDate("2026-01-01", 1), "2026-01-02");
  assert.equal(previousTradingDay("2026-01-05"), "2025-12-31");
});

test("exchange closures are recognized", () => {
  assert.equal(isTradingDay("2026-10-01"), false);
  assert.equal(isTradingDay("2026-10-08"), true);
  assert.equal(isTradingDay("2027-01-01"), false);
  assert.equal(isTradingDay("2027-01-04"), true);
  assert.equal(isTradingDay("2027-02-05"), false);
  assert.equal(isTradingDay("2027-02-15"), true);
});

test("latest completed session uses the prior trading day before close and on holidays", () => {
  assert.equal(
    latestCompletedSessionDate(new Date("2026-01-05T10:00:00+08:00")),
    "2025-12-31",
  );
  assert.equal(
    latestCompletedSessionDate(new Date("2026-01-05T15:06:00+08:00")),
    "2026-01-05",
  );
  assert.equal(
    latestCompletedSessionDate(new Date("2026-01-06T10:00:00+08:00")),
    "2026-01-05",
  );
  assert.equal(
    latestCompletedSessionDate(new Date("2026-10-02T10:00:00+08:00")),
    "2026-09-30",
  );
  assert.equal(
    latestCompletedSessionDate(new Date("2027-01-01T15:36:43+08:00")),
    "2026-12-31",
  );
  assert.equal(
    latestCompletedSessionDate(new Date("2027-02-15T10:00:00+08:00")),
    "2027-02-04",
  );
  assert.equal(
    latestCompletedSessionDate(new Date("2027-02-15T15:06:00+08:00")),
    "2027-02-15",
  );
  assert.equal(isAfterClose(new Date("2027-01-01T10:00:00+08:00")), true);
});

test("auction session stays on the prior trading day until 09:25", () => {
  assert.equal(auctionSessionDate(new Date("2027-01-01T09:00:00+08:00")), "2026-12-31");
  assert.equal(auctionSessionDate(new Date("2027-01-04T09:20:00+08:00")), "2026-12-31");
  assert.equal(auctionSessionDate(new Date("2027-01-04T09:26:00+08:00")), "2027-01-04");
});

test("minute timeline includes the full afternoon from 13:01", () => {
  assert.equal(sessionSlotsForDate("2026-12-31").length, 241);
});

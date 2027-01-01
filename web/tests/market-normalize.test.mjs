import assert from "node:assert/strict";
import test from "node:test";

import {
  applyFirstDayPreClose,
  isTencentSyntheticMiddayPoint,
} from "../src/lib/market/minute-normalize.ts";

function bar(time, close, preClose, pctChg) {
  return {
    time,
    open: close,
    high: close,
    low: close,
    close,
    preClose,
    change: preClose == null ? null : close - preClose,
    pctChg,
    volume: 0,
    amount: 0,
    turnoverRate: null,
    turnoverRateF: null,
    volumeRatio: null,
  };
}

test("five-day baseline uses the previous raw close and keeps later days intact", () => {
  const snapshot = {
    preClose: 1568,
    bars: [
      bar("2026-12-25 09:30", 1531.49, 1568, -2.328),
      bar("2026-12-25 15:00", 1531.49, 1568, -2.328),
      bar("2026-12-28 09:30", 1528, 1531.49, -0.228),
    ],
  };
  const next = applyFirstDayPreClose(snapshot, 5, 1526.75);
  assert.equal(next.preClose, 1568);
  assert.equal(next.bars[0].preClose, 1526.75);
  assert.ok(Math.abs(next.bars[0].change - 4.74) < 1e-9);
  assert.ok(Math.abs(next.bars[0].pctChg - 0.310) < 0.001);
  assert.equal(next.bars[2].preClose, 1531.49);
});

test("one-day preclose is also corrected when the upstream value is missing", () => {
  const snapshot = {
    preClose: null,
    bars: [bar("2026-12-31 09:30", 1567.9, null, null)],
  };
  const next = applyFirstDayPreClose(snapshot, 1, 1568);
  assert.equal(next.preClose, 1568);
  assert.ok(Math.abs(next.bars[0].pctChg - -0.006377) < 0.001);
});

test("Tencent synthetic 13:00 point is identified", () => {
  assert.equal(isTencentSyntheticMiddayPoint("1300"), true);
  assert.equal(isTencentSyntheticMiddayPoint("1301"), false);
  assert.equal(isTencentSyntheticMiddayPoint("1130"), false);
});

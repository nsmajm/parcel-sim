import { test } from "node:test";
import assert from "node:assert/strict";
import { generateArrivals, type ArrivalConfig } from "../src/generate/arrivals.js";

/** Local seeded generator so this test does not depend on the simulator. */
function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

const config: ArrivalConfig = {
  windowStart: "06:00",
  windowEnd: "22:00",
  baseParcelsPerHour: 40,
  parcelsPerOrderWeights: [35, 25, 20, 12, 8],
  followUpDelayMeanHours: 8,
};

function parcelsOnDay(parcels: { arrivalTime: number }[], day: number): number {
  return parcels.filter((p) => Math.floor(p.arrivalTime / 1440) === day).length;
}

test("orders have 1 to 5 parcels and parcels arrive inside the window", () => {
  const { orders, parcels } = generateArrivals(config, 7, 500, createRng(1));
  assert.ok(parcels.length > 3000);
  for (const order of orders) {
    assert.ok(order.parcelIds.length >= 1 && order.parcelIds.length <= 5);
  }
  for (const parcel of parcels) {
    const clock = parcel.arrivalTime % 1440;
    assert.ok(clock >= 360 && clock < 1320, `arrival at clock minute ${clock}`);
    assert.ok(parcel.arrivalTime < 7 * 1440);
  }
});

test("parcels of the same order arrive at different times", () => {
  const { orders, parcels } = generateArrivals(config, 7, 500, createRng(2));
  const byId = new Map(parcels.map((p) => [p.id, p]));
  const multi = orders.filter((o) => o.parcelIds.length > 1);
  assert.ok(multi.length > 0);
  for (const order of multi) {
    const times = new Set(order.parcelIds.map((id) => byId.get(id)!.arrivalTime));
    assert.equal(times.size, order.parcelIds.length);
  }
});

test("the peak multiplier raises arrivals on peak days", () => {
  const peak = { ...config, peak: { multiplier: 4, days: [3, 4, 5] } };
  const { parcels } = generateArrivals(peak, 7, 500, createRng(3));
  const normalDay = parcelsOnDay(parcels, 0);
  const peakDay = parcelsOnDay(parcels, 3);
  assert.ok(peakDay > 2.5 * normalDay, `peak ${peakDay} vs normal ${normalDay}`);
});

test("the same seed gives the same arrivals", () => {
  const a = generateArrivals(config, 7, 500, createRng(42));
  const b = generateArrivals(config, 7, 500, createRng(42));
  assert.deepEqual(a, b);
});

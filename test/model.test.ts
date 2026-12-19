import { test } from "node:test";
import assert from "node:assert/strict";
import { Station, sample, type Distribution } from "../src/model/station.js";
import { parseClock, shiftWindow } from "../src/model/worker.js";
import { createOrder, isReadyToPack } from "../src/model/order.js";

function seq(values: number[]): () => number {
  let i = 0;
  return () => values[i++ % values.length]!;
}

test("station utilisation is busy time over capacity time", () => {
  const station = new Station({
    id: "S1",
    kind: "packing",
    capacity: 2,
    serviceTime: { type: "fixed", value: 1 },
  });
  station.beginService(0);
  station.beginService(10);
  station.endService(20); // one job for 20 min, one for 10 min so far
  station.endService(30); // second job ran 20 min
  // busy job-minutes = 20 + 20 = 40, available = 2 * 100 = 200
  assert.equal(station.utilisation(100), 0.2);
  assert.throws(() => {
    station.beginService(40);
    station.beginService(40);
    station.beginService(40);
  });
});

test("station queue is first in, first out and tracks its maximum", () => {
  const station = new Station({
    id: "S1",
    kind: "receiving",
    capacity: 1,
    serviceTime: { type: "fixed", value: 1 },
  });
  for (let i = 0; i < 3; i++) station.enqueue({ kind: "parcel", parcelId: `P${i}` });
  assert.deepEqual(station.dequeue(), { kind: "parcel", parcelId: "P0" });
  station.enqueue({ kind: "parcel", parcelId: "P3" });
  assert.equal(station.queueLength, 3);
  assert.equal(station.maxQueueLength, 3);
});

test("service time samples stay within their bounds", () => {
  const rand = seq([0.01, 0.37, 0.5, 0.73, 0.99]);
  const dists: Distribution[] = [
    { type: "uniform", min: 2, max: 4 },
    { type: "triangular", min: 1, mode: 2, max: 5 },
  ];
  for (const dist of dists) {
    for (let i = 0; i < 50; i++) {
      const v = sample(dist, rand);
      assert.ok(v >= (dist as { min: number }).min && v <= (dist as { max: number }).max);
    }
  }
  for (let i = 0; i < 50; i++) {
    assert.ok(sample({ type: "exponential", mean: 3 }, rand) >= 0);
    assert.ok(sample({ type: "lognormal", mean: 3, sd: 1 }, rand) > 0);
  }
});

test("clock parsing and overnight shifts", () => {
  assert.equal(parseClock("06:30"), 390);
  assert.throws(() => parseClock("25:00"));
  assert.deepEqual(shiftWindow({ name: "n", start: "22:00", end: "06:00", workers: {} }, 1), {
    start: 1440 + 1320,
    end: 2880 + 360,
  });
});

test("an order is ready to pack only when every parcel is scanned and shelved", () => {
  const order = createOrder(0, "CUST-00001");
  order.parcelIds.push("P1", "P2");
  order.scannedCount = 2;
  order.shelvedCount = 1;
  assert.equal(isReadyToPack(order), false);
  order.shelvedCount = 2;
  assert.equal(isReadyToPack(order), true);
  order.releasedAt = 5;
  assert.equal(isReadyToPack(order), false);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  runSimulation,
  validateScenario,
  type LoggedEvent,
  type Scenario,
  type SimResult,
} from "../src/engine/simulator.js";
import { buildSummary } from "../src/report/summary.js";
import { shiftWindow } from "../src/model/worker.js";

// Compiled tests live in dist/.test/test/, three levels below the project root.
const root = new URL("../../../", import.meta.url);
const SCENARIOS = ["baseline", "peak-week"] as const;
const SEEDS = [1, 7, 42];

function loadScenario(name: string): Scenario {
  const text = readFileSync(new URL(`scenarios/${name}.json`, root), "utf8");
  return validateScenario(JSON.parse(text));
}

interface Run {
  result: SimResult;
  events: LoggedEvent[];
}

const cache = new Map<string, Run>();
function run(name: string, seed: number): Run {
  const key = `${name}:${seed}`;
  let r = cache.get(key);
  if (!r) {
    const events: LoggedEvent[] = [];
    const result = runSimulation(loadScenario(name), seed, { onEvent: (e) => events.push(e) });
    r = { result, events };
    cache.set(key, r);
  }
  return r;
}

function forEachRun(fn: (name: string, seed: number, r: Run) => void): void {
  for (const name of SCENARIOS) for (const seed of SEEDS) fn(name, seed, run(name, seed));
}

test("both scenarios run from start to finish without errors", () => {
  for (const name of SCENARIOS) {
    const { result, events } = run(name, 1);
    assert.ok(result.parcels.length > 3000, `${name}: ${result.parcels.length} parcels`);
    assert.ok(result.boxes.some((b) => b.shippedAt !== undefined), `${name}: nothing shipped`);
    assert.equal(result.pickupTimes.length, result.scenario.days);
    assert.ok(events.length > 0);
    const last = events[events.length - 1]!;
    assert.ok(last.time <= result.endTime);
  }
});

test("conservation: parcels received = packed + still in the warehouse", () => {
  forEachRun((name, seed, { result }) => {
    const received = result.parcels.filter((p) => p.arrivedAt !== undefined);
    const packed = received.filter((p) => p.status === "packed");
    // Counted from each parcel's own state, not by subtraction.
    const inWarehouse = received.filter((p) => p.status !== "packed");
    const label = `${name} seed ${seed}`;
    assert.equal(received.length, packed.length + inWarehouse.length, label);

    const summary = buildSummary(result);
    assert.equal(summary.parcelsReceived, received.length, label);
    assert.equal(summary.parcelsPacked, packed.length, label);
    assert.equal(summary.parcelsInWarehouseAtEnd, inWarehouse.length, label);

    // A parcel that never arrived must not have been processed.
    for (const p of result.parcels) {
      if (p.arrivedAt === undefined) assert.equal(p.status, "expected", `${label} ${p.id}`);
    }
  });
});

test("no box leaves before all of its parcels have been packed", () => {
  forEachRun((name, seed, { result }) => {
    const parcels = new Map(result.parcels.map((p) => [p.id, p]));
    const orders = new Map(result.orders.map((o) => [o.id, o]));
    for (const box of result.boxes) {
      const label = `${name} seed ${seed} ${box.id}`;
      const order = orders.get(box.orderId)!;
      assert.deepEqual([...box.parcelIds].sort(), [...order.parcelIds].sort(), label);
      for (const id of box.parcelIds) {
        const p = parcels.get(id)!;
        assert.ok(p.packedAt !== undefined, `${label}: ${id} not packed`);
        assert.equal(p.boxId, box.id, label);
        if (box.shippedAt !== undefined) {
          assert.ok(p.packedAt <= box.shippedAt, `${label}: ${id} packed after the box left`);
        }
      }
      if (box.shippedAt !== undefined) {
        assert.ok(box.stagedAt !== undefined && box.stagedAt <= box.shippedAt, label);
        assert.ok(result.pickupTimes.includes(box.shippedAt), `${label}: left outside a pickup`);
      }
    }
    // No parcel leaves without a box.
    for (const p of result.parcels) {
      if (p.shippedAt !== undefined) assert.ok(p.boxId !== undefined, `${name} seed ${seed} ${p.id}`);
    }
  });
});

test("no station's utilisation goes above 100%", () => {
  forEachRun((name, seed, { result, events }) => {
    for (const s of result.stations) {
      const u = s.utilisation(result.endTime);
      assert.ok(u >= 0 && u <= 1, `${name} seed ${seed} ${s.id}: ${u}`);
    }
    // Independent check from the event log: jobs in service never exceed capacity.
    const capacity = new Map(result.stations.map((s) => [s.id, s.capacity]));
    const inService = new Map<string, number>();
    for (const e of events) {
      if (e.type !== "serviceStarted" && e.type !== "serviceFinished") continue;
      const id = e.stationId as string;
      const n = (inService.get(id) ?? 0) + (e.type === "serviceStarted" ? 1 : -1);
      assert.ok(n >= 0 && n <= capacity.get(id)!, `${name} seed ${seed} ${id}: ${n} in service`);
      inService.set(id, n);
    }
  });
});

test("events are logged in time order", () => {
  forEachRun((name, seed, { events }) => {
    for (let i = 1; i < events.length; i++) {
      assert.ok(events[i - 1]!.time <= events[i]!.time, `${name} seed ${seed} at ${i}`);
    }
  });
});

test("workers only serve stations in their own area, and only on shift", () => {
  forEachRun((name, seed, { result, events }) => {
    const area = new Map(result.workers.map((w) => [w.id, w.area]));
    const shiftOf = new Map(result.workers.map((w) => [w.id, w.shift]));
    const shifts = new Map(result.scenario.shifts.map((s) => [s.name, s]));
    const stationArea = new Map(result.stations.map((s) => [s.id, s.area]));
    const onShift = (workerId: string, time: number): boolean => {
      const shift = shifts.get(shiftOf.get(workerId)!)!;
      for (let day = 0; day < result.scenario.days; day++) {
        const { start, end } = shiftWindow(shift, day);
        if (time >= start && time <= end) return true;
      }
      return false;
    };
    for (const e of events) {
      if (e.type !== "serviceStarted") continue;
      const st = stationArea.get(e.stationId as string);
      if (st === null) {
        assert.equal(e.workerId, undefined);
      } else {
        assert.equal(area.get(e.workerId as string), st, `${name} seed ${seed}`);
        assert.ok(onShift(e.workerId as string, e.time), `${name} seed ${seed} ${e.workerId} off shift`);
      }
    }
  });
});

test("the peak scenario misses more pickups than the baseline", () => {
  for (const seed of SEEDS) {
    const base = buildSummary(run("baseline", seed).result).boxesMissedPickup;
    const peak = buildSummary(run("peak-week", seed).result).boxesMissedPickup;
    assert.ok(peak > base, `seed ${seed}: peak ${peak} vs baseline ${base}`);
  }
});

test("the same seed gives the same run", () => {
  const a = runSimulation(loadScenario("baseline"), 99);
  const b = runSimulation(loadScenario("baseline"), 99);
  assert.deepEqual(buildSummary(a), buildSummary(b));
});

test("invalid scenarios are rejected with a clear message", () => {
  const good = loadScenario("baseline");
  assert.throws(() => validateScenario({ ...good, days: 0 }), /"days"/);
  assert.throws(() => validateScenario({ ...good, pickupTime: "5pm" }), /pickupTime/);
  assert.throws(
    () => validateScenario({ ...good, stations: good.stations.filter((s) => s.kind !== "packing") }),
    /packing/,
  );
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { EventQueue, type SimEvent } from "../src/engine/eventQueue.js";

/** Small local LCG so the test data is the same on every run. */
function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

function event(time: number): SimEvent {
  return { time, type: "parcelArrived", data: {} };
}

function drain(queue: EventQueue): number[] {
  const times: number[] = [];
  for (let e = queue.pop(); e !== undefined; e = queue.pop()) times.push(e.time);
  return times;
}

function assertNonDecreasing(times: number[]): void {
  for (let i = 1; i < times.length; i++) {
    assert.ok(
      times[i - 1]! <= times[i]!,
      `out of order at ${i}: ${times[i - 1]} then ${times[i]}`,
    );
  }
}

test("returns events in time order", () => {
  const rand = lcg(12345);
  const queue = new EventQueue();
  const input: number[] = [];
  for (let i = 0; i < 5000; i++) {
    const time = rand() * 10080; // 7 days in minutes
    input.push(time);
    queue.push(event(time));
  }
  assert.equal(queue.size, input.length);

  const output = drain(queue);
  assert.deepEqual(output, [...input].sort((a, b) => a - b));
  assert.ok(queue.isEmpty());
});

test("keeps time order when pushes and pops are interleaved", () => {
  const rand = lcg(987);
  const queue = new EventQueue();
  let now = 0;
  const popped: number[] = [];
  for (let i = 0; i < 2000; i++) {
    // Like the simulator: new events are never earlier than the current time.
    queue.push(event(now + rand() * 60));
    if (rand() < 0.5) {
      const e = queue.pop()!;
      now = e.time;
      popped.push(e.time);
    }
  }
  popped.push(...drain(queue));
  assertNonDecreasing(popped);
  assert.equal(popped.length, 2000);
});

test("handles events at the same time", () => {
  const queue = new EventQueue();
  for (const t of [5, 1, 5, 3, 1, 5]) queue.push(event(t));
  assert.deepEqual(drain(queue), [1, 1, 3, 5, 5, 5]);
});

test("peek returns the earliest event without removing it", () => {
  const queue = new EventQueue();
  assert.equal(queue.peek(), undefined);
  queue.push(event(10));
  queue.push(event(2));
  assert.equal(queue.peek()?.time, 2);
  assert.equal(queue.size, 2);
});

test("pop on an empty queue returns undefined", () => {
  const queue = new EventQueue();
  assert.equal(queue.pop(), undefined);
  assert.ok(queue.isEmpty());
});

test("rejects non-finite times", () => {
  const queue = new EventQueue();
  assert.throws(() => queue.push(event(Number.NaN)));
  assert.throws(() => queue.push(event(Number.POSITIVE_INFINITY)));
  assert.equal(queue.size, 0);
});

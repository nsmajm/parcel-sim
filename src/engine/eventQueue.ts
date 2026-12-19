/**
 * Timed event queue for the simulator.
 *
 * A binary min-heap ordered by event time (floating-point minutes).
 * Events with the same time have no defined order relative to each other.
 */

export type EventType =
  | "parcelArrived"
  | "serviceStarted"
  | "serviceFinished"
  | "shiftStarted"
  | "shiftEnded"
  | "pickupDeparted";

/** Anything the queue can hold: it only needs a time in minutes. */
export interface Timed {
  time: number;
}

/** A simulation event. `data` carries the type-specific details. */
export interface SimEvent<D = Record<string, unknown>> extends Timed {
  type: EventType;
  data: D;
}

export class EventQueue<T extends Timed = SimEvent> {
  private readonly heap: T[] = [];

  get size(): number {
    return this.heap.length;
  }

  isEmpty(): boolean {
    return this.heap.length === 0;
  }

  /** Add an event. Throws if its time is not a finite number. */
  push(event: T): void {
    if (!Number.isFinite(event.time)) {
      throw new Error(`Event time must be a finite number, got ${event.time}`);
    }
    this.heap.push(event);
    this.siftUp(this.heap.length - 1);
  }

  /** The earliest event, without removing it. */
  peek(): T | undefined {
    return this.heap[0];
  }

  /** Remove and return the earliest event, or undefined if empty. */
  pop(): T | undefined {
    const heap = this.heap;
    const top = heap[0];
    const last = heap.pop();
    if (top === undefined || last === undefined) return undefined;
    if (heap.length > 0) {
      heap[0] = last;
      this.siftDown(0);
    }
    return top;
  }

  private siftUp(index: number): void {
    const heap = this.heap;
    const item = heap[index]!;
    while (index > 0) {
      const parentIndex = (index - 1) >> 1;
      const parent = heap[parentIndex]!;
      if (parent.time <= item.time) break;
      heap[index] = parent;
      index = parentIndex;
    }
    heap[index] = item;
  }

  private siftDown(index: number): void {
    const heap = this.heap;
    const length = heap.length;
    const item = heap[index]!;
    while (true) {
      const left = 2 * index + 1;
      if (left >= length) break;
      const right = left + 1;
      let child = left;
      if (right < length && heap[right]!.time < heap[left]!.time) child = right;
      if (heap[child]!.time >= item.time) break;
      heap[index] = heap[child]!;
      index = child;
    }
    heap[index] = item;
  }
}

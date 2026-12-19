/**
 * The discrete-event simulator for one parcel receiving warehouse.
 *
 * Flow of work:
 *   parcel arrives -> receiving and scanning -> holding shelf (put-away)
 *   -> waits on the shelf until every parcel of its order is there
 *   -> the order is packed into one box -> outbound dock (loading)
 *   -> the box leaves on the next daily pickup.
 *
 * Fixed rules (no routing decisions): a parcel goes to receiving station
 * `parcel.seq % n` and holding station `parcel.seq % n`, an order to packing
 * station `order.seq % n`, a box to outbound station `box.seq % n`.
 *
 * One shared seeded random number generator is used for every random draw:
 * first for the arrivals, then for service times as the run goes.
 */

import { EventQueue, type EventType } from "./eventQueue.js";
import { generateArrivals, type ArrivalConfig } from "../generate/arrivals.js";
import { type Parcel } from "../model/parcel.js";
import {
  createBox,
  isReadyToPack,
  type Box,
  type Customer,
  type Order,
} from "../model/order.js";
import {
  AREAS,
  STATION_KINDS,
  Station,
  sample,
  validateDistribution,
  type Area,
  type Job,
  type Random,
  type StationConfig,
  type StationKind,
} from "../model/station.js";
import {
  createWorkers,
  isAvailable,
  parseClock,
  shiftWindow,
  type ShiftConfig,
  type Worker,
} from "../model/worker.js";

export interface Scenario {
  name: string;
  description?: string;
  days: number;
  customers: number;
  /** Daily pickup, clock time "HH:MM". */
  pickupTime: string;
  arrivals: ArrivalConfig;
  stations: StationConfig[];
  shifts: ShiftConfig[];
}

/** One line of the event log. */
export interface LoggedEvent {
  time: number;
  type: EventType;
  [key: string]: unknown;
}

export interface SimResult {
  scenario: Scenario;
  seed: number;
  /** End of the run in minutes (days * 1440). */
  endTime: number;
  customers: Customer[];
  orders: Order[];
  parcels: Parcel[];
  boxes: Box[];
  stations: Station[];
  workers: Worker[];
  pickupTimes: number[];
  eventsProcessed: number;
}

export interface RunOptions {
  /** Called for every processed event, in processing order. */
  onEvent?: (event: LoggedEvent) => void;
}

type JobEventData = { stationId: string; job: Job; workerId?: string };

type Ev =
  | { time: number; type: "parcelArrived"; data: { parcelId: string } }
  | { time: number; type: "serviceStarted"; data: JobEventData }
  | { time: number; type: "serviceFinished"; data: JobEventData }
  | { time: number; type: "shiftStarted"; data: { shift: string } }
  | { time: number; type: "shiftEnded"; data: { shift: string } }
  | { time: number; type: "pickupDeparted"; data: { day: number } };

/** Mulberry32: a small, fast, seedable generator returning [0, 1). */
export function createRng(seed: number): Random {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function runSimulation(scenario: Scenario, seed: number, options: RunOptions = {}): SimResult {
  return new Simulation(scenario, seed, options).run();
}

class Simulation {
  private readonly rand: Random;
  private readonly queue = new EventQueue<Ev>();
  private readonly endTime: number;
  private readonly pickupClock: number;

  private readonly customers: Customer[];
  private readonly orders: Order[];
  private readonly parcels: Parcel[];
  private readonly boxes: Box[] = [];
  private readonly stations: Station[];
  private readonly workers: Worker[];

  private readonly parcelById = new Map<string, Parcel>();
  private readonly orderById = new Map<string, Order>();
  private readonly boxById = new Map<string, Box>();
  private readonly stationById = new Map<string, Station>();
  private readonly stationsByKind = new Map<StationKind, Station[]>();
  private readonly stationsByArea = new Map<Area, Station[]>();
  private readonly workersByArea = new Map<Area, Worker[]>();
  private readonly workerById = new Map<string, Worker>();

  /** Boxes loaded at the dock, waiting for the next pickup. */
  private staged: Box[] = [];
  private readonly pickupTimes: number[] = [];
  private eventsProcessed = 0;

  constructor(
    private readonly scenario: Scenario,
    private readonly seed: number,
    private readonly options: RunOptions,
  ) {
    this.rand = createRng(seed);
    this.endTime = scenario.days * 1440;
    this.pickupClock = parseClock(scenario.pickupTime);

    const arrivals = generateArrivals(scenario.arrivals, scenario.days, scenario.customers, this.rand);
    this.customers = arrivals.customers;
    this.orders = arrivals.orders;
    this.parcels = arrivals.parcels;
    for (const p of this.parcels) this.parcelById.set(p.id, p);
    for (const o of this.orders) this.orderById.set(o.id, o);

    this.stations = scenario.stations.map((config) => new Station(config));
    for (const kind of STATION_KINDS) this.stationsByKind.set(kind, []);
    for (const area of AREAS) {
      this.stationsByArea.set(area, []);
      this.workersByArea.set(area, []);
    }
    for (const station of this.stations) {
      this.stationById.set(station.id, station);
      this.stationsByKind.get(station.kind)!.push(station);
      if (station.area) this.stationsByArea.get(station.area)!.push(station);
    }

    this.workers = createWorkers(scenario.shifts, AREAS);
    for (const w of this.workers) {
      this.workersByArea.get(w.area)!.push(w);
      this.workerById.set(w.id, w);
    }
  }

  run(): SimResult {
    this.scheduleInitialEvents();

    for (let event = this.queue.peek(); event && event.time <= this.endTime; event = this.queue.peek()) {
      this.queue.pop();
      this.eventsProcessed++;
      this.handle(event);
    }

    return {
      scenario: this.scenario,
      seed: this.seed,
      endTime: this.endTime,
      customers: this.customers,
      orders: this.orders,
      parcels: this.parcels,
      boxes: this.boxes,
      stations: this.stations,
      workers: this.workers,
      pickupTimes: this.pickupTimes,
      eventsProcessed: this.eventsProcessed,
    };
  }

  private scheduleInitialEvents(): void {
    for (const parcel of this.parcels) {
      this.queue.push({ time: parcel.arrivalTime, type: "parcelArrived", data: { parcelId: parcel.id } });
    }
    for (let day = 0; day < this.scenario.days; day++) {
      for (const shift of this.scenario.shifts) {
        const { start, end } = shiftWindow(shift, day);
        this.queue.push({ time: start, type: "shiftStarted", data: { shift: shift.name } });
        this.queue.push({ time: end, type: "shiftEnded", data: { shift: shift.name } });
      }
      const pickup = day * 1440 + this.pickupClock;
      this.pickupTimes.push(pickup);
      this.queue.push({ time: pickup, type: "pickupDeparted", data: { day: day + 1 } });
    }
  }

  private handle(event: Ev): void {
    switch (event.type) {
      case "parcelArrived":
        this.onParcelArrived(event.time, event.data.parcelId);
        break;
      case "serviceStarted":
        this.onServiceStarted(event.time, event.data);
        break;
      case "serviceFinished":
        this.onServiceFinished(event.time, event.data);
        break;
      case "shiftStarted":
        this.onShift(event.time, event.data.shift, true);
        break;
      case "shiftEnded":
        this.onShift(event.time, event.data.shift, false);
        break;
      case "pickupDeparted":
        this.onPickup(event.time, event.data.day);
        break;
    }
  }

  private log(time: number, type: EventType, fields: Record<string, unknown>): void {
    this.options.onEvent?.({ time, type, ...fields });
  }

  private jobFields(data: JobEventData): Record<string, unknown> {
    const { job } = data;
    const id =
      job.kind === "parcel" ? { parcelId: job.parcelId }
      : job.kind === "order" ? { orderId: job.orderId }
      : { boxId: job.boxId };
    return { stationId: data.stationId, ...id, ...(data.workerId ? { workerId: data.workerId } : {}) };
  }

  private pick(kind: StationKind, seq: number): Station {
    const list = this.stationsByKind.get(kind)!;
    return list[seq % list.length]!;
  }

  // --- Event handlers -----------------------------------------------------

  private onParcelArrived(now: number, parcelId: string): void {
    const parcel = this.parcelById.get(parcelId)!;
    parcel.arrivedAt = now;
    parcel.status = "queuedForScan";
    this.log(now, "parcelArrived", { parcelId, orderId: parcel.orderId });
    const station = this.pick("receiving", parcel.seq);
    station.enqueue({ kind: "parcel", parcelId });
    this.dispatch(station, now);
  }

  private onServiceStarted(now: number, data: JobEventData): void {
    const station = this.stationById.get(data.stationId)!;
    const { job } = data;
    if (job.kind === "parcel") {
      this.parcelById.get(job.parcelId)!.status = station.kind === "receiving" ? "scanning" : "shelving";
    } else if (job.kind === "order") {
      for (const id of this.orderById.get(job.orderId)!.parcelIds) {
        this.parcelById.get(id)!.status = "packing";
      }
    }
    const duration = sample(station.serviceTime, this.rand);
    this.log(now, "serviceStarted", { ...this.jobFields(data), duration });
    this.queue.push({ time: now + duration, type: "serviceFinished", data });
  }

  private onServiceFinished(now: number, data: JobEventData): void {
    const station = this.stationById.get(data.stationId)!;
    station.endService(now);
    const worker = data.workerId ? this.workerById.get(data.workerId)! : undefined;
    if (worker) {
      worker.busy = false;
      worker.jobsDone++;
    }
    this.log(now, "serviceFinished", this.jobFields(data));

    const { job } = data;
    switch (station.kind) {
      case "receiving":
        if (job.kind === "parcel") this.afterScan(now, job.parcelId);
        break;
      case "holding":
        if (job.kind === "parcel") this.afterShelve(now, job.parcelId);
        break;
      case "packing":
        if (job.kind === "order") this.afterPack(now, job.orderId);
        break;
      case "outbound":
        if (job.kind === "box") this.afterLoad(now, job.boxId);
        break;
    }

    // The station has a free slot and (maybe) a worker is free again.
    if (station.area) {
      for (const s of this.stationsByArea.get(station.area)!) this.dispatch(s, now);
    } else {
      this.dispatch(station, now);
    }
  }

  private afterScan(now: number, parcelId: string): void {
    const parcel = this.parcelById.get(parcelId)!;
    parcel.scannedAt = now;
    parcel.status = "queuedForShelf";
    this.orderById.get(parcel.orderId)!.scannedCount++;
    const shelf = this.pick("holding", parcel.seq);
    shelf.enqueue({ kind: "parcel", parcelId });
    this.dispatch(shelf, now);
  }

  private afterShelve(now: number, parcelId: string): void {
    const parcel = this.parcelById.get(parcelId)!;
    parcel.shelvedAt = now;
    parcel.status = "onShelf";
    const order = this.orderById.get(parcel.orderId)!;
    order.shelvedCount++;
    if (isReadyToPack(order)) {
      order.releasedAt = now;
      const packing = this.pick("packing", order.seq);
      packing.enqueue({ kind: "order", orderId: order.id });
      this.dispatch(packing, now);
    }
  }

  private afterPack(now: number, orderId: string): void {
    const order = this.orderById.get(orderId)!;
    const box = createBox(this.boxes.length, order, now, this.duePickup(order.lastArrivalTime));
    this.boxes.push(box);
    this.boxById.set(box.id, box);
    order.boxId = box.id;
    for (const id of order.parcelIds) {
      const parcel = this.parcelById.get(id)!;
      parcel.packedAt = now;
      parcel.status = "packed";
      parcel.boxId = box.id;
    }
    const dock = this.pick("outbound", box.seq);
    dock.enqueue({ kind: "box", boxId: box.id });
    this.dispatch(dock, now);
  }

  private afterLoad(now: number, boxId: string): void {
    const box = this.boxById.get(boxId)!;
    box.stagedAt = now;
    this.staged.push(box);
  }

  private onShift(now: number, shiftName: string, starting: boolean): void {
    for (const w of this.workers) {
      if (w.shift === shiftName) w.onShift = starting;
    }
    this.log(now, starting ? "shiftStarted" : "shiftEnded", { shift: shiftName });
    if (starting) {
      for (const station of this.stations) this.dispatch(station, now);
    }
  }

  private onPickup(now: number, day: number): void {
    const leaving = this.staged;
    this.staged = [];
    for (const box of leaving) {
      box.shippedAt = now;
      for (const id of box.parcelIds) this.parcelById.get(id)!.shippedAt = now;
    }
    this.log(now, "pickupDeparted", { day, boxesShipped: leaving.length });
  }

  // --- Dispatching ------------------------------------------------------------

  /** Start as many queued jobs as the station's free slots and free workers allow. */
  private dispatch(station: Station, now: number): void {
    while (station.queueLength > 0 && station.hasFreeSlot()) {
      let worker: Worker | undefined;
      if (station.area) {
        worker = this.workersByArea.get(station.area)!.find(isAvailable);
        if (!worker) return;
        worker.busy = true;
      }
      const job = station.dequeue()!;
      station.beginService(now);
      const data: JobEventData = worker
        ? { stationId: station.id, job, workerId: worker.id }
        : { stationId: station.id, job };
      this.queue.push({ time: now, type: "serviceStarted", data });
    }
  }

  /** The first pickup at or after `time`. */
  private duePickup(time: number): number {
    const day = Math.floor(time / 1440);
    let pickup = day * 1440 + this.pickupClock;
    if (pickup < time) pickup += 1440;
    return pickup;
  }
}

// --- Scenario validation ------------------------------------------------------

function fail(message: string): never {
  throw new Error(`Invalid scenario: ${message}`);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function positiveInt(value: unknown, where: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    fail(`${where} must be a positive integer`);
  }
  return value;
}

function nonNegative(value: unknown, where: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    fail(`${where} must be a number >= 0`);
  }
  return value;
}

function clock(value: unknown, where: string): string {
  if (typeof value !== "string") fail(`${where} must be a clock time "HH:MM"`);
  try {
    parseClock(value);
  } catch {
    fail(`${where} must be a clock time "HH:MM", got "${value}"`);
  }
  return value;
}

/** Check a parsed scenario file and return it typed. Throws on the first problem. */
export function validateScenario(raw: unknown): Scenario {
  if (!isObject(raw)) fail("top level must be a JSON object");
  if (typeof raw.name !== "string" || raw.name === "") fail(`"name" must be a non-empty string`);
  const days = positiveInt(raw.days, `"days"`);
  const customers = positiveInt(raw.customers, `"customers"`);
  const pickupTime = clock(raw.pickupTime, `"pickupTime"`);

  const a = raw.arrivals;
  if (!isObject(a)) fail(`"arrivals" must be an object`);
  const windowStart = clock(a.windowStart, `"arrivals.windowStart"`);
  const windowEnd = clock(a.windowEnd, `"arrivals.windowEnd"`);
  if (parseClock(windowEnd) <= parseClock(windowStart)) {
    fail(`"arrivals.windowEnd" must be after "arrivals.windowStart"`);
  }
  const baseParcelsPerHour = nonNegative(a.baseParcelsPerHour, `"arrivals.baseParcelsPerHour"`);
  const weights = a.parcelsPerOrderWeights;
  if (!Array.isArray(weights) || weights.length !== 5) {
    fail(`"arrivals.parcelsPerOrderWeights" must list 5 weights (orders of 1 to 5 parcels)`);
  }
  weights.forEach((w, i) => nonNegative(w, `"arrivals.parcelsPerOrderWeights[${i}]"`));
  if ((weights as number[]).reduce((s, w) => s + w, 0) <= 0) {
    fail(`"arrivals.parcelsPerOrderWeights" must not all be zero`);
  }
  const followUpDelayMeanHours = nonNegative(a.followUpDelayMeanHours, `"arrivals.followUpDelayMeanHours"`);
  const arrivals: ArrivalConfig = {
    windowStart,
    windowEnd,
    baseParcelsPerHour,
    parcelsPerOrderWeights: weights as ArrivalConfig["parcelsPerOrderWeights"],
    followUpDelayMeanHours,
  };
  if (a.peak !== undefined) {
    const peak = a.peak;
    if (!isObject(peak)) fail(`"arrivals.peak" must be an object`);
    const multiplier = nonNegative(peak.multiplier, `"arrivals.peak.multiplier"`);
    if (!Array.isArray(peak.days)) fail(`"arrivals.peak.days" must be a list of day numbers`);
    for (const d of peak.days) {
      if (typeof d !== "number" || !Number.isInteger(d) || d < 1 || d > days) {
        fail(`"arrivals.peak.days" must contain whole numbers from 1 to ${days}`);
      }
    }
    arrivals.peak = { multiplier, days: peak.days as number[] };
  }

  if (!Array.isArray(raw.stations) || raw.stations.length === 0) {
    fail(`"stations" must be a non-empty list`);
  }
  const ids = new Set<string>();
  const stations: StationConfig[] = raw.stations.map((s: unknown, i: number) => {
    const where = `"stations[${i}]"`;
    if (!isObject(s)) fail(`${where} must be an object`);
    if (typeof s.id !== "string" || s.id === "") fail(`${where}.id must be a non-empty string`);
    if (ids.has(s.id)) fail(`duplicate station id "${s.id}"`);
    ids.add(s.id);
    if (!STATION_KINDS.includes(s.kind as StationKind)) {
      fail(`${where}.kind must be one of ${STATION_KINDS.join(", ")}`);
    }
    let serviceTime;
    try {
      serviceTime = validateDistribution(s.serviceTime, `${where}.serviceTime`);
    } catch (err) {
      fail((err as Error).message);
    }
    return {
      id: s.id,
      kind: s.kind as StationKind,
      capacity: positiveInt(s.capacity, `${where}.capacity`),
      serviceTime,
    };
  });
  for (const kind of STATION_KINDS) {
    if (!stations.some((s) => s.kind === kind)) fail(`needs at least one "${kind}" station`);
  }

  if (!Array.isArray(raw.shifts) || raw.shifts.length === 0) fail(`"shifts" must be a non-empty list`);
  const shiftNames = new Set<string>();
  const shifts: ShiftConfig[] = raw.shifts.map((s: unknown, i: number) => {
    const where = `"shifts[${i}]"`;
    if (!isObject(s)) fail(`${where} must be an object`);
    if (typeof s.name !== "string" || s.name === "") fail(`${where}.name must be a non-empty string`);
    if (shiftNames.has(s.name)) fail(`duplicate shift name "${s.name}"`);
    shiftNames.add(s.name);
    if (!isObject(s.workers)) fail(`${where}.workers must be an object`);
    const workers: Partial<Record<Area, number>> = {};
    for (const [area, count] of Object.entries(s.workers)) {
      if (!AREAS.includes(area as Area)) fail(`${where}.workers has unknown area "${area}"`);
      const n = nonNegative(count, `${where}.workers.${area}`);
      if (!Number.isInteger(n)) fail(`${where}.workers.${area} must be a whole number`);
      workers[area as Area] = n;
    }
    return { name: s.name, start: clock(s.start, `${where}.start`), end: clock(s.end, `${where}.end`), workers };
  });
  for (const area of AREAS) {
    if (!shifts.some((s) => (s.workers[area] ?? 0) > 0)) fail(`no shift has any "${area}" workers`);
  }

  const scenario: Scenario = { name: raw.name, days, customers, pickupTime, arrivals, stations, shifts };
  if (typeof raw.description === "string") scenario.description = raw.description;
  return scenario;
}

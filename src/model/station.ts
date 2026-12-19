/**
 * Stations: receiving and scanning, holding shelf, packing, outbound dock.
 *
 * A station serves jobs from a FIFO queue. `capacity` is how many jobs it can
 * serve at once. Stations in a worker area also need a free worker from that
 * area for each job; the holding shelf needs no worker.
 */

export type StationKind = "receiving" | "holding" | "packing" | "outbound";
export type Area = "receiving" | "packing" | "outbound";

export const STATION_KINDS: readonly StationKind[] = ["receiving", "holding", "packing", "outbound"];
export const AREAS: readonly Area[] = ["receiving", "packing", "outbound"];

/** Returns a uniform random number in [0, 1). */
export type Random = () => number;

export type Distribution =
  | { type: "fixed"; value: number }
  | { type: "uniform"; min: number; max: number }
  | { type: "triangular"; min: number; mode: number; max: number }
  | { type: "exponential"; mean: number }
  | { type: "lognormal"; mean: number; sd: number };

export interface StationConfig {
  id: string;
  kind: StationKind;
  capacity: number;
  /** Service time in minutes. */
  serviceTime: Distribution;
}

export type Job =
  | { kind: "parcel"; parcelId: string }
  | { kind: "order"; orderId: string }
  | { kind: "box"; boxId: string };

export function areaForKind(kind: StationKind): Area | null {
  return kind === "holding" ? null : kind;
}

/** Draw a service time in minutes. Never negative. */
export function sample(dist: Distribution, rand: Random): number {
  switch (dist.type) {
    case "fixed":
      return dist.value;
    case "uniform":
      return dist.min + (dist.max - dist.min) * rand();
    case "triangular": {
      const { min, mode, max } = dist;
      if (max === min) return min;
      const u = rand();
      const split = (mode - min) / (max - min);
      return u < split
        ? min + Math.sqrt(u * (max - min) * (mode - min))
        : max - Math.sqrt((1 - u) * (max - min) * (max - mode));
    }
    case "exponential":
      return -dist.mean * Math.log(1 - rand());
    case "lognormal": {
      const sigma2 = Math.log(1 + (dist.sd * dist.sd) / (dist.mean * dist.mean));
      const mu = Math.log(dist.mean) - sigma2 / 2;
      return Math.exp(mu + Math.sqrt(sigma2) * standardNormal(rand));
    }
  }
}

function standardNormal(rand: Random): number {
  // Box-Muller; 1 - rand() keeps the log argument in (0, 1].
  const u1 = 1 - rand();
  const u2 = rand();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

/** Throws with a readable message if the distribution is not usable. */
export function validateDistribution(dist: unknown, where: string): Distribution {
  const d = dist as Record<string, unknown> | null;
  const num = (key: string, min = 0): number => {
    const v = d?.[key];
    if (typeof v !== "number" || !Number.isFinite(v) || v < min) {
      throw new Error(`${where}: "${key}" must be a number >= ${min}`);
    }
    return v;
  };
  switch (d?.type) {
    case "fixed":
      return { type: "fixed", value: num("value") };
    case "uniform": {
      const min = num("min");
      const max = num("max");
      if (max < min) throw new Error(`${where}: "max" must be >= "min"`);
      return { type: "uniform", min, max };
    }
    case "triangular": {
      const min = num("min");
      const mode = num("mode");
      const max = num("max");
      if (!(min <= mode && mode <= max)) {
        throw new Error(`${where}: need min <= mode <= max`);
      }
      return { type: "triangular", min, mode, max };
    }
    case "exponential":
      return { type: "exponential", mean: num("mean", Number.MIN_VALUE) };
    case "lognormal":
      return { type: "lognormal", mean: num("mean", Number.MIN_VALUE), sd: num("sd") };
    default:
      throw new Error(
        `${where}: "type" must be one of fixed, uniform, triangular, exponential, lognormal`,
      );
  }
}

export class Station {
  readonly id: string;
  readonly kind: StationKind;
  readonly area: Area | null;
  readonly capacity: number;
  readonly serviceTime: Distribution;

  /** Jobs currently in service. Never above capacity. */
  busy = 0;
  maxQueueLength = 0;
  jobsStarted = 0;
  jobsFinished = 0;

  private readonly queue: Job[] = [];
  private head = 0;
  private busyArea = 0; // integral of `busy` over time, in job-minutes
  private lastChange = 0;

  constructor(config: StationConfig) {
    this.id = config.id;
    this.kind = config.kind;
    this.area = areaForKind(config.kind);
    this.capacity = config.capacity;
    this.serviceTime = config.serviceTime;
  }

  get queueLength(): number {
    return this.queue.length - this.head;
  }

  hasFreeSlot(): boolean {
    return this.busy < this.capacity;
  }

  enqueue(job: Job): void {
    this.queue.push(job);
    this.maxQueueLength = Math.max(this.maxQueueLength, this.queueLength);
  }

  dequeue(): Job | undefined {
    if (this.head >= this.queue.length) return undefined;
    const job = this.queue[this.head++];
    if (this.head > 1024 && this.head * 2 > this.queue.length) {
      this.queue.splice(0, this.head);
      this.head = 0;
    }
    return job;
  }

  beginService(now: number): void {
    if (this.busy >= this.capacity) {
      throw new Error(`Station ${this.id} is already at capacity ${this.capacity}`);
    }
    this.advance(now);
    this.busy++;
    this.jobsStarted++;
  }

  endService(now: number): void {
    if (this.busy <= 0) throw new Error(`Station ${this.id} has no job in service`);
    this.advance(now);
    this.busy--;
    this.jobsFinished++;
  }

  /** Busy job-minutes divided by available job-minutes over [0, endTime]. */
  utilisation(endTime: number): number {
    if (endTime <= 0) return 0;
    const area = this.busyArea + this.busy * Math.max(0, endTime - this.lastChange);
    return area / (this.capacity * endTime);
  }

  private advance(now: number): void {
    this.busyArea += this.busy * (now - this.lastChange);
    this.lastChange = now;
  }
}

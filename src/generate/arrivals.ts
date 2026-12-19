/**
 * Synthetic customers, orders and parcel arrivals.
 *
 * Parcels arrive only inside a daily arrival window (for example 06:00 to
 * 22:00). Inside the window, orders start as a Poisson process whose rate is
 * the base parcel rate times the day's peak multiplier, divided by the mean
 * order size. The first parcel of an order arrives when the order starts; the
 * others follow after random delays, so parcels of one order arrive at
 * different times. Delays are counted in window time, so a delay that runs
 * past the window's close carries over into the next day's window. Parcels
 * that would arrive after the last day are never generated.
 *
 * All identifiers are synthetic (CUST-00001, ORD-000001, P-000001).
 */

import { createParcel, type Parcel } from "../model/parcel.js";
import { createCustomer, createOrder, type Customer, type Order } from "../model/order.js";
import type { Random } from "../model/station.js";
import { parseClock } from "../model/worker.js";

export interface ArrivalConfig {
  /** Daily arrival window, clock times "HH:MM". */
  windowStart: string;
  windowEnd: string;
  /** Average parcels per hour inside the window on a normal day. */
  baseParcelsPerHour: number;
  /** Relative weights of orders having 1, 2, 3, 4 or 5 parcels. */
  parcelsPerOrderWeights: [number, number, number, number, number];
  /** Mean delay (hours of window time) between an order's parcels. */
  followUpDelayMeanHours: number;
  /** Optional peak: multiply the rate on these days (1-based). */
  peak?: { multiplier: number; days: number[] };
}

export interface Arrivals {
  customers: Customer[];
  orders: Order[];
  /** Sorted by arrival time. */
  parcels: Parcel[];
}

export function rateMultiplier(config: ArrivalConfig, day: number): number {
  return config.peak && config.peak.days.includes(day + 1) ? config.peak.multiplier : 1;
}

export function meanOrderSize(weights: readonly number[]): number {
  const total = weights.reduce((a, b) => a + b, 0);
  return weights.reduce((sum, w, i) => sum + w * (i + 1), 0) / total;
}

function exponential(mean: number, rand: Random): number {
  return -mean * Math.log(1 - rand());
}

function pickWeighted(weights: readonly number[], rand: Random): number {
  const total = weights.reduce((a, b) => a + b, 0);
  let r = rand() * total;
  for (let i = 0; i < weights.length; i++) {
    r -= weights[i]!;
    if (r < 0) return i;
  }
  return weights.length - 1;
}

export function generateArrivals(
  config: ArrivalConfig,
  days: number,
  customerCount: number,
  rand: Random,
): Arrivals {
  const windowStart = parseClock(config.windowStart);
  const windowLength = parseClock(config.windowEnd) - windowStart;
  if (windowLength <= 0) throw new Error("Arrival window must end after it starts");
  const totalWindow = days * windowLength;

  // Map window time (minutes counted only inside windows) to clock time.
  const toClock = (windowTime: number): number => {
    const day = Math.floor(windowTime / windowLength);
    return day * 1440 + windowStart + (windowTime - day * windowLength);
  };

  const customers = Array.from({ length: customerCount }, (_, i) => createCustomer(i));
  const orders: Order[] = [];
  const pending: { orderIndex: number; time: number }[] = [];

  const meanSize = meanOrderSize(config.parcelsPerOrderWeights);
  const orderRate = (day: number) =>
    (config.baseParcelsPerHour / 60) * rateMultiplier(config, day) / meanSize;
  let maxRate = 0;
  for (let d = 0; d < days; d++) maxRate = Math.max(maxRate, orderRate(d));
  const followUpMean = config.followUpDelayMeanHours * 60;

  // Non-homogeneous Poisson order starts, by thinning.
  let t = 0;
  while (maxRate > 0) {
    t += exponential(1 / maxRate, rand);
    if (t >= totalWindow) break;
    const day = Math.floor(t / windowLength);
    if (rand() * maxRate >= orderRate(day)) continue;

    const customer = customers[Math.floor(rand() * customers.length)]!;
    const order = createOrder(orders.length, customer.id);
    const size = pickWeighted(config.parcelsPerOrderWeights, rand) + 1;
    const orderIndex = orders.length;
    orders.push(order);

    pending.push({ orderIndex, time: t });
    for (let i = 1; i < size; i++) {
      const later = t + exponential(followUpMean, rand);
      if (later < totalWindow) pending.push({ orderIndex, time: later });
    }
  }

  pending.sort((a, b) => a.time - b.time);
  const parcels = pending.map(({ orderIndex, time }, seq) => {
    const order = orders[orderIndex]!;
    const arrivalTime = toClock(time);
    const parcel = createParcel(seq, order.id, arrivalTime);
    order.parcelIds.push(parcel.id);
    order.lastArrivalTime = Math.max(order.lastArrivalTime, arrivalTime);
    return parcel;
  });

  return { customers, orders, parcels };
}

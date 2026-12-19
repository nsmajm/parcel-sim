/**
 * Turns a simulation result into the run summary (for out/summary.json)
 * and a plain-text version for the terminal.
 */

import type { SimResult } from "../engine/simulator.js";
import { missedPickup } from "../model/order.js";
import { hasArrived, isPacked } from "../model/parcel.js";

export interface StationSummary {
  id: string;
  kind: string;
  capacity: number;
  /** Busy job-minutes / (capacity x run length), 0 to 1. */
  utilisation: number;
  maxQueueLength: number;
  jobsFinished: number;
}

export interface Summary {
  scenario: string;
  seed: number;
  simulatedDays: number;
  parcelsReceived: number;
  parcelsPacked: number;
  /** Received but not yet packed at the end of the run. */
  parcelsInWarehouseAtEnd: number;
  ordersGenerated: number;
  boxesPacked: number;
  boxesShipped: number;
  boxesAwaitingPickupAtEnd: number;
  boxesMissedPickup: number;
  pickupsDeparted: number;
  /**
   * Minutes from arrival to leaving on a pickup, over parcels that shipped.
   * Parcels still in the building at the end are not included.
   */
  timeInWarehouse: {
    parcelsMeasured: number;
    averageMinutes: number;
    longestMinutes: number;
  };
  stations: StationSummary[];
}

export function buildSummary(result: SimResult): Summary {
  const { parcels, boxes, endTime } = result;
  const received = parcels.filter(hasArrived);
  const packed = received.filter(isPacked);

  let total = 0;
  let longest = 0;
  let measured = 0;
  for (const p of parcels) {
    if (p.shippedAt === undefined || p.arrivedAt === undefined) continue;
    const stay = p.shippedAt - p.arrivedAt;
    total += stay;
    longest = Math.max(longest, stay);
    measured++;
  }

  const shipped = boxes.filter((b) => b.shippedAt !== undefined).length;

  return {
    scenario: result.scenario.name,
    seed: result.seed,
    simulatedDays: result.scenario.days,
    parcelsReceived: received.length,
    parcelsPacked: packed.length,
    parcelsInWarehouseAtEnd: received.length - packed.length,
    ordersGenerated: result.orders.length,
    boxesPacked: boxes.length,
    boxesShipped: shipped,
    boxesAwaitingPickupAtEnd: boxes.length - shipped,
    boxesMissedPickup: boxes.filter((b) => missedPickup(b, endTime)).length,
    pickupsDeparted: result.pickupTimes.filter((t) => t <= endTime).length,
    timeInWarehouse: {
      parcelsMeasured: measured,
      averageMinutes: measured > 0 ? round(total / measured) : 0,
      longestMinutes: round(longest),
    },
    stations: result.stations.map((s) => ({
      id: s.id,
      kind: s.kind,
      capacity: s.capacity,
      utilisation: round(s.utilisation(endTime), 4),
      maxQueueLength: s.maxQueueLength,
      jobsFinished: s.jobsFinished,
    })),
  };
}

function round(value: number, places = 1): number {
  const f = 10 ** places;
  return Math.round(value * f) / f;
}

function duration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes - h * 60);
  return `${minutes.toFixed(1)} min (${h}h ${String(m).padStart(2, "0")}m)`;
}

export function formatSummary(s: Summary): string {
  const lines = [
    `Scenario: ${s.scenario}   seed: ${s.seed}   days: ${s.simulatedDays}`,
    "",
    `Parcels received            ${s.parcelsReceived}`,
    `Parcels packed              ${s.parcelsPacked}`,
    `Parcels still in warehouse  ${s.parcelsInWarehouseAtEnd}`,
    `Boxes packed                ${s.boxesPacked}`,
    `Boxes shipped               ${s.boxesShipped}`,
    `Boxes awaiting pickup       ${s.boxesAwaitingPickupAtEnd}`,
    `Boxes that missed a pickup  ${s.boxesMissedPickup}`,
    "",
    `Time in warehouse (over ${s.timeInWarehouse.parcelsMeasured} shipped parcels)`,
    `  average  ${duration(s.timeInWarehouse.averageMinutes)}`,
    `  longest  ${duration(s.timeInWarehouse.longestMinutes)}`,
    "",
    "Station          kind       cap  utilisation  max queue",
  ];
  for (const st of s.stations) {
    lines.push(
      `${st.id.padEnd(16)} ${st.kind.padEnd(10)} ${String(st.capacity).padStart(3)}  ` +
        `${(st.utilisation * 100).toFixed(1).padStart(10)}%  ${String(st.maxQueueLength).padStart(9)}`,
    );
  }
  return lines.join("\n");
}

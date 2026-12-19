/**
 * Workers and shifts. Each worker belongs to one shift and one area, and
 * never moves to another area.
 */

import type { Area } from "./station.js";

export interface ShiftConfig {
  name: string;
  /** Clock time "HH:MM". An end before the start means the shift ends the next day. */
  start: string;
  end: string;
  /** Number of workers in each area on this shift. */
  workers: Partial<Record<Area, number>>;
}

export interface Worker {
  id: string;
  shift: string;
  area: Area;
  onShift: boolean;
  busy: boolean;
  jobsDone: number;
}

/** Parse "HH:MM" into minutes after midnight. */
export function parseClock(value: string): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value);
  const hours = Number(match?.[1]);
  const minutes = Number(match?.[2]);
  if (!match || hours > 23 || minutes > 59) {
    throw new Error(`Invalid clock time "${value}", expected HH:MM`);
  }
  return hours * 60 + minutes;
}

/** Start and end of a shift on a given day (0-based), in minutes from the run start. */
export function shiftWindow(shift: ShiftConfig, day: number): { start: number; end: number } {
  const start = day * 1440 + parseClock(shift.start);
  let end = day * 1440 + parseClock(shift.end);
  if (end <= start) end += 1440;
  return { start, end };
}

export function createWorkers(shifts: readonly ShiftConfig[], areas: readonly Area[]): Worker[] {
  const workers: Worker[] = [];
  for (const shift of shifts) {
    for (const area of areas) {
      const count = shift.workers[area] ?? 0;
      for (let i = 0; i < count; i++) {
        workers.push({
          id: `W-${String(workers.length + 1).padStart(3, "0")}`,
          shift: shift.name,
          area,
          onShift: false,
          busy: false,
          jobsDone: 0,
        });
      }
    }
  }
  return workers;
}

export function isAvailable(worker: Worker): boolean {
  return worker.onShift && !worker.busy;
}

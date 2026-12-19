/**
 * A single inbound parcel. Several parcels make up one order.
 */

export type ParcelStatus =
  | "expected" // generated, not arrived yet
  | "queuedForScan"
  | "scanning"
  | "queuedForShelf"
  | "shelving"
  | "onShelf" // waiting for the rest of its order
  | "packing"
  | "packed"; // in a box (the box may or may not have shipped)

export interface Parcel {
  id: string;
  /** Position in the parcel list; used for fixed station assignment. */
  seq: number;
  orderId: string;
  /** Scheduled arrival time in minutes from the start of the run. */
  arrivalTime: number;
  status: ParcelStatus;
  arrivedAt?: number;
  scannedAt?: number;
  shelvedAt?: number;
  packedAt?: number;
  shippedAt?: number;
  boxId?: string;
}

export function createParcel(seq: number, orderId: string, arrivalTime: number): Parcel {
  return {
    id: `P-${String(seq + 1).padStart(6, "0")}`,
    seq,
    orderId,
    arrivalTime,
    status: "expected",
  };
}

export function hasArrived(parcel: Parcel): boolean {
  return parcel.arrivedAt !== undefined;
}

export function isPacked(parcel: Parcel): boolean {
  return parcel.packedAt !== undefined;
}

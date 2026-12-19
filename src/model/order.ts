/**
 * Customers, orders and the boxes orders are packed into.
 */

export interface Customer {
  id: string;
}

export interface Order {
  id: string;
  /** Position in the order list; used for fixed station assignment. */
  seq: number;
  customerId: string;
  parcelIds: string[];
  /** Latest scheduled arrival time of any of its parcels (minutes). */
  lastArrivalTime: number;
  scannedCount: number;
  shelvedCount: number;
  /** When the order was released from the holding shelf to packing. */
  releasedAt?: number;
  boxId?: string;
}

export interface Box {
  id: string;
  seq: number;
  orderId: string;
  parcelIds: string[];
  packedAt: number;
  /** The first pickup at or after the order's last parcel arrived. */
  dueTime: number;
  /** When the box finished loading at the outbound dock. */
  stagedAt?: number;
  shippedAt?: number;
}

export function createCustomer(seq: number): Customer {
  return { id: `CUST-${String(seq + 1).padStart(5, "0")}` };
}

export function createOrder(seq: number, customerId: string): Order {
  return {
    id: `ORD-${String(seq + 1).padStart(6, "0")}`,
    seq,
    customerId,
    parcelIds: [],
    lastArrivalTime: 0,
    scannedCount: 0,
    shelvedCount: 0,
  };
}

export function createBox(seq: number, order: Order, packedAt: number, dueTime: number): Box {
  return {
    id: `BOX-${String(seq + 1).padStart(6, "0")}`,
    seq,
    orderId: order.id,
    parcelIds: [...order.parcelIds],
    packedAt,
    dueTime,
  };
}

/**
 * The fixed consolidation rule: an order may be packed only when every one
 * of its parcels has arrived, been scanned and been put on the holding shelf.
 */
export function isReadyToPack(order: Order): boolean {
  const all = order.parcelIds.length;
  return (
    order.releasedAt === undefined &&
    all > 0 &&
    order.scannedCount === all &&
    order.shelvedCount === all
  );
}

/**
 * A box missed a pickup if it did not leave on the first pickup after its
 * order's last parcel arrived. A box still in the building at the end of the
 * run counts as missed only if that pickup had already happened.
 */
export function missedPickup(box: Box, endTime: number): boolean {
  if (box.shippedAt !== undefined) return box.shippedAt > box.dueTime;
  return box.dueTime <= endTime;
}

import type { ImportedOrder } from '../types.js';

/**
 * Decides which orders from Reverb's order list are worth importing.
 *
 * ── Why created_at alone is not enough ───────────────────────────────────────
 *
 * Reverb's `created_at` is when the ORDER was created, not when it was paid.
 * An accepted offer creates the order immediately, but the buyer can take a day
 * to pay. By then the polling watermark (`last_sync_at`) is long past
 * `created_at`, so a check of `createdAt >= watermark` throws the order away —
 * permanently, because every later poll has an even newer watermark.
 * (Order 26545736: offer accepted the night of Sep 28, paid ~20h later.)
 *
 * So the connector looks back over a longer RESCAN window than the watermark
 * and imports anything in it that it has not seen before. Deduplication against
 * the orders table makes that cheap — known orders cost no extra API calls.
 */

const DAY_MS = 86_400_000;

/**
 * Statuses that mean money has cleared. Only these are imported, whenever the
 * order turns up.
 *
 * This used to apply only to orders found BEHIND the watermark; newer orders
 * were imported whatever their status. An accepted offer creates the order
 * before the buyer pays, so it was imported unpaid: a Shopify order with no
 * shipping address, and stock deducted for a sale that may never happen.
 * Because imported orders are never re-fetched, the address never arrived
 * either (order 27028649, Dec 2026).
 *
 * Waiting is safe: the rescan window above exists for exactly this, and picks
 * the order up on the first poll after it is paid. Cancelled, refunded and
 * fraud-review orders are never imported. `payment_pending` and
 * `pending_review` are deliberately absent: they become `paid` later.
 */
export const RESCAN_IMPORTABLE_STATUSES: ReadonlySet<string> = new Set([
  'paid',
  'shipped',
  'picked_up',
  'received',
]);

/**
 * Statuses of an order that exists but is not paid yet — an accepted offer
 * waiting on the buyer, a payment still clearing, or one under Reverb's review.
 * These are not imported; they place a hold (services/order-holds.ts) so the
 * item cannot sell elsewhere in the meantime.
 */
export const AWAITING_PAYMENT_STATUSES: ReadonlySet<string> = new Set([
  'unpaid',
  'payment_pending',
  'partially_paid',
  'pending_review',
]);

/** Start of the scan window: the watermark, or the rescan horizon if that is older. */
export function rescanWindowStartMs(sinceMs: number, nowMs: number, rescanDays: number): number {
  return Math.min(sinceMs, nowMs - rescanDays * DAY_MS);
}

function createdAtMs(order: ImportedOrder): number | null {
  if (!order.createdAt) return null;
  const t = new Date(order.createdAt).getTime();
  return Number.isNaN(t) ? null : t;
}

/**
 * Is the order inside the scan window? Used to decide when to stop paginating.
 * Unparseable dates count as inside, to fail safe.
 */
export function isInRescanWindow(order: ImportedOrder, windowStartMs: number): boolean {
  const t = createdAtMs(order);
  return t === null || t >= windowStartMs;
}

/**
 * Should this order be considered for import (before the already-imported check)?
 *
 *  - not paid yet (or cancelled, refunded, under review): no — a later poll
 *    finds it once paid, through the rescan window
 *  - older than the rescan window: no
 *  - otherwise (newer than the watermark, inside the window, or undated): yes
 */
export function isImportCandidate(
  order: ImportedOrder,
  _sinceMs: number, // the watermark no longer affects this; kept for the caller
  windowStartMs: number,
): boolean {
  if (!RESCAN_IMPORTABLE_STATUSES.has((order.marketplaceStatus ?? '').toLowerCase())) return false;
  const t = createdAtMs(order);
  return t === null || t >= windowStartMs;
}

/** True when the order was found behind the watermark — i.e. it was paid late. */
export function isBehindWatermark(order: ImportedOrder, sinceMs: number): boolean {
  const t = createdAtMs(order);
  return t !== null && t < sinceMs;
}

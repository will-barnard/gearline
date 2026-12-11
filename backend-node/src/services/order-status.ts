import { db } from '../db/index.js';
import type { MarketplaceAccountRow, MarketplaceType, OrderStatus } from '../db/types.js';
import { loggerFor } from '../logger.js';
import { getConnector, hasConnector } from '../marketplace/registry.js';

const log = loggerFor('order-status');

/**
 * Keeps gearline's order status in step with the marketplace.
 *
 * Status only used to move when a Shopify fulfillment pushed tracking through
 * gearline. Anything shipped, cancelled or refunded on the marketplace itself
 * stayed "IMPORTED" forever — 195 of 200 orders on the Orders page.
 */

/** A marketplace's own status → gearline's, or null when it says nothing new. */
export function orderStatusFromMarketplace(type: MarketplaceType, raw: string | null | undefined): OrderStatus | null {
  const s = (raw ?? '').toLowerCase();
  if (s === '') return null;

  if (type === 'REVERB') {
    if (s === 'shipped') return 'SHIPPED';
    if (s === 'picked_up' || s === 'received') return 'DELIVERED';
    if (s === 'cancelled') return 'CANCELLED';
    if (s === 'refunded') return 'REFUNDED';
    return null;
  }

  if (type === 'EBAY') {
    if (s === 'cancelled') return 'CANCELLED';
    if (s === 'fulfilled') return 'SHIPPED';
    return null;
  }

  return null;
}

const RANK: Record<OrderStatus, number> = {
  IMPORTED: 0,
  ACKNOWLEDGED: 0,
  PROCESSING: 0,
  SHIPPED: 1,
  DELIVERED: 2,
  // Terminal: reachable from anything, never left.
  CANCELLED: 3,
  REFUNDED: 3,
  DISPUTED: 3,
};

/** True when moving from `current` to `next` is progress, never a step back. */
export function isStatusAdvance(current: OrderStatus, next: OrderStatus): boolean {
  if (current === next) return false;
  if (RANK[current] === 3) return false;
  return RANK[next] > RANK[current];
}

/** Applies a marketplace status to a stored order if it moves it forward. */
export async function applyMarketplaceStatus(
  type: MarketplaceType,
  externalOrderId: string,
  raw: string | null | undefined,
): Promise<boolean> {
  const next = orderStatusFromMarketplace(type, raw);
  if (!next) return false;

  const order = await db
    .selectFrom('orders')
    .select(['id', 'order_status'])
    .where('marketplace_type', '=', type)
    .where('external_order_id', '=', externalOrderId)
    .executeTakeFirst();

  if (!order || !isStatusAdvance(order.order_status, next)) return false;

  await db
    .updateTable('orders')
    .set({ order_status: next, updated_at: new Date() })
    .where('id', '=', order.id)
    .execute();

  log.info({ marketplace: type, externalOrderId, from: order.order_status, to: next }, 'Order status updated from marketplace');
  return true;
}

let refreshing = false;

/**
 * Re-reads every open order from its marketplace and applies its status. For
 * catching up history (the July import) — the pollers keep recent orders in
 * step on their own. Runs in the background; returns how many it will check,
 * or null when a refresh is already running.
 */
export async function startStatusRefresh(): Promise<number | null> {
  if (refreshing) return null;

  const open = await db
    .selectFrom('orders')
    .select(['external_order_id', 'marketplace_type', 'marketplace_account_id'])
    .where('order_status', 'in', ['IMPORTED', 'ACKNOWLEDGED', 'PROCESSING', 'SHIPPED'])
    .where('marketplace_type', 'in', ['REVERB', 'EBAY'])
    .execute();

  refreshing = true;

  void (async () => {
    const accounts = new Map<string, MarketplaceAccountRow | undefined>();
    let updated = 0;
    try {
      for (const o of open) {
        try {
          if (!accounts.has(o.marketplace_account_id)) {
            accounts.set(
              o.marketplace_account_id,
              await db.selectFrom('marketplace_accounts').selectAll().where('id', '=', o.marketplace_account_id).executeTakeFirst(),
            );
          }
          const account = accounts.get(o.marketplace_account_id);
          if (!account || !hasConnector(o.marketplace_type)) continue;

          const fetched = await getConnector(o.marketplace_type).importOrder(account, o.external_order_id);
          if (fetched && (await applyMarketplaceStatus(o.marketplace_type, o.external_order_id, fetched.marketplaceStatus))) {
            updated++;
          }
        } catch (err) {
          log.warn({ err, externalOrderId: o.external_order_id }, 'Could not refresh order status');
        }
      }
    } finally {
      refreshing = false;
      log.info({ checked: open.length, updated }, 'Order status refresh finished');
    }
  })();

  return open.length;
}

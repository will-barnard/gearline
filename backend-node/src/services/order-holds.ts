import { db, sql } from '../db/index.js';
import { toJson } from '../db/json.js';
import type {
  ListingStatus,
  MarketplaceAccountRow,
  MarketplaceType,
  OrderHoldLineJson,
  OrderHoldRow,
  ProductRow,
} from '../db/types.js';
import { loggerFor } from '../logger.js';
import type { ImportedOrder } from '../marketplace/types.js';
import { enqueue } from '../queue/sync-job-producer.js';
import { propagateCurrentQuantity } from './inventory-consistency.js';
import { marketplaceQuantity } from './variant-groups.js';

const log = loggerFor('order-holds');

/**
 * Holds for orders that exist on a marketplace but are not paid yet.
 *
 * An accepted Reverb offer creates the order straight away; the buyer pays
 * later, or never. gearline only imports PAID orders (reverb/order-window.ts),
 * because an unpaid one has no money and no shipping address. But until it is
 * paid, a one-off instrument would stay for sale on eBay and Gear Exchange.
 *
 * A hold reserves the units instead:
 *
 *   place    products.held_quantity += qty, then re-propagate. Every marketplace
 *            is offered stock minus held (channelQuantity), so a last unit is
 *            delisted elsewhere. The marketplace holding the order is skipped —
 *            it has the item reserved for its buyer already.
 *   convert  the order is paid and imported → held_quantity -= qty. The normal
 *            sale deduction (handleOrderImported) takes over from there, so the
 *            unit is not counted twice.
 *   release  cancelled, gone, or unpaid for too long → held_quantity -= qty,
 *            re-propagate, and republish the listings the hold took down.
 *
 * Shopify's stock is never touched: it remains the source of truth, and a hold
 * is a separate number its webhooks do not overwrite. The Shopify storefront
 * itself therefore still shows the stock while a hold is active.
 */

// ── Pure decisions (unit-tested) ─────────────────────────────────────────────

export type HoldAction =
  | { kind: 'keep' }
  | { kind: 'convert' }
  | { kind: 'release'; reason: string };

/**
 * What to do with an ACTIVE hold given the order's current marketplace status.
 *
 * `status` null means the marketplace no longer returns the order.
 * `alreadyImported` is true when the orders table has it (paid and imported).
 */
export function decideHold(args: {
  status: string | null;
  paidStatuses: ReadonlySet<string>;
  awaitingStatuses: ReadonlySet<string>;
  ageMs: number;
  maxDays: number;
  alreadyImported: boolean;
}): HoldAction {
  if (args.alreadyImported) return { kind: 'convert' };
  if (args.status === null) return { kind: 'release', reason: 'order no longer exists on the marketplace' };

  const status = args.status.toLowerCase();

  // Paid but not imported yet — the next import pass converts it.
  if (args.paidStatuses.has(status)) return { kind: 'keep' };

  if (args.awaitingStatuses.has(status)) {
    if (args.ageMs > args.maxDays * 86_400_000) {
      return { kind: 'release', reason: `still ${status} after ${args.maxDays} days` };
    }
    return { kind: 'keep' };
  }

  // cancelled, refunded, blocked, or anything else that will never be a sale.
  return { kind: 'release', reason: `order ${status}` };
}

/** Listing statuses a hold's release republishes (the hold's delist moved them here). */
const RELISTABLE: ListingStatus[] = ['DELISTED', 'INACTIVE', 'NEEDS_REVIEW'];

// ── Place ────────────────────────────────────────────────────────────────────

async function findProduct(line: ImportedOrder['lineItems'][number]): Promise<ProductRow | undefined> {
  if (line.productId) {
    return db.selectFrom('products').selectAll().where('id', '=', line.productId).executeTakeFirst();
  }
  if (line.sku && line.sku.trim() !== '') {
    return db.selectFrom('products').selectAll().where('sku', '=', line.sku).executeTakeFirst();
  }
  return undefined;
}

/**
 * Places a hold for an unpaid order. Returns the hold, or null when there was
 * nothing to do (already held, already imported, or no item matched).
 */
export async function placeHold(
  account: MarketplaceAccountRow,
  order: ImportedOrder,
): Promise<OrderHoldRow | null> {
  const [imported, held] = await Promise.all([
    db
      .selectFrom('orders')
      .select('id')
      .where('marketplace_type', '=', account.marketplace_type)
      .where('external_order_id', '=', order.externalOrderId)
      .executeTakeFirst(),
    db
      .selectFrom('order_holds')
      .select('id')
      .where('marketplace_type', '=', account.marketplace_type)
      .where('external_order_id', '=', order.externalOrderId)
      .executeTakeFirst(),
  ]);

  if (imported || held) return null;

  const lines: OrderHoldLineJson[] = [];
  const products: ProductRow[] = [];

  for (const item of order.lineItems) {
    const product = await findProduct(item);
    if (!product) {
      log.warn({ sku: item.sku, externalOrderId: order.externalOrderId }, 'Unpaid order line matches no product — not held');
      continue;
    }
    lines.push({ productId: product.id, sku: product.sku, quantity: Math.max(1, item.quantity ?? 1) });
    products.push(product);
  }

  if (lines.length === 0) return null;

  // What is live on OTHER channels now — the release republishes whichever of
  // these the hold takes down. A grouped variant's listings sit on its lead.
  const targetIds = [...new Set(products.map((p) => p.variant_group_lead_id ?? p.id))];
  const live = await db
    .selectFrom('marketplace_listings')
    .select('id')
    .where('product_id', 'in', targetIds)
    .where('listing_status', '=', 'ACTIVE')
    .where('marketplace_account_id', '!=', account.id)
    .where('marketplace_type', '!=', 'SHOPIFY')
    .execute();

  const hold = await db.transaction().execute(async (trx) => {
    const inserted = await trx
      .insertInto('order_holds')
      .values({
        marketplace_account_id: account.id,
        marketplace_type: account.marketplace_type,
        external_order_id: order.externalOrderId,
        line_items: toJson(lines),
        relist_listing_ids: toJson(live.map((l) => l.id)),
        marketplace_status: order.marketplaceStatus ?? null,
      })
      .onConflict((oc) => oc.columns(['marketplace_type', 'external_order_id']).doNothing())
      .returningAll()
      .executeTakeFirst();

    if (!inserted) return null; // a concurrent poll placed it

    for (const line of lines) {
      await trx
        .updateTable('products')
        .set({ held_quantity: sql<number>`held_quantity + ${line.quantity}` })
        .where('id', '=', line.productId)
        .execute();
    }

    return inserted;
  });

  if (!hold) return null;

  log.info(
    { marketplace: account.marketplace_type, externalOrderId: order.externalOrderId, lines, status: order.marketplaceStatus },
    'Placed hold for unpaid order — reserving stock on other channels',
  );

  for (const line of lines) await propagateCurrentQuantity(line.productId);

  return hold;
}

// ── Convert / release ────────────────────────────────────────────────────────

/** Ends an ACTIVE hold and gives its units back to held_quantity. Null if it was not ACTIVE. */
async function endHold(
  marketplaceType: MarketplaceType,
  externalOrderId: string,
  status: 'CONVERTED' | 'RELEASED',
  reason: string | null,
): Promise<OrderHoldRow | null> {
  return db.transaction().execute(async (trx) => {
    const ended = await trx
      .updateTable('order_holds')
      .set({ status, release_reason: reason, resolved_at: new Date() })
      .where('marketplace_type', '=', marketplaceType)
      .where('external_order_id', '=', externalOrderId)
      .where('status', '=', 'ACTIVE')
      .returningAll()
      .executeTakeFirst();

    if (!ended) return null;

    for (const line of ended.line_items) {
      await trx
        .updateTable('products')
        .set({ held_quantity: sql<number>`GREATEST(0, held_quantity - ${line.quantity})` })
        .where('id', '=', line.productId)
        .execute();
    }

    return ended;
  });
}

/**
 * Called by order-import when an order is imported (it is paid). Ends the hold
 * WITHOUT re-propagating: the import's own sale deduction runs next and
 * propagates the new figure, so the unit is reserved until the moment it is
 * deducted and never counted twice.
 */
export async function convertHold(marketplaceType: MarketplaceType, externalOrderId: string): Promise<boolean> {
  const hold = await endHold(marketplaceType, externalOrderId, 'CONVERTED', null);
  if (hold) log.info({ marketplace: marketplaceType, externalOrderId }, 'Order paid — hold converted to a sale');
  return hold !== null;
}

/** Ends a hold that will never become a sale, puts the units back on sale, and relists. */
export async function releaseHold(hold: OrderHoldRow, reason: string): Promise<void> {
  const ended = await endHold(hold.marketplace_type, hold.external_order_id, 'RELEASED', reason);
  if (!ended) return;

  log.info(
    { marketplace: hold.marketplace_type, externalOrderId: hold.external_order_id, reason },
    'Released hold — units back on sale',
  );

  for (const line of ended.line_items) await propagateCurrentQuantity(line.productId);

  // Republish what the hold took down. Only listings still off the market:
  // one an operator re-published, archived or deleted meanwhile is left alone.
  const ids = ended.relist_listing_ids ?? [];
  if (ids.length === 0) return;

  const listings = await db
    .selectFrom('marketplace_listings')
    .selectAll()
    .where('id', 'in', ids)
    .where('listing_status', 'in', RELISTABLE)
    .execute();

  for (const listing of listings) {
    const product = await db.selectFrom('products').selectAll().where('id', '=', listing.product_id).executeTakeFirst();
    if (!product || product.status === 'ARCHIVED') continue;
    if ((await marketplaceQuantity(product)) <= 0) continue; // nothing to sell after all

    await enqueue({
      jobType: 'LISTING_PUBLISH',
      marketplaceType: listing.marketplace_type,
      marketplaceAccountId: listing.marketplace_account_id,
      productId: listing.product_id,
      listingId: listing.id,
      idempotencyKey: `hold-relist-${ended.id}-${listing.id}`,
    });

    log.info(
      { marketplace: listing.marketplace_type, listingId: listing.id, sku: product.sku },
      'Relisting after hold release',
    );
  }
}

/**
 * Walks this account's ACTIVE holds and converts or releases each as its
 * order's status dictates. `fetchStatus` returns the order's current status on
 * the marketplace, or null when the order no longer exists.
 */
export async function reconcileActiveHolds(
  account: MarketplaceAccountRow,
  fetchStatus: (externalOrderId: string) => Promise<string | null>,
  rules: { paidStatuses: ReadonlySet<string>; awaitingStatuses: ReadonlySet<string>; maxDays: number },
): Promise<void> {
  const holds = await db
    .selectFrom('order_holds')
    .selectAll()
    .where('marketplace_account_id', '=', account.id)
    .where('status', '=', 'ACTIVE')
    .execute();

  for (const hold of holds) {
    try {
      const [status, imported] = await Promise.all([
        fetchStatus(hold.external_order_id),
        db
          .selectFrom('orders')
          .select('id')
          .where('marketplace_type', '=', hold.marketplace_type)
          .where('external_order_id', '=', hold.external_order_id)
          .executeTakeFirst(),
      ]);

      const action = decideHold({
        status,
        paidStatuses: rules.paidStatuses,
        awaitingStatuses: rules.awaitingStatuses,
        ageMs: Date.now() - new Date(hold.created_at).getTime(),
        maxDays: rules.maxDays,
        alreadyImported: imported !== undefined,
      });

      if (action.kind === 'convert') {
        // Imported without converting (should not happen) — the sale was
        // deducted already, so just stop reserving.
        await endHold(hold.marketplace_type, hold.external_order_id, 'CONVERTED', null);
        for (const line of hold.line_items) await propagateCurrentQuantity(line.productId);
      } else if (action.kind === 'release') {
        await releaseHold(hold, action.reason);
      } else if (status !== null && status !== hold.marketplace_status) {
        await db
          .updateTable('order_holds')
          .set({ marketplace_status: status })
          .where('id', '=', hold.id)
          .execute();
      }
    } catch (err) {
      // One order's API hiccup must not stop the others; it is retried next poll.
      log.error({ err, externalOrderId: hold.external_order_id }, 'Could not reconcile order hold');
    }
  }
}

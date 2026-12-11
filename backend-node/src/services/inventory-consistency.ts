import type { Transaction } from 'kysely';

import { db, sql } from '../db/index.js';
import type { Database, ListingStatus, MarketplaceAccountRow, ProductRow } from '../db/types.js';
import { OptimisticLockError } from '../http/errors.js';
import { loggerFor } from '../logger.js';
import type { ImportedOrder } from '../marketplace/types.js';
import { enqueue } from '../queue/sync-job-producer.js';
import { channelQuantity } from './special-order.js';
import { listingProduct } from './variant-groups.js';

const log = loggerFor('inventory-consistency');

/**
 * Port of InventoryConsistencyService.
 *
 * Keeps quantity consistent across every connected channel so the shop cannot
 * oversell. When stock changes anywhere, the new figure is propagated to all
 * other active listings.
 *
 * ── Zero-quantity behaviour ──────────────────────────────────────────────────
 *
 * Reaching 0 does NOT push a quantity update — it enqueues LISTING_DELIST. A
 * marketplace listing sitting at 0 stock stays visible and can still take an
 * order on some platforms; removing it is the only safe outcome.
 *
 * The same zero-quantity crossing also holds/releases anything still sitting
 * in the pre-publish review queue (NEEDS_REVIEW ⇄ ON_HOLD) — see
 * holdOrReleaseReviewListings below — so a variant with no stock never shows
 * up as "ready to publish" on the dashboard, and comes back on its own once
 * a Shopify sync reports quantity again.
 *
 * ── Special-order products ───────────────────────────────────────────────────
 *
 * "Zero" below means channelQuantity(product) === 0, not quantity === 0. A
 * special-order product (see special-order.ts) at Shopify stock 0 still has a
 * marketplace quantity, so it is neither delisted nor held: it gets an
 * INVENTORY_SYNC to that quantity instead, which is also what tops a listing
 * back up after a marketplace sale.
 *
 * ── Variant groups ───────────────────────────────────────────────────────────
 *
 * A grouped variant (services/variant-groups.ts) has no listings of its own —
 * its group's lead carries one listing for every colour. So a stock change on
 * ANY member fans out to the LEAD's listings, at the group's total quantity,
 * and the group is "zero" only when every colour is.
 *
 * ── Shopify is always skipped ────────────────────────────────────────────────
 *
 * Shopify is the product source, not a listing destination. Its inventory is
 * managed through the webhook path, and ShopifyConnector.syncInventory is a
 * deliberate no-op. Propagating to it would fight the webhook and could ping-pong.
 *
 * ── Optimistic locking, without JPA ─────────────────────────────────────────
 *
 * Java relied on @Version plus @Retryable(ObjectOptimisticLockingFailureException).
 * There is no ORM here, so the version check is written explicitly as a
 * predicate on the UPDATE and the retry loop is written by hand. The behaviour
 * is the same: three attempts, 100ms base, doubling.
 */

const MAX_LOCK_ATTEMPTS = 3;
const BASE_BACKOFF_MS = 100;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

type Trx = Transaction<Database>;

/**
 * Writes the new quantity and fans out sync jobs to the other channels.
 *
 * The UPDATE carries `WHERE version = :expected` and bumps the version. If it
 * matches no rows another writer got there first, and we retry with a freshly
 * read product — which is what prevents two concurrent orders for the last item
 * from both deciding stock is 1.
 */
export async function propagateInventoryChange(
  productId: string,
  newQuantity: number | null,
): Promise<void> {
  for (let attempt = 1; attempt <= MAX_LOCK_ATTEMPTS; attempt++) {
    try {
      await attemptPropagate(productId, newQuantity);
      return;
    } catch (err) {
      if (!(err instanceof OptimisticLockError) || attempt === MAX_LOCK_ATTEMPTS) throw err;

      const delay = BASE_BACKOFF_MS * 2 ** (attempt - 1);
      log.warn({ productId, attempt, delay }, 'Optimistic lock conflict — retrying');
      await sleep(delay);
    }
  }
}

/**
 * Re-propagates the product at its CURRENT stock. For changes that move what
 * marketplaces are offered without changing stock — an order hold placed or
 * released (order-holds.ts). Reading the quantity inside the transaction means
 * a Shopify webhook landing at the same moment is never overwritten.
 */
export async function propagateCurrentQuantity(productId: string): Promise<void> {
  await propagateInventoryChange(productId, null);
}

/** newQuantity null = keep the stored quantity (see propagateCurrentQuantity). */
async function attemptPropagate(productId: string, newQuantityOrKeep: number | null): Promise<void> {
  await db.transaction().execute(async (trx) => {
    const product = await trx
      .selectFrom('products')
      .selectAll()
      .where('id', '=', productId)
      .executeTakeFirst();

    if (!product) {
      log.warn({ productId }, 'Product not found — skipping inventory propagation');
      return;
    }

    const newQuantity = newQuantityOrKeep ?? product.quantity;

    const updated = await trx
      .updateTable('products')
      .set({
        quantity: newQuantity,
        version: sql<string>`version + 1`,
        updated_at: new Date(),
      })
      .where('id', '=', productId)
      .where('version', '=', product.version)
      .returningAll()
      .executeTakeFirst();

    if (!updated) throw new OptimisticLockError();

    log.info(
      { sku: product.sku, from: product.quantity, to: newQuantity },
      'Propagating inventory change',
    );

    const target = await listingTarget(trx, updated);
    await fanOutInventoryJobs(trx, updated, target);
    await holdOrReleaseReviewListings(trx, target);
  });
}

/** Whose listings a stock change lands on, and at what marketplace quantity. */
interface ListingTarget {
  productId: string;
  sku: string;
  quantity: number;
  grouped: boolean;
}

/**
 * The row itself, or — for a variant-group lead or member — the group's lead
 * at the group's total. Read inside the transaction, so the quantity just
 * written is already counted.
 */
async function listingTarget(trx: Trx, product: ProductRow): Promise<ListingTarget> {
  if (product.variant_group_lead_id) {
    const lead =
      product.variant_group_lead_id === product.id
        ? product
        : await trx
            .selectFrom('products')
            .selectAll()
            .where('id', '=', product.variant_group_lead_id)
            .executeTakeFirst();

    if (lead) {
      const grouped = await listingProduct(lead, trx);
      return { productId: lead.id, sku: lead.sku, quantity: channelQuantity(grouped), grouped: true };
    }
  }

  return { productId: product.id, sku: product.sku, quantity: channelQuantity(product), grouped: false };
}

/**
 * Toggles review-queue listings between NEEDS_REVIEW and ON_HOLD as quantity
 * crosses zero, for changes that arrive through this propagation path
 * (inventory_levels/update webhooks and order-driven deductions) rather than
 * through a full Shopify product upsert — that path (upsertReviewListings in
 * webhook-processor.ts) applies the same rule itself.
 *
 * Scoped to NEEDS_REVIEW/ON_HOLD only: ACTIVE listings are fanOutInventoryJobs'
 * job, and PENDING/PUBLISHING/SOLD/terminal listings are left alone here, same
 * as everywhere else in this file.
 */
async function holdOrReleaseReviewListings(trx: Trx, product: ListingTarget): Promise<void> {
  const targetStatus: ListingStatus = product.quantity > 0 ? 'NEEDS_REVIEW' : 'ON_HOLD';
  const currentStatus: ListingStatus = targetStatus === 'NEEDS_REVIEW' ? 'ON_HOLD' : 'NEEDS_REVIEW';

  const toggled = await trx
    .updateTable('marketplace_listings')
    .set({
      listing_status: targetStatus,
      ...(targetStatus === 'ON_HOLD' ? { last_error: null } : {}),
      updated_at: new Date(),
    })
    .where('product_id', '=', product.productId)
    .where('listing_status', '=', currentStatus)
    .returning('id')
    .execute();

  if (toggled.length > 0) {
    log.info(
      { sku: product.sku, count: toggled.length, to: targetStatus },
      targetStatus === 'ON_HOLD'
        ? 'Held review-queue listings — quantity reached 0'
        : 'Released review-queue listings from hold — quantity restored',
    );
  }
}

/**
 * Enqueues the per-channel jobs.
 *
 * ── Idempotency keys ─────────────────────────────────────────────────────────
 *
 * Keys embed the product's NEW version, so:
 *   - the same inventory event delivered twice produces the same key and the
 *     second is suppressed by the unique constraint;
 *   - a subsequent genuine change bumps the version and produces a new key.
 *
 * The original Java used System.currentTimeMillis() here, which made every key
 * unique and defeated the entire mechanism. The version-based key is the fix,
 * and it only works because the UPDATE above increments version exactly once
 * per real change.
 */
async function fanOutInventoryJobs(trx: Trx, product: ProductRow, target: ListingTarget): Promise<void> {
  // What the marketplaces should hold. Equals the stored quantity except for a
  // special-order product at 0, which is listed at its special-order quantity,
  // and a variant group, which is listed at its total.
  const newQuantity = target.quantity;

  const activeListings = await trx
    .selectFrom('marketplace_listings')
    .selectAll()
    .where('product_id', '=', target.productId)
    .where('listing_status', '=', 'ACTIVE')
    .execute();

  /**
   * At zero the item has sold, so every listing that could still be live must
   * come down — not only the ones we last recorded as ACTIVE. A FAILED listing
   * that holds a marketplace ID (a failed update after adoption, or a delist
   * that was dead-lettered earlier) can still be for sale; skipping it is how a
   * sold item stays up. Ending an already-ended listing is a no-op (404 is
   * treated as success), so including them is safe.
   */
  if (newQuantity === 0) {
    const failedButTracked = await trx
      .selectFrom('marketplace_listings')
      .selectAll()
      .where('product_id', '=', target.productId)
      .where('listing_status', '=', 'FAILED')
      .where('external_listing_id', 'is not', null)
      .execute();

    activeListings.push(...failedButTracked);
  }

  const version = product.version ?? '0';

  /**
   * A listing on the marketplace that holds an unpaid order for this item is
   * left alone: that marketplace has the item reserved for its buyer already,
   * and Reverb refuses to end a listing with a pending order — a delist would
   * only fail and retry until it dead-lettered. See order-holds.ts.
   */
  const heldBy = await accountsHoldingStock(trx, target);

  /**
   * Keys embed the CHANGED row's version. For a group, several rows feed one
   * listing, and two colours can sit at the same version number — so the
   * changed row's id goes in too, or one colour's sell-out would be
   * deduplicated against another's and leave the listing up.
   */
  const keyTag = target.grouped ? `-p${product.id}` : '';

  if (newQuantity === 0) {
    log.info(
      { sku: product.sku, channels: activeListings.length },
      'Quantity reached 0 — delisting from active channels',
    );
  }

  for (const listing of activeListings) {
    if (listing.marketplace_type === 'SHOPIFY') {
      log.debug({ listingId: listing.id }, 'Skipping Shopify listing (managed via webhook path)');
      continue;
    }

    if (heldBy.has(listing.marketplace_account_id)) {
      log.info(
        { listingId: listing.id, marketplace: listing.marketplace_type, sku: product.sku },
        'Skipping listing — its marketplace holds an unpaid order for this item',
      );
      continue;
    }

    if (newQuantity === 0) {
      await enqueue(
        {
          jobType: 'LISTING_DELIST',
          marketplaceType: listing.marketplace_type,
          marketplaceAccountId: listing.marketplace_account_id,
          productId: target.productId,
          listingId: listing.id,
          payload: {},
          idempotencyKey: `delist-soldout-${listing.id}${keyTag}-v${version}`,
        },
        trx,
      );

      log.info(
        { marketplace: listing.marketplace_type, listingId: listing.id, sku: product.sku },
        'Enqueued LISTING_DELIST (sold out)',
      );
    } else {
      await enqueue(
        {
          jobType: 'INVENTORY_SYNC',
          marketplaceType: listing.marketplace_type,
          marketplaceAccountId: listing.marketplace_account_id,
          productId: target.productId,
          listingId: listing.id,
          payload: { newQuantity },
          idempotencyKey: `inv-${product.id}-${listing.id}-v${version}`,
        },
        trx,
      );
    }
  }
}

/** Accounts with an ACTIVE order hold on any row this listing target covers. */
async function accountsHoldingStock(trx: Trx, target: ListingTarget): Promise<Set<string>> {
  const rowIds = [target.productId];

  if (target.grouped) {
    const members = await trx
      .selectFrom('products')
      .select('id')
      .where('variant_group_lead_id', '=', target.productId)
      .execute();
    for (const m of members) if (m.id !== target.productId) rowIds.push(m.id);
  }

  const holds = await trx
    .selectFrom('order_holds')
    .select('marketplace_account_id')
    .where('status', '=', 'ACTIVE')
    .where(
      sql<boolean>`exists (select 1 from jsonb_array_elements(line_items) e where e->>'productId' in (${sql.join(rowIds)}))`,
    )
    .execute();

  return new Set(holds.map((h) => h.marketplace_account_id));
}

/**
 * Deducts sold quantity when an order is imported, then propagates.
 *
 * Line items are matched by productId first, falling back to SKU. An unmatched
 * SKU is logged and skipped rather than failing the import — the order is real
 * and must be recorded even if we cannot map it to a catalogue item.
 */
export async function handleOrderImported(
  importedOrder: ImportedOrder,
  sourceAccount: MarketplaceAccountRow,
): Promise<void> {
  for (const lineItem of importedOrder.lineItems) {
    let product: ProductRow | undefined;

    if (lineItem.productId) {
      product = await db
        .selectFrom('products')
        .selectAll()
        .where('id', '=', lineItem.productId)
        .executeTakeFirst();
    } else if (lineItem.sku && lineItem.sku.trim() !== '') {
      product = await db
        .selectFrom('products')
        .selectAll()
        .where('sku', '=', lineItem.sku)
        .executeTakeFirst();

      if (!product) {
        log.warn(
          { sku: lineItem.sku, marketplace: sourceAccount.marketplace_type },
          'Order imported but no product matches SKU — inventory not adjusted',
        );
      }
    }

    if (!product) continue;

    const soldQuantity = lineItem.quantity ?? 1;
    // Clamp at zero: a marketplace can report a sale larger than our stock if
    // we were already out of sync, and a negative quantity violates the CHECK
    // constraint on the products table.
    const newQuantity = Math.max(0, product.quantity - soldQuantity);

    log.info(
      {
        sku: product.sku,
        from: product.quantity,
        to: newQuantity,
        marketplace: sourceAccount.marketplace_type,
      },
      'Order imported — reducing quantity',
    );

    await propagateInventoryChange(product.id, newQuantity);
  }
}

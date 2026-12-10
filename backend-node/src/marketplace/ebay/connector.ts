import { db } from '../../db/index.js';
import type { MarketplaceAccountRow, MarketplaceListingRow, ProductRow } from '../../db/types.js';
import { loggerFor } from '../../logger.js';
import {
  healthy,
  inventoryFailure,
  inventorySuccess,
  publishFailure,
  publishSuccess,
  unhealthy,
  PermanentMarketplaceError,
  type ConnectorHealthResult,
  type ImportedOrder,
  type InventorySyncResult,
  type MarketplaceConnector,
  type PublishListingRequest,
  type PublishListingResult,
} from '../types.js';
import { ebayAuthProvider } from './auth-provider.js';
import { missingRequiredAspects } from './aspects.js';
import * as client from './client.js';
import { isNotFound } from '../http.js';
import { buildInventoryItemBody, buildOfferBody, ebayCategoryId } from './listing-mapper.js';
import { map as mapOrder } from './order-mapper.js';

const log = loggerFor('ebay-connector');

/** How far behind the poll watermark to re-scan for late-appearing orders. */
const ORDER_OVERLAP_MS = 2 * 60 * 60 * 1000;

/**
 * eBay marketplace connector. Port of EbayConnector.
 *
 * ── The three-step publish ───────────────────────────────────────────────────
 *
 *   1. PUT  /inventory_item/{sku}       — idempotent, keyed by OUR sku
 *   2. POST /offer                       — returns an eBay-generated offerId
 *   3. POST /offer/{offerId}/publish     — returns the live listingId
 *
 * The offerId is NOT the listingId, and both matter. The listingId goes in
 * external_listing_id; the offerId is stored in
 * marketplace_metadata["ebay_offer_id"] and is what update and delist need.
 * Losing it means the listing can no longer be managed through the API — hence
 * the sku is stored alongside it, so a lost offer can at least be recreated.
 */

/** Refreshes the token if needed and returns the current account row. */
/**
 * Exported for callers outside the connector that hit the eBay client directly
 * (fulfillment-notification). Every eBay call must go through this: the stored
 * access token lasts 2 hours and is otherwise only refreshed when a poll or
 * sync job happens to need it.
 */
export async function ensureValidToken(account: MarketplaceAccountRow): Promise<MarketplaceAccountRow> {
  if (await ebayAuthProvider.areCredentialsValid(account)) return account;

  log.info({ accountId: account.id }, 'eBay token expired or near-expiry — refreshing');
  await ebayAuthProvider.refreshAccessToken(account);

  // Re-read: refreshAccessToken wrote new credentials, so the caller's copy now
  // holds a stale access token.
  const refreshed = await db
    .selectFrom('marketplace_accounts')
    .selectAll()
    .where('id', '=', account.id)
    .executeTakeFirst();

  return refreshed ?? account;
}

function getOfferId(listing: MarketplaceListingRow): string | null {
  const value = listing.marketplace_metadata?.['ebay_offer_id'];
  return value === null || value === undefined ? null : String(value);
}

/**
 * eBay inventory is keyed by SKU, but external_listing_id holds the eBay
 * listingId — a different thing. The sku is written into metadata at publish
 * time precisely so inventory sync can find it later.
 */
function getSku(listing: MarketplaceListingRow): string | null {
  const value = listing.marketplace_metadata?.['sku'];
  return value === null || value === undefined ? null : String(value);
}

/** Creates an offer and extracts its ID, failing loudly if either step is empty. */
/**
 * eBay's error id for "this SKU already has an offer".
 *
 * The response carries the conflicting offerId in `parameters`, which is what
 * makes recovery possible rather than a dead end:
 *
 *   { "errors": [{ "errorId": 25002, "message": "... Offer entity already exists.",
 *                  "parameters": [{ "name": "offerId", "value": "262864374011" }] }] }
 */
const OFFER_ALREADY_EXISTS = 25002;

/** "The eBay listing associated with the inventory item … has an invalid quantity." */
const INVALID_QUANTITY = 25004;

/** True when eBay's error body carries this errorId. */
function hasEbayErrorId(err: PermanentMarketplaceError, errorId: number): boolean {
  if (!err.responseBody) return false;
  try {
    const errors = (JSON.parse(err.responseBody) as { errors?: unknown })?.errors;
    return Array.isArray(errors) && errors.some((e) => (e as { errorId?: unknown })?.errorId === errorId);
  } catch {
    return false;
  }
}

/**
 * PUTs the inventory item, first restocking a sold-out offer if eBay refuses.
 *
 * eBay decrements the offer's availableQuantity on every sale. A special-order
 * item sits at its special-order quantity in Gearline, but if the last sale
 * landed after the post-sale quantity push, the live offer is left at 0 —
 * "out of stock" on eBay while Gearline believes it is at 2. Every later
 * inventory-item PUT then fails with 25004, because eBay re-validates the live
 * listing against that 0 offer. A failed update marked the listing FAILED, and
 * the review queue used to turn FAILED into "ready to publish" (CLAV-KNOB-WHT,
 * Dec 2026).
 *
 * The fix is the same call syncInventory makes: set the item and offer
 * quantities together, then retry the full PUT once. Only when the quantity
 * being published is above 0 — a genuine 0 must still fail.
 */
async function putInventoryItem(
  account: MarketplaceAccountRow,
  sku: string,
  body: Record<string, unknown>,
  quantity: number,
  knownOfferId: string | null,
): Promise<void> {
  try {
    await client.createOrUpdateInventoryItem(account, sku, body);
    return;
  } catch (err) {
    if (!(err instanceof PermanentMarketplaceError)) throw err;
    if (quantity <= 0 || !hasEbayErrorId(err, INVALID_QUANTITY)) throw err;

    const offerIds = knownOfferId ? [knownOfferId] : await client.getOfferIdsForSku(account, sku);
    if (offerIds.length === 0) throw err;

    log.warn({ sku, offerIds, quantity }, 'eBay offer is sold out (25004) — restocking it before the inventory update');

    for (const offerId of offerIds) {
      await client.bulkUpdatePriceQuantity(account, sku, offerId, quantity);
    }

    await client.createOrUpdateInventoryItem(account, sku, body);
  }
}

/**
 * Digs the conflicting offerId out of an eBay error body.
 *
 * Returns null unless this really is 25002 with an offerId parameter — a
 * different error must never be mistaken for a recoverable conflict, and
 * adopting the wrong offer would attach this product to someone else's listing.
 */
function conflictingOfferId(err: PermanentMarketplaceError): string | null {
  if (!err.responseBody) return null;

  let parsed: unknown;

  try {
    parsed = JSON.parse(err.responseBody);
  } catch {
    return null; // not JSON — nothing to recover from
  }

  const errors = (parsed as { errors?: unknown })?.errors;
  if (!Array.isArray(errors)) return null;

  for (const entry of errors) {
    const record = entry as { errorId?: unknown; parameters?: unknown };
    if (record.errorId !== OFFER_ALREADY_EXISTS) continue;
    if (!Array.isArray(record.parameters)) continue;

    for (const parameter of record.parameters) {
      const p = parameter as { name?: unknown; value?: unknown };
      if (p.name === 'offerId' && typeof p.value === 'string' && p.value.trim() !== '') {
        return p.value;
      }
    }
  }

  return null;
}

/**
 * Creates the offer, or takes over the one eBay says already exists.
 *
 * An offer is left behind whenever a publish gets past step 2 and then fails —
 * which is exactly what the packageType bug did to every heavy item. Retrying
 * afterwards can never succeed: eBay refuses to create a second offer for the
 * SKU, and gearline holds no offerId, so the listing is unreachable forever.
 *
 * Adopting it also refreshes it, so an offer created by an earlier, buggier
 * build does not go live carrying stale data.
 */
async function createOrAdoptOffer(
  account: MarketplaceAccountRow,
  sku: string,
  body: Record<string, unknown>,
): Promise<string> {
  try {
    return await createOfferOrThrow(account, sku, body);
  } catch (err) {
    if (!(err instanceof PermanentMarketplaceError)) throw err;

    const offerId = conflictingOfferId(err);
    if (!offerId) throw err;

    log.info({ sku, offerId }, 'eBay offer already exists — adopting and updating it');

    await client.updateOffer(account, offerId, body);

    return offerId;
  }
}

async function createOfferOrThrow(
  account: MarketplaceAccountRow,
  sku: string,
  body: Record<string, unknown>,
): Promise<string> {
  const response = await client.createOffer(account, body);

  if (!response) {
    throw new PermanentMarketplaceError(`createOffer returned an empty response for SKU ${sku}`);
  }

  const offerId = response.offerId;

  if (!offerId || offerId.trim() === '') {
    throw new PermanentMarketplaceError(
      `createOffer returned no offerId for SKU ${sku} — response: ${JSON.stringify(response)}`,
    );
  }

  return offerId;
}

export const ebayConnector: MarketplaceConnector = {
  marketplaceType: 'EBAY',

  authProvider: ebayAuthProvider,

  async checkHealth(account: MarketplaceAccountRow): Promise<ConnectorHealthResult> {
    try {
      // A real call, not just a token-presence check: eBay tokens can be revoked
      // server-side while still looking valid locally.
      const valid = await client.verifyToken(await ensureValidToken(account));
      return valid ? healthy('EBAY') : unhealthy('EBAY', 'Token invalid or expired');
    } catch (err) {
      return unhealthy('EBAY', err instanceof Error ? err.message : String(err));
    }
  },

  // ── Listings ───────────────────────────────────────────────────────────────

  async publishListing(
    account: MarketplaceAccountRow,
    product: ProductRow,
    request: PublishListingRequest,
  ): Promise<PublishListingResult> {
    const current = await ensureValidToken(account);
    const sku = product.sku;

    /**
     * Checked BEFORE anything is created.
     *
     * eBay only rejects a missing category at publish — step 3 — by which point
     * the offer exists. That is how offer 262864374011 became an orphan: created,
     * unpublishable, and blocking every retry. Failing here costs nothing and
     * leaves nothing behind.
     */
    const categoryId = ebayCategoryId(request);

    if (!categoryId) {
      const message =
        `No eBay category set for "${product.title}". eBay will not publish a listing without ` +
        'one. Use the category search on this listing to pick a leaf category, which sets ' +
        'ebay_category_id in its overrides.';
      log.error({ sku }, 'eBay publish blocked — no category');
      return publishFailure(message);
    }

    /**
     * Required item specifics, checked before anything is created.
     *
     * eBay validates these at publish and names only ONE per attempt, so
     * discovering them by trial costs a round trip each. This names them all at
     * once — and, like the category check, leaves nothing behind when it fails.
     */
    const missing = await missingRequiredAspects(current, categoryId, request);

    if (missing.length > 0) {
      const message =
        `eBay requires ${missing.length} item specific${missing.length === 1 ? '' : 's'} for ` +
        `category ${categoryId} that this listing does not set: ${missing.join(', ')}. ` +
        'Fill them in under Item specifics on the listing.';
      log.error({ sku, categoryId, missing }, 'eBay publish blocked — missing required aspects');
      return publishFailure(message);
    }

    try {
      // Step 1 — inventory item. No offerId on hand here: a live listing whose
      // Gearline record lost it is found by SKU if eBay refuses the quantity.
      await putInventoryItem(current, sku, buildInventoryItemBody(product, request), request.quantity, null);
      log.info({ sku }, 'eBay inventory item created/updated');

      // Step 2 — offer
      const offerId = await createOrAdoptOffer(current, sku, buildOfferBody(sku, product, request));
      log.info({ offerId, sku }, 'eBay offer ready');

      // Step 3 — publish
      const publishResponse = await client.publishOffer(current, offerId);
      const listingId = publishResponse?.listingId;

      if (!listingId) {
        /**
         * The offer exists and may even be live, but we have no listingId to
         * store. Reported as a failure so the operator investigates — but the
         * offerId is included in the message, because a silently orphaned offer
         * is very hard to track down afterwards.
         */
        return publishFailure(
          `eBay published offer ${offerId} but returned no listingId. ` +
            'The offer may be live — check Seller Hub before republishing.',
        );
      }

      log.info({ offerId, listingId, sku }, 'eBay offer published');

      return publishSuccess(listingId, request.priceOverride ?? product.price, request.quantity, {
        ebay_offer_id: offerId,
        sku,
      });
    } catch (err) {
      if (err instanceof PermanentMarketplaceError) {
        log.error({ err, sku }, 'eBay rejected the listing');
        return publishFailure(err.message);
      }
      throw err; // retryable — let the consumer's ladder handle it
    }
  },

  async updateListing(
    account: MarketplaceAccountRow,
    product: ProductRow,
    existingListing: MarketplaceListingRow,
    request: PublishListingRequest,
  ): Promise<PublishListingResult> {
    const current = await ensureValidToken(account);
    const sku = product.sku;

    try {
      // Step 1 — full replace of the inventory item.
      await putInventoryItem(
        current,
        sku,
        buildInventoryItemBody(product, request),
        request.quantity,
        getOfferId(existingListing) ?? null,
      );
      log.info({ sku }, 'eBay inventory item updated');

      // Step 2 — update the offer, or recreate it if the ID was lost.
      const offerBody = buildOfferBody(sku, product, request);
      let offerId = getOfferId(existingListing);

      if (offerId) {
        try {
          await client.updateOffer(current, offerId, offerBody);
          log.info({ offerId, sku }, 'eBay offer updated');
        } catch (err) {
          /**
           * 404 (errorId 25710): the stored offer no longer exists on eBay —
           * ended or deleted in Seller Hub, or recreated by hand. Failing here
           * left the listing permanently stuck, because every retry PUT the
           * same dead ID. Instead create a fresh offer for the SKU, or adopt
           * the one eBay already has (createOrAdoptOffer handles 25002), and
           * carry on to publish. The new ID is returned in metadata and saved
           * by the dispatcher.
           */
          if (!isNotFound(err)) throw err;
          log.warn({ staleOfferId: offerId, sku }, 'Stored eBay offer no longer exists — recreating or adopting');
          offerId = await createOrAdoptOffer(current, sku, offerBody);
        }
      } else {
        // Recovery path: metadata lost the offerId (older listing, or a publish
        // that half-completed). Create a fresh offer rather than failing.
        // createOrAdopt rather than create: if an offer for the SKU already
        // exists, eBay refuses a second one, and adopting it is the fix.
        offerId = await createOrAdoptOffer(current, sku, offerBody);
        log.warn({ offerId, sku }, 'eBay offer was missing from metadata — created or adopted one');
      }

      // Step 3 — republish so the changes go live.
      const publishResponse = await client.publishOffer(current, offerId);
      const listingId = publishResponse?.listingId ?? existingListing.external_listing_id;

      log.info({ offerId, listingId, sku }, 'eBay offer republished');

      return publishSuccess(listingId ?? '', request.priceOverride ?? product.price, request.quantity, {
        ebay_offer_id: offerId,
        sku,
      });
    } catch (err) {
      if (err instanceof PermanentMarketplaceError) {
        log.error({ err, listingId: existingListing.external_listing_id }, 'eBay update failed');
        return publishFailure(err.message);
      }
      throw err;
    }
  },

  async delistListing(
    account: MarketplaceAccountRow,
    listing: MarketplaceListingRow,
  ): Promise<void> {
    const current = await ensureValidToken(account);
    const offerId = getOfferId(listing);

    if (!offerId) {
      /**
       * Nothing to withdraw. Returning rather than throwing is deliberate: the
       * job would otherwise retry five times and dead-letter over a listing
       * that has no eBay offer behind it, which is not a transient condition.
       *
       * Logged at WARN because it can also mean the offerId was lost while the
       * listing IS still live — worth a human look.
       */
      log.warn(
        { listingId: listing.id, externalListingId: listing.external_listing_id },
        'No ebay_offer_id in metadata — cannot withdraw. Check Seller Hub manually.',
      );
      return;
    }

    // withdrawOffer already absorbs 404 as success. Anything else rethrows —
    // a silently failed delist leaves an item for sale with no stock.
    await client.withdrawOffer(current, offerId);
    log.info({ offerId, externalListingId: listing.external_listing_id }, 'eBay offer withdrawn');
  },

  // ── Inventory ──────────────────────────────────────────────────────────────

  /**
   * Syncs quantity via read-modify-write.
   *
   * The Inventory API PUT is a FULL REPLACE. Sending only an availability block
   * would wipe the title, description, images, condition and aspects off a live
   * listing — so the current item is fetched, the quantity merged in, and the
   * complete body sent back.
   */
  async syncInventory(
    account: MarketplaceAccountRow,
    listing: MarketplaceListingRow,
    newQuantity: number,
  ): Promise<InventorySyncResult> {
    const current = await ensureValidToken(account);
    const sku = getSku(listing);

    if (!sku) {
      return inventoryFailure(
        `Cannot sync eBay inventory: no SKU in metadata for listing ${listing.id}. ` +
          'Re-publish the listing to repopulate it.',
      );
    }

    try {
      const existing = await client.getInventoryItem(current, sku);

      if (!existing) {
        // Blindly creating one here would publish a listing with no title or
        // images, so fail and ask for a republish instead.
        log.warn({ sku }, 'eBay inventory item not found — cannot sync quantity');
        return inventoryFailure(
          `eBay inventory item for SKU ${sku} not found; please re-publish the listing`,
        );
      }

      /**
       * The live quantity is the lower of the inventory-item quantity and the
       * offer's availableQuantity, and eBay decrements the offer one on every
       * sale. Updating only the inventory item is why a special-order listing
       * at 2 fell to 1 after a sale and never came back up. With the offerId on
       * hand, set both together.
       */
      const offerId = getOfferId(listing);

      if (offerId) {
        await client.bulkUpdatePriceQuantity(current, sku, offerId, newQuantity);
        log.info({ sku, offerId, newQuantity }, 'eBay inventory synced (item + offer)');
        return inventorySuccess(newQuantity);
      }

      log.warn({ sku, listingId: listing.id }, 'No eBay offerId on listing — syncing inventory item only');

      const merged = {
        ...existing,
        availability: { shipToLocationAvailability: { quantity: newQuantity } },
      };

      await client.createOrUpdateInventoryItem(current, sku, merged);
      log.info({ sku, newQuantity }, 'eBay inventory synced');

      return inventorySuccess(newQuantity);
    } catch (err) {
      if (err instanceof PermanentMarketplaceError) {
        return inventoryFailure(err.message);
      }
      throw err;
    }
  },

  // ── Orders ─────────────────────────────────────────────────────────────────

  async importOrders(
    account: MarketplaceAccountRow,
    since: Date | null,
  ): Promise<ImportedOrder[]> {
    const current = await ensureValidToken(account);

    /**
     * ── Overlap window ──────────────────────────────────────────────────────
     *
     * The filter is on creationDate, but an order does NOT appear in getOrders
     * the moment it is created — eBay writes order line items via back-end
     * batch jobs, so there is a lag of minutes. With a strict watermark, an
     * order created at 12:58 that only becomes visible at 13:03 is missed by
     * the 13:01 poll, and the 13:11 poll asks for creationdate >= 13:01 —
     * so it is skipped forever.
     *
     * Re-scanning the last ORDER_OVERLAP_MS on every poll fixes that. Already
     * imported orders are deduplicated on (marketplace_type, external_order_id)
     * in order-import, so the overlap costs one cheap lookup per order.
     *
     * lastmodifieddate is deliberately NOT used instead: eBay bumps it on old
     * orders for unrelated reasons (e.g. buyer account deletions), which would
     * import years-old sales and deduct inventory for them.
     *
     * Clamped to the account's created_at so a freshly connected account never
     * reaches back before it was connected (the first-run guard's promise).
     */
    const base = since ?? new Date(Date.now() - 86_400_000);
    let windowStart = new Date(base.getTime() - ORDER_OVERLAP_MS);
    const connectedAt = account.created_at ? new Date(account.created_at) : null;
    if (connectedAt && windowStart < connectedAt) windowStart = connectedAt;
    const sinceStr = windowStart.toISOString();

    const results: ImportedOrder[] = [];

    let offset = 0;
    let pages = 0;
    const MAX_PAGES = 100;

    while (pages < MAX_PAGES) {
      let page;

      try {
        page = await client.getOrders(current, sinceStr, offset);
      } catch (err) {
        /**
         * Return what was collected rather than throwing away a partial batch.
         * Orders already mapped are real sales; dropping them because page 4
         * failed would delay every one of them until the next poll.
         */
        log.error({ err, offset }, 'eBay importOrders failed — returning partial results');
        break;
      }

      const orders = page?.orders ?? [];
      if (orders.length === 0) break;

      for (const raw of orders) {
        const mapped = mapOrder(raw);
        if (mapped) results.push(mapped);
      }

      pages++;
      offset += orders.length;

      // eBay signals more pages with a `next` cursor.
      if (!page?.next) break;
    }

    if (pages >= MAX_PAGES) {
      log.warn({ MAX_PAGES }, 'eBay order import hit the page cap — results truncated');
    }

    log.info({ count: results.length, since: sinceStr, accountId: account.id }, 'Imported eBay orders');
    return results;
  },

  async importOrder(
    account: MarketplaceAccountRow,
    externalOrderId: string,
  ): Promise<ImportedOrder | null> {
    const current = await ensureValidToken(account);
    const raw = await client.getOrder(current, externalOrderId);

    if (!raw) {
      log.warn({ externalOrderId }, 'eBay order not found');
      return null;
    }

    const mapped = mapOrder(raw);

    if (!mapped) {
      // Malformed rather than missing — worth surfacing as an error so the
      // dispatcher records it, rather than silently skipping a real sale.
      throw new PermanentMarketplaceError(`Failed to map eBay order ${externalOrderId}`);
    }

    return mapped;
  },
};

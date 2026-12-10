import { config } from '../../config.js';
import type { MarketplaceAccountRow } from '../../db/types.js';
import { loggerFor } from '../../logger.js';
import { readCredentials } from '../../security/credential-encryptor.js';
import { apiRequest, isNotFound } from '../http.js';
import { PermanentMarketplaceError } from '../types.js';

const log = loggerFor('ebay-client');

/**
 * eBay Sell API client. Port of EbayApiClient.
 *
 * Covers the Inventory, Fulfillment, Account and Taxonomy APIs.
 *
 * ── The two-step listing model ───────────────────────────────────────────────
 *
 * eBay does not have a single "create listing" call. Publishing requires:
 *
 *   1. PUT  /inventory_item/{sku}        — the product (title, condition, images)
 *   2. POST /offer                        — the commercial terms (price, policies)
 *   3. POST /offer/{offerId}/publish      — makes it live, returns a listingId
 *
 * The inventory item is keyed by OUR SKU, which is what makes step 1 naturally
 * idempotent. Offers are keyed by an eBay-generated offerId that we must store.
 */

const MARKETPLACE_ID = 'EBAY_US';

function bearer(account: MarketplaceAccountRow): string {
  const credentials = readCredentials(account.encrypted_credentials);
  const token = credentials['access_token'];

  if (!token) {
    throw new PermanentMarketplaceError(`No access token for eBay account: ${account.id}`);
  }

  return token;
}

function url(path: string): string {
  return `${config.ebay.apiBaseUrl}${path}`;
}

// ── Inventory API ────────────────────────────────────────────────────────────

/**
 * Creates or replaces the inventory item for a SKU. Returns 204.
 *
 * Idempotent by SKU — safe to call repeatedly, which matters because publish
 * jobs retry.
 */
export async function createOrUpdateInventoryItem(
  account: MarketplaceAccountRow,
  sku: string,
  body: Record<string, unknown>,
): Promise<void> {
  await apiRequest({
    marketplace: 'eBay',
    method: 'PUT',
    url: url(`/sell/inventory/v1/inventory_item/${encodeURIComponent(sku)}`),
    accessToken: bearer(account),
    headers: { 'content-language': 'en-US' },
    json: body,
  });
}

/**
 * Fetches the current inventory item, or null when it does not exist.
 *
 * ── Why this exists ──────────────────────────────────────────────────────────
 *
 * PUT on this endpoint REPLACES the whole item, it does not merge. Sending a
 * quantity-only body would wipe the title, description, condition and images
 * off a live listing. So an inventory sync must read the existing item, merge
 * the new quantity into it, and PUT the complete body back.
 */
export async function getInventoryItem(
  account: MarketplaceAccountRow,
  sku: string,
): Promise<Record<string, unknown> | null> {
  try {
    const response = await apiRequest<Record<string, unknown>>({
      marketplace: 'eBay',
      method: 'GET',
      url: url(`/sell/inventory/v1/inventory_item/${encodeURIComponent(sku)}`),
      accessToken: bearer(account),
    });

    return response.body ?? null;
  } catch (err) {
    // Not yet created — the caller must send a full body rather than a merge.
    if (isNotFound(err)) return null;
    throw err;
  }
}

/**
 * Creates an offer. Returns { offerId }.
 *
 * Content-Language is REQUIRED by eBay on offer create/update. Omitting it
 * produces an opaque 400 that does not mention the header.
 */
export async function createOffer(
  account: MarketplaceAccountRow,
  body: Record<string, unknown>,
): Promise<{ offerId?: string } | null> {
  const response = await apiRequest<{ offerId?: string }>({
    marketplace: 'eBay',
    method: 'POST',
    url: url('/sell/inventory/v1/offer'),
    accessToken: bearer(account),
    headers: { 'content-language': 'en-US' },
    json: body,
  });

  return response.body ?? null;
}

/** Updates an offer's price, policies or category. Returns 204. */
export async function updateOffer(
  account: MarketplaceAccountRow,
  offerId: string,
  body: Record<string, unknown>,
): Promise<void> {
  await apiRequest({
    marketplace: 'eBay',
    method: 'PUT',
    url: url(`/sell/inventory/v1/offer/${encodeURIComponent(offerId)}`),
    accessToken: bearer(account),
    headers: { 'content-language': 'en-US' },
    json: body,
  });
}

/**
 * Sets the inventory-item quantity AND the offer's availableQuantity in one call.
 *
 * Both matter: when both are set, eBay lists the LOWER of the two. Gearline
 * publishes offers with availableQuantity, and eBay decrements it on every
 * sale, so topping up only the inventory item leaves the listing stuck at the
 * reduced offer quantity.
 *
 * eBay answers 200/207 with a per-SKU status, so a failure for this SKU is
 * read from the body and raised as a permanent error.
 */
export async function bulkUpdatePriceQuantity(
  account: MarketplaceAccountRow,
  sku: string,
  offerId: string,
  quantity: number,
): Promise<void> {
  const response = await apiRequest<{
    responses?: Array<{ sku?: string; offerId?: string; statusCode?: number; errors?: unknown[] }>;
  }>({
    marketplace: 'eBay',
    method: 'POST',
    url: url('/sell/inventory/v1/bulk_update_price_quantity'),
    accessToken: bearer(account),
    headers: { 'content-language': 'en-US' },
    json: {
      requests: [
        {
          sku,
          shipToLocationAvailability: { quantity },
          offers: [{ offerId, availableQuantity: quantity }],
        },
      ],
    },
  });

  const failed = (response.body?.responses ?? []).filter(
    (r) => r.statusCode !== undefined && r.statusCode !== 200,
  );

  if (failed.length > 0) {
    throw new PermanentMarketplaceError(
      `eBay bulkUpdatePriceQuantity failed for SKU ${sku}: ${JSON.stringify(failed).slice(0, 500)}`,
    );
  }
}

/**
 * The offerIds eBay holds for a SKU on this marketplace (GET /offer?sku=).
 * Empty when there are none — eBay answers 404 for a SKU with no offers.
 */
export async function getOfferIdsForSku(account: MarketplaceAccountRow, sku: string): Promise<string[]> {
  try {
    const response = await apiRequest<{ offers?: Array<{ offerId?: string; marketplaceId?: string }> }>({
      marketplace: 'eBay',
      method: 'GET',
      url: url(`/sell/inventory/v1/offer?sku=${encodeURIComponent(sku)}`),
      accessToken: bearer(account),
    });

    return (response.body?.offers ?? [])
      .filter((o) => !o.marketplaceId || o.marketplaceId === MARKETPLACE_ID)
      .map((o) => o.offerId)
      .filter((id): id is string => typeof id === 'string' && id.trim() !== '');
  } catch (err) {
    if (isNotFound(err)) return [];
    throw err;
  }
}

/** Publishes an offer, making it live. Returns { listingId }. */
export async function publishOffer(
  account: MarketplaceAccountRow,
  offerId: string,
): Promise<{ listingId?: string } | null> {
  const response = await apiRequest<{ listingId?: string }>({
    marketplace: 'eBay',
    method: 'POST',
    url: url(`/sell/inventory/v1/offer/${encodeURIComponent(offerId)}/publish`),
    accessToken: bearer(account),
  });

  return response.body ?? null;
}

/**
 * An offer's status — "PUBLISHED" (live) or "UNPUBLISHED" — or null when it
 * could not be read. GET /sell/inventory/v1/offer/{offerId}.
 */
export async function getOfferStatus(account: MarketplaceAccountRow, offerId: string): Promise<string | null> {
  try {
    const response = await apiRequest<{ status?: string }>({
      marketplace: 'eBay',
      method: 'GET',
      url: url(`/sell/inventory/v1/offer/${encodeURIComponent(offerId)}`),
      accessToken: bearer(account),
    });
    return typeof response.body?.status === 'string' ? response.body.status.toUpperCase() : null;
  } catch (err) {
    log.warn({ err, offerId }, 'Could not read eBay offer status');
    return null;
  }
}

/**
 * Withdraws (ends) an offer.
 *
 * Resolves rather than throwing when the offer is already not for sale — the
 * desired end state — so a listing ended by hand, or withdrawn by an earlier
 * delist, does not fail every retry and dead-letter:
 *
 *   404                         the offer is gone
 *   any other refusal, offer    already withdrawn (e.g. a sold item whose
 *   reads back UNPUBLISHED      republish was refused afterwards)
 *
 * A refusal while the offer still reads PUBLISHED, or cannot be read, rethrows:
 * the item may still be for sale.
 */
export async function withdrawOffer(
  account: MarketplaceAccountRow,
  offerId: string,
): Promise<void> {
  try {
    await apiRequest({
      marketplace: 'eBay',
      method: 'POST',
      url: url(`/sell/inventory/v1/offer/${encodeURIComponent(offerId)}/withdraw`),
      accessToken: bearer(account),
    });
  } catch (err) {
    if (isNotFound(err)) {
      log.info({ offerId }, 'eBay offer already gone — treating as withdrawn');
      return;
    }

    const status = await getOfferStatus(account, offerId);
    if (status !== null && status !== 'PUBLISHED') {
      log.info({ offerId, status }, 'eBay offer is not published — nothing to withdraw');
      return;
    }

    throw err;
  }
}

// ── Fulfillment API ──────────────────────────────────────────────────────────

export interface EbayOrdersResponse {
  total?: number;
  orders?: Array<Record<string, unknown>>;
  next?: string;
}

/** Fetches orders created since an ISO-8601 timestamp, 50 per page. */
export async function getOrders(
  account: MarketplaceAccountRow,
  since: string,
  offset: number,
): Promise<EbayOrdersResponse | null> {
  const response = await apiRequest<EbayOrdersResponse>({
    marketplace: 'eBay',
    method: 'GET',
    url: url('/sell/fulfillment/v1/order'),
    accessToken: bearer(account),
    query: { filter: `creationdate:[${since}..]`, limit: 50, offset },
  });

  return response.body ?? null;
}

export async function getOrder(
  account: MarketplaceAccountRow,
  orderId: string,
): Promise<Record<string, unknown> | null> {
  try {
    const response = await apiRequest<Record<string, unknown>>({
      marketplace: 'eBay',
      method: 'GET',
      url: url(`/sell/fulfillment/v1/order/${encodeURIComponent(orderId)}`),
      accessToken: bearer(account),
    });

    return response.body ?? null;
  } catch (err) {
    if (isNotFound(err)) {
      log.warn({ orderId }, 'eBay order not found');
      return null;
    }
    throw err;
  }
}

/**
 * Creates a shipping fulfillment, marking the order shipped.
 *
 * `lineItems` entries are { lineItemId, quantity }, where lineItemId is eBay's
 * own line ID captured at import time into OrderLineItem.externalListingId.
 * eBay rejects the call without them, which is why an order imported before
 * that field was populated cannot be marked shipped.
 */
export async function markOrderShipped(
  account: MarketplaceAccountRow,
  orderId: string,
  lineItems: Array<{ lineItemId: string; quantity: number }>,
  trackingNumber: string | null,
  carrier: string | null,
  shippedDate: string,
): Promise<void> {
  await apiRequest({
    marketplace: 'eBay',
    method: 'POST',
    url: url(`/sell/fulfillment/v1/order/${encodeURIComponent(orderId)}/shipping_fulfillment`),
    accessToken: bearer(account),
    json: {
      lineItems,
      shippedDate,
      // Carrier and tracking number are mutually dependent on eBay: send both
      // or neither. A blank tracking number with a carrier is rejected.
      ...(trackingNumber && trackingNumber.trim() !== ''
        ? { shippingCarrierCode: ebayCarrierCode(carrier), trackingNumber: trackingNumber.trim() }
        : {}),
    },
  });
}

/**
 * Maps Shopify's free-text tracking_company onto eBay's ShippingCarrierCodeType.
 * Shopify's own names for the common carriers ("USPS", "UPS", "FedEx") already
 * match; variants like "FedEx Ground" or "DHL Express" are normalised, and
 * anything unknown goes as "Other".
 */
function ebayCarrierCode(carrier: string | null): string {
  const c = (carrier ?? '').toLowerCase().replace(/[^a-z]/g, '');
  if (c.startsWith('usps') || c.includes('postal')) return 'USPS';
  if (c.startsWith('ups')) return 'UPS';
  if (c.startsWith('fedex')) return 'FedEx';
  if (c.startsWith('dhl')) return 'DHL';
  return 'Other';
}

// ── Account API — locations and policies ─────────────────────────────────────

export async function getMerchantLocations(
  account: MarketplaceAccountRow,
): Promise<Array<Record<string, unknown>>> {
  const response = await apiRequest<{ locations?: Array<Record<string, unknown>> }>({
    marketplace: 'eBay',
    method: 'GET',
    url: url('/sell/inventory/v1/location'),
    accessToken: bearer(account),
  });

  return response.body?.locations ?? [];
}

/**
 * Creates a merchant location. Returns 204.
 *
 * eBay requires at least one location on every offer before it can be
 * published, so this is part of first-time setup rather than an optional extra.
 */
export async function createMerchantLocation(
  account: MarketplaceAccountRow,
  merchantLocationKey: string,
  name: string,
  addressLine1: string | null,
  city: string | null,
  stateOrProvince: string | null,
  postalCode: string | null,
): Promise<void> {
  const address: Record<string, unknown> = {};

  if (addressLine1?.trim()) address['addressLine1'] = addressLine1.trim();
  if (city?.trim()) address['city'] = city.trim();
  if (stateOrProvince?.trim()) address['stateOrProvince'] = stateOrProvince.trim().toUpperCase();
  if (postalCode?.trim()) address['postalCode'] = postalCode.trim();
  address['country'] = 'US';

  await apiRequest({
    marketplace: 'eBay',
    method: 'POST',
    url: url(`/sell/inventory/v1/location/${encodeURIComponent(merchantLocationKey.trim())}`),
    accessToken: bearer(account),
    json: {
      location: { address },
      locationTypes: ['WAREHOUSE'],
      name: name.trim(),
      merchantLocationStatus: 'ENABLED',
    },
  });
}

export async function getFulfillmentPolicies(
  account: MarketplaceAccountRow,
): Promise<Array<Record<string, unknown>>> {
  const response = await apiRequest<{ fulfillmentPolicies?: Array<Record<string, unknown>> }>({
    marketplace: 'eBay',
    method: 'GET',
    url: url('/sell/account/v1/fulfillment_policy'),
    accessToken: bearer(account),
    query: { marketplace_id: MARKETPLACE_ID },
  });

  return response.body?.fulfillmentPolicies ?? [];
}

export async function getPaymentPolicies(
  account: MarketplaceAccountRow,
): Promise<Array<Record<string, unknown>>> {
  const response = await apiRequest<{ paymentPolicies?: Array<Record<string, unknown>> }>({
    marketplace: 'eBay',
    method: 'GET',
    url: url('/sell/account/v1/payment_policy'),
    accessToken: bearer(account),
    query: { marketplace_id: MARKETPLACE_ID },
  });

  return response.body?.paymentPolicies ?? [];
}

export async function getReturnPolicies(
  account: MarketplaceAccountRow,
): Promise<Array<Record<string, unknown>>> {
  const response = await apiRequest<{ returnPolicies?: Array<Record<string, unknown>> }>({
    marketplace: 'eBay',
    method: 'GET',
    url: url('/sell/account/v1/return_policy'),
    accessToken: bearer(account),
    query: { marketplace_id: MARKETPLACE_ID },
  });

  return response.body?.returnPolicies ?? [];
}

// ── Taxonomy API ─────────────────────────────────────────────────────────────

/** Category tree 0 is eBay US. */
export async function getCategorySuggestions(
  account: MarketplaceAccountRow,
  query: string,
): Promise<Array<Record<string, unknown>>> {
  const response = await apiRequest<{ categorySuggestions?: Array<Record<string, unknown>> }>({
    marketplace: 'eBay',
    method: 'GET',
    url: url('/commerce/taxonomy/v1/category_tree/0/get_category_suggestions'),
    accessToken: bearer(account),
    /**
     * The parameter is `q`, not `category_name`. eBay is explicit about it:
     *
     *   62007 API_TAXONOMY / REQUEST
     *   "Missing keyword 'q'. Please specify a valid set of keywords that best
     *    describes your item."  (fieldName: q)
     *
     * `category_name` is silently ignored, so every search arrived with no
     * keywords at all and came back 400 — which the route then wrapped as a
     * 502, hiding the one message that named the problem.
     *
     * The tree id 0 in the path is EBAY_US.
     */
    query: { q: query },
  });

  return response.body?.categorySuggestions ?? [];
}

/**
 * Required and optional item specifics ("aspects") for a leaf category.
 *
 * eBay enforces required aspects only at PUBLISH, and reports them ONE AT A
 * TIME — publish, get told "Number of Keys is missing", add it, publish, get
 * told the next one. Fetching the list up front turns that loop into a single
 * answer.
 *
 * Shapes verified against eBay's OpenAPI spec for the Taxonomy API:
 *   query param  category_id
 *   response     { aspects: [ { localizedAspectName, aspectConstraint: { aspectRequired } } ] }
 *
 * Tree id 0 is EBAY_US, matching getCategorySuggestions.
 */
export async function getItemAspectsForCategory(
  account: MarketplaceAccountRow,
  categoryId: string,
): Promise<Array<{ name: string; required: boolean }>> {
  const response = await apiRequest<{
    aspects?: Array<{
      localizedAspectName?: string;
      aspectConstraint?: { aspectRequired?: boolean };
    }>;
  }>({
    marketplace: 'eBay',
    method: 'GET',
    url: url('/commerce/taxonomy/v1/category_tree/0/get_item_aspects_for_category'),
    accessToken: bearer(account),
    query: { category_id: categoryId },
  });

  return (response.body?.aspects ?? [])
    .map((aspect) => ({
      name: aspect.localizedAspectName ?? '',
      required: aspect.aspectConstraint?.aspectRequired === true,
    }))
    .filter((aspect) => aspect.name !== '');
}

/** Health check — cheap authenticated call. */
export async function verifyToken(account: MarketplaceAccountRow): Promise<boolean> {
  try {
    await getMerchantLocations(account);
    return true;
  } catch {
    return false;
  }
}

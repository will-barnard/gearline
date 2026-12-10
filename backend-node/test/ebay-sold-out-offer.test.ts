import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { MarketplaceAccountRow, MarketplaceListingRow, ProductRow } from '../src/db/types.js';
import { PermanentMarketplaceError, type PublishListingRequest } from '../src/marketplace/types.js';

/**
 * A live eBay offer whose availableQuantity eBay decremented to 0 makes every
 * inventory-item PUT fail with 25004. The connector restocks the offer to the
 * quantity being published and retries once (CLAV-KNOB-WHT, Dec 2026).
 */

const h = vi.hoisted(() => ({
  putItem: vi.fn(),
  bulk: vi.fn(),
  offersForSku: vi.fn(),
  createOffer: vi.fn(),
  updateOffer: vi.fn(),
  publishOffer: vi.fn(),
}));

vi.mock('../src/db/index.js', () => ({ db: {}, sql: () => ({}) }));
vi.mock('../src/marketplace/ebay/auth-provider.js', () => ({
  ebayAuthProvider: { areCredentialsValid: async () => true },
}));
vi.mock('../src/marketplace/ebay/aspects.js', () => ({ missingRequiredAspects: async () => [] }));
vi.mock('../src/marketplace/ebay/client.js', async (importActual) => {
  const actual = await importActual<typeof import('../src/marketplace/ebay/client.js')>();
  return {
    ...actual,
    createOrUpdateInventoryItem: h.putItem,
    bulkUpdatePriceQuantity: h.bulk,
    getOfferIdsForSku: h.offersForSku,
    createOffer: h.createOffer,
    updateOffer: h.updateOffer,
    publishOffer: h.publishOffer,
  };
});

import { ebayConnector } from '../src/marketplace/ebay/connector.js';

const account = { id: 'acct-1', marketplace_type: 'EBAY' } as unknown as MarketplaceAccountRow;
const product = { id: 'p1', sku: 'CLAV-KNOB-WHT', title: 'White', price: '25.00' } as unknown as ProductRow;
const request = {
  quantity: 2,
  imageUrls: [],
  extraParams: { ebay_category_id: '123' },
} as unknown as PublishListingRequest;

const soldOut = () =>
  new PermanentMarketplaceError(
    'eBay API error (HTTP 400)',
    400,
    JSON.stringify({ errors: [{ errorId: 25004, parameters: [{ name: '0', value: 'AVAILABLE_QUANTITY' }] }] }),
  );

beforeEach(() => {
  for (const fn of Object.values(h)) fn.mockReset();
  h.publishOffer.mockResolvedValue({ listingId: '900086693928' });
  h.createOffer.mockResolvedValue({ offerId: 'offer-new' });
});

describe('eBay sold-out offer recovery', () => {
  it('update: restocks the stored offer and retries the inventory PUT', async () => {
    h.putItem.mockRejectedValueOnce(soldOut()).mockResolvedValueOnce(undefined);
    const listing = {
      id: 'l1',
      external_listing_id: '900086693928',
      marketplace_metadata: { ebay_offer_id: '355744528011', sku: 'CLAV-KNOB-WHT' },
    } as unknown as MarketplaceListingRow;

    const result = await ebayConnector.updateListing(account, product, listing, request);

    expect(result.success).toBe(true);
    expect(h.bulk).toHaveBeenCalledWith(account, 'CLAV-KNOB-WHT', '355744528011', 2);
    expect(h.offersForSku).not.toHaveBeenCalled();
    expect(h.putItem).toHaveBeenCalledTimes(2);
  });

  it('publish: finds the offer by SKU when Gearline lost it', async () => {
    h.putItem.mockRejectedValueOnce(soldOut()).mockResolvedValueOnce(undefined);
    h.offersForSku.mockResolvedValue(['355744528011']);

    const result = await ebayConnector.publishListing(account, product, request);

    expect(result.success).toBe(true);
    expect(h.bulk).toHaveBeenCalledWith(account, 'CLAV-KNOB-WHT', '355744528011', 2);
  });

  it('does not restock when the quantity being published is 0', async () => {
    h.putItem.mockRejectedValue(soldOut());
    const listing = { id: 'l1', marketplace_metadata: { ebay_offer_id: 'o1' } } as unknown as MarketplaceListingRow;

    const result = await ebayConnector.updateListing(account, product, listing, { ...request, quantity: 0 });

    expect(result.success).toBe(false);
    expect(h.bulk).not.toHaveBeenCalled();
  });

  it('leaves other eBay errors alone', async () => {
    h.putItem.mockRejectedValue(
      new PermanentMarketplaceError('bad weight', 400, JSON.stringify({ errors: [{ errorId: 25020 }] })),
    );
    const listing = { id: 'l1', marketplace_metadata: { ebay_offer_id: 'o1' } } as unknown as MarketplaceListingRow;

    const result = await ebayConnector.updateListing(account, product, listing, request);

    expect(result.success).toBe(false);
    expect(h.bulk).not.toHaveBeenCalled();
  });
});

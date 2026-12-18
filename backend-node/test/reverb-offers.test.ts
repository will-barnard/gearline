import { describe, expect, it } from 'vitest';

import { resolveOffersEnabled, toReverbRequest } from '../src/marketplace/reverb/listing-mapper.js';
import type { ProductRow } from '../src/db/types.js';
import type { PublishListingRequest } from '../src/marketplace/types.js';

/** offers_enabled: listing override → account default → omitted. */

const product = {
  id: '11111111-1111-1111-1111-111111111111',
  sku: 'RHODES-LID-73',
  title: 'Rhodes Mark I 73 lid',
  description: 'A lid',
  brand: 'Rhodes',
  condition: 'NEW',
  price: '450.00',
  image_urls: [],
} as unknown as ProductRow;

function request(extraParams: Record<string, unknown> = {}): PublishListingRequest {
  return {
    titleOverride: null,
    descriptionOverride: null,
    priceOverride: null,
    quantity: 1,
    imageUrls: [],
    categoryId: null,
    conditionMapping: null,
    shippingDetails: null,
    extraParams,
  } as PublishListingRequest;
}

function body(extra: Record<string, unknown>, accountSettings?: Record<string, unknown> | null) {
  return toReverbRequest(product, request(extra), {
    conditionUuid: 'c',
    categoryUuid: 'k',
    accountSettings,
  });
}

describe('Reverb offers_enabled', () => {
  it('is omitted when neither the listing nor the account sets it', () => {
    expect('offers_enabled' in body({}, {})).toBe(false);
    expect('offers_enabled' in body({}, null)).toBe(false);
    expect('offers_enabled' in body({})).toBe(false);
  });

  it('sends false from a listing override', () => {
    expect(body({ reverb_offers_enabled: 'false' }, {})['offers_enabled']).toBe(false);
  });

  it('sends true from a listing override (needed to turn offers back on)', () => {
    expect(body({ reverb_offers_enabled: 'true' }, {})['offers_enabled']).toBe(true);
  });

  it('falls back to the account default', () => {
    expect(body({}, { reverb_offers_enabled: 'false' })['offers_enabled']).toBe(false);
  });

  it('lets a listing override beat the account default', () => {
    expect(body({ reverb_offers_enabled: 'true' }, { reverb_offers_enabled: 'false' })['offers_enabled']).toBe(true);
    expect(body({ reverb_offers_enabled: 'false' }, { reverb_offers_enabled: 'true' })['offers_enabled']).toBe(false);
  });

  it('treats a blank override as unset', () => {
    expect(body({ reverb_offers_enabled: '' }, { reverb_offers_enabled: 'false' })['offers_enabled']).toBe(false);
  });

  it('never forwards the raw override key to Reverb', () => {
    expect('reverb_offers_enabled' in body({ reverb_offers_enabled: 'false' }, {})).toBe(false);
  });

  it('accepts real booleans and ignores junk', () => {
    expect(resolveOffersEnabled({ reverb_offers_enabled: false }, null)).toBe(false);
    expect(resolveOffersEnabled({ reverb_offers_enabled: 'FALSE' }, null)).toBe(false);
    expect(resolveOffersEnabled({ reverb_offers_enabled: 'maybe' }, null)).toBe(null);
  });
});

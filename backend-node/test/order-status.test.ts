import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/db/index.js', () => ({ db: {}, sql: () => ({}) }));
vi.mock('../src/marketplace/registry.js', () => ({ getConnector: vi.fn(), hasConnector: () => false }));

import { parentTitleFor } from '../src/dto/mappers.js';
import { isStatusAdvance, orderStatusFromMarketplace } from '../src/services/order-status.js';

describe('orderStatusFromMarketplace', () => {
  it.each([
    ['shipped', 'SHIPPED'],
    ['picked_up', 'DELIVERED'],
    ['received', 'DELIVERED'],
    ['cancelled', 'CANCELLED'],
    ['refunded', 'REFUNDED'],
    ['paid', null],
    ['unpaid', null],
  ])('Reverb %s → %s', (raw, expected) => {
    expect(orderStatusFromMarketplace('REVERB', raw)).toBe(expected);
  });

  it.each([
    ['fulfilled', 'SHIPPED'],
    ['cancelled', 'CANCELLED'],
    ['not_started', null],
    ['in_progress', null],
  ])('eBay %s → %s', (raw, expected) => {
    expect(orderStatusFromMarketplace('EBAY', raw)).toBe(expected);
  });
});

describe('isStatusAdvance', () => {
  it('moves forward', () => {
    expect(isStatusAdvance('IMPORTED', 'SHIPPED')).toBe(true);
    expect(isStatusAdvance('SHIPPED', 'DELIVERED')).toBe(true);
    expect(isStatusAdvance('IMPORTED', 'CANCELLED')).toBe(true);
  });

  it('never steps back or leaves a terminal status', () => {
    expect(isStatusAdvance('DELIVERED', 'SHIPPED')).toBe(false);
    expect(isStatusAdvance('CANCELLED', 'SHIPPED')).toBe(false);
    expect(isStatusAdvance('SHIPPED', 'SHIPPED')).toBe(false);
  });
});

describe('parentTitleFor', () => {
  it('names the Shopify product when the title is only the variant', () => {
    expect(parentTitleFor({ title: 'White', shopify_product_title: 'Clavinet Knob and Slider Cap' })).toBe(
      'Clavinet Knob and Slider Cap',
    );
  });

  it('adds nothing when the title already carries it', () => {
    expect(parentTitleFor({ title: 'Rhodes Lid - Large', shopify_product_title: 'Rhodes Lid' })).toBeNull();
    expect(parentTitleFor({ title: 'Vox Jaguar', shopify_product_title: null })).toBeNull();
  });
});

import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/db/index.js', () => ({ db: {}, sql: () => ({}) }));
vi.mock('../src/queue/sync-job-producer.js', () => ({ enqueue: vi.fn() }));

import { AWAITING_PAYMENT_STATUSES, RESCAN_IMPORTABLE_STATUSES } from '../src/marketplace/reverb/order-window.js';
import { decideHold } from '../src/services/order-holds.js';
import { channelQuantity } from '../src/services/special-order.js';

/**
 * Holds for unpaid orders (accepted Reverb offers): the units are reserved on
 * every other channel until the buyer pays, and released if they never do.
 */

describe('channelQuantity with holds', () => {
  it('offers stock minus held', () => {
    expect(channelQuantity({ quantity: 2, special_order_quantity: null, held_quantity: 1 })).toBe(1);
  });

  it('takes a one-off item to 0 — it comes down elsewhere', () => {
    expect(channelQuantity({ quantity: 1, special_order_quantity: null, held_quantity: 1 })).toBe(0);
  });

  it('reserves from the special-order quantity when there is no stock', () => {
    expect(channelQuantity({ quantity: 0, special_order_quantity: 2, held_quantity: 1 })).toBe(1);
  });

  it('never goes negative', () => {
    expect(channelQuantity({ quantity: 1, special_order_quantity: null, held_quantity: 3 })).toBe(0);
  });

  it('is unchanged when nothing is held', () => {
    expect(channelQuantity({ quantity: 3, special_order_quantity: null })).toBe(3);
    expect(channelQuantity({ quantity: 3, special_order_quantity: null, held_quantity: 0 })).toBe(3);
  });
});

describe('decideHold', () => {
  const base = {
    paidStatuses: RESCAN_IMPORTABLE_STATUSES,
    awaitingStatuses: AWAITING_PAYMENT_STATUSES,
    ageMs: 3_600_000,
    maxDays: 7,
    alreadyImported: false,
  };

  it.each(['unpaid', 'payment_pending', 'partially_paid', 'pending_review'])('keeps a recent %s order held', (status) => {
    expect(decideHold({ ...base, status })).toEqual({ kind: 'keep' });
  });

  it('keeps a paid order held until the import converts it', () => {
    expect(decideHold({ ...base, status: 'paid' })).toEqual({ kind: 'keep' });
  });

  it('converts once the order has been imported', () => {
    expect(decideHold({ ...base, status: 'paid', alreadyImported: true })).toEqual({ kind: 'convert' });
  });

  it.each(['cancelled', 'refunded', 'blocked'])('releases a %s order', (status) => {
    expect(decideHold({ ...base, status })).toEqual({ kind: 'release', reason: `order ${status}` });
  });

  it('releases an order the marketplace no longer returns', () => {
    expect(decideHold({ ...base, status: null }).kind).toBe('release');
  });

  it('releases an order left unpaid past the limit', () => {
    const action = decideHold({ ...base, status: 'unpaid', ageMs: 8 * 86_400_000 });
    expect(action).toEqual({ kind: 'release', reason: 'still unpaid after 7 days' });
  });

});

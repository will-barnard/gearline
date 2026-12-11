import { Router } from 'express';
import { z } from 'zod';

import { db } from '../db/index.js';
import { parsePageRequest, toPage } from '../db/page.js';
import type { OrderStatus } from '../db/types.js';
import { toOrderDto } from '../dto/mappers.js';
import { asyncHandler, ResourceNotFoundError } from '../http/errors.js';
import { resendShipment } from '../services/fulfillment-notification.js';
import { startStatusRefresh } from '../services/order-status.js';

/**
 * Port of OrderController. Mounted at /api/v1/orders. Read-only apart from
 * the shipment-resend action.
 */
export const ordersRouter: Router = Router();

const uuidSchema = z.string().uuid('must be a valid UUID');

const ORDER_STATUSES: OrderStatus[] = [
  'IMPORTED',
  'ACKNOWLEDGED',
  'PROCESSING',
  'SHIPPED',
  'DELIVERED',
  'CANCELLED',
  'REFUNDED',
  'DISPUTED',
];

ordersRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const { page, size } = parsePageRequest(req.query, { maxSize: 200, defaultSize: 50 });
    const status = req.query.status as OrderStatus | undefined;
    const filterStatus = status && ORDER_STATUSES.includes(status) ? status : null;

    let listQuery = db.selectFrom('orders').selectAll();
    let countQuery = db.selectFrom('orders').select((eb) => eb.fn.countAll<string>().as('count'));

    if (filterStatus) {
      listQuery = listQuery.where('order_status', '=', filterStatus);
      countQuery = countQuery.where('order_status', '=', filterStatus);
    }

    const [rows, countRow] = await Promise.all([
      // Sorted by imported_at, not created_at — matches the Java controller and
      // is what the Orders screen expects (newest import first).
      listQuery.orderBy('imported_at', 'desc').limit(size).offset(page * size).execute(),
      countQuery.executeTakeFirst(),
    ]);

    const total = Number.parseInt(countRow?.count ?? '0', 10);

    // Link each mirrored order to its page in Shopify admin.
    const shop = await db
      .selectFrom('marketplace_accounts')
      .select('external_account_id')
      .where('marketplace_type', '=', 'SHOPIFY')
      .where('active', '=', true)
      .executeTakeFirst();
    const handle = shop?.external_account_id?.replace(/\.myshopify\.com$/, '') ?? null;

    res.json(
      toPage(
        rows.map((o) => ({
          ...toOrderDto(o),
          ...(handle && o.shopify_order_id
            ? { shopifyOrderUrl: `https://admin.shopify.com/store/${handle}/orders/${o.shopify_order_id}` }
            : {}),
        })),
        total,
        page,
        size,
      ),
    );
  }),
);

ordersRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = uuidSchema.parse(req.params.id);

    const order = await db.selectFrom('orders').selectAll().where('id', '=', id).executeTakeFirst();

    if (!order) throw new ResourceNotFoundError('Order', id);

    res.json(toOrderDto(order));
  }),
);

/**
 * Re-sends tracking to the order's marketplace from the tracking saved on the
 * order. For when the fulfillments/create webhook reached Gearline but the
 * marketplace call failed (the order stays unshipped with tracking saved).
 *
 * 200 with { outcome, message?, order } — FAILED is a normal outcome here, not
 * an HTTP error, so the UI can show Reverb/eBay's reason.
 */
/**
 * Re-reads every open Reverb and eBay order and applies its marketplace status
 * (services/order-status.ts). Background work: 202 with how many it will check.
 * Declared before /:id routes so "refresh-statuses" is not parsed as an id.
 */
ordersRouter.post(
  '/refresh-statuses',
  asyncHandler(async (_req, res) => {
    const count = await startStatusRefresh();
    if (count === null) {
      res.status(409).json({ detail: 'A status refresh is already running.' });
      return;
    }
    res.status(202).json({ checking: count });
  }),
);

ordersRouter.post(
  '/:id/resend-shipment',
  asyncHandler(async (req, res) => {
    const id = uuidSchema.parse(req.params.id);

    const result = await resendShipment(id);
    if (!result) throw new ResourceNotFoundError('Order', id);

    const order = await db.selectFrom('orders').selectAll().where('id', '=', id).executeTakeFirstOrThrow();
    res.json({ ...result, order: toOrderDto(order) });
  }),
);

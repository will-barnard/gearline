-- Holds for marketplace orders that exist but are not paid yet.
--
-- An accepted Reverb offer creates the order before the buyer pays. gearline
-- no longer imports unpaid orders (no address, no money), but the item must
-- not sell twice in the meantime. A hold reserves the units: every
-- marketplace is offered stock minus held (special-order.ts channelQuantity),
-- so a one-off instrument comes down from eBay and Gear Exchange while the
-- Reverb buyer pays.
--
--   ACTIVE     reserving stock; products.held_quantity includes it
--   CONVERTED  the order was paid and imported; the normal sale deduction
--              took over
--   RELEASED   the order was cancelled, vanished, or went unpaid too long;
--              the units went back on sale and delisted channels were relisted
--
-- held_quantity is kept apart from quantity on purpose: quantity is Shopify's
-- stock and every Shopify webhook and resync rewrites it. A hold must survive
-- those writes.

ALTER TABLE products
    ADD COLUMN held_quantity INTEGER NOT NULL DEFAULT 0 CHECK (held_quantity >= 0);

CREATE TABLE order_holds (
    id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    marketplace_account_id UUID NOT NULL REFERENCES marketplace_accounts(id),
    marketplace_type       VARCHAR(30) NOT NULL,
    external_order_id      VARCHAR(255) NOT NULL,
    status                 VARCHAR(16) NOT NULL DEFAULT 'ACTIVE'
                               CHECK (status IN ('ACTIVE', 'CONVERTED', 'RELEASED')),
    -- [{ productId, sku, quantity }] — the rows whose held_quantity this raised
    line_items             JSONB NOT NULL DEFAULT '[]'::jsonb,
    -- Listings that were live on OTHER channels when the hold began; the ones
    -- the hold took down are republished on release.
    relist_listing_ids     JSONB NOT NULL DEFAULT '[]'::jsonb,
    marketplace_status     VARCHAR(64) NULL,
    release_reason         VARCHAR(255) NULL,
    created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
    resolved_at            TIMESTAMPTZ NULL,
    UNIQUE (marketplace_type, external_order_id)
);

CREATE INDEX idx_order_holds_active ON order_holds (marketplace_account_id) WHERE status = 'ACTIVE';

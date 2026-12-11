-- The Shopify PRODUCT's title, kept beside the variant row's own title.
--
-- products.title follows the account's variant title template, which for some
-- product types is just the variant ("White", "$4,100"). That is right for the
-- marketplace listing but leaves gearline's own lists unreadable, so the UI
-- shows "<product> · <variant>" from this column. NULL until the next Shopify
-- webhook or resync for the product.

ALTER TABLE products
    ADD COLUMN shopify_product_title VARCHAR(500) NULL;

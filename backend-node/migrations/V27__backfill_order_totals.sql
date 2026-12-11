-- Orders imported before the Reverb mapper read amount_total (the July 2026
-- history import, and a couple since) were stored with total_amount 0 while
-- their subtotal, shipping and tax are present. The Orders page showed $0.00
-- for 322 of 329 orders. Rebuild the total from its parts, as the mapper now
-- does when a marketplace sends no total.

UPDATE orders
SET total_amount = COALESCE(subtotal, 0) + COALESCE(shipping_total, 0) + COALESCE(tax_total, 0),
    updated_at   = now()
WHERE COALESCE(total_amount, 0) = 0
  AND COALESCE(subtotal, 0) + COALESCE(shipping_total, 0) + COALESCE(tax_total, 0) > 0;

import { Router } from 'express';
import { z } from 'zod';

import { db, sql } from '../db/index.js';
import { jsonMerge, toJson } from '../db/json.js';
import type { PricingProfileRow } from '../db/types.js';
import { toMarketplaceAccountDto } from '../dto/mappers.js';
import {
  ApiError,
  asyncHandler,
  OptimisticLockError,
  ResourceNotFoundError,
} from '../http/errors.js';
import { loggerFor } from '../logger.js';
import { getConnector, hasConnector } from '../marketplace/registry.js';
import { syncAllProducts } from '../marketplace/shopify/initial-sync.js';
import {
  getCategories as getReverbCategories,
  getShippingProfiles as getReverbShippingProfiles,
} from '../marketplace/reverb/client.js';
import * as ebayClient from '../marketplace/ebay/client.js';
import { ebayAuthProvider } from '../marketplace/ebay/auth-provider.js';
import * as gxClient from '../marketplace/gear-exchange/client.js';
import { config } from '../config.js';
import { randomBytes } from 'node:crypto';
import { backfillListingsForNewAccount } from '../services/listing-backfill.js';
import { encrypt, readCredentials } from '../security/credential-encryptor.js';

const log = loggerFor('marketplace-accounts');

/**
 * Port of MarketplaceAccountController. Mounted at /api/v1/marketplace/accounts.
 *
 * Only the endpoints that touch nothing but the database are implemented here.
 * The connector-backed ones (health-check, sync-products, the eBay config and
 * category lookups, Reverb shipping profiles, and account creation with listing
 * backfill) stay on the Java service under the strangler routing — they call
 * live marketplace APIs and depend on the connector layer.
 *
 * They are declared at the bottom returning 501 so a routing mistake surfaces
 * as an obvious error rather than a confusing 404.
 */
export const marketplaceAccountsRouter: Router = Router();

const uuidSchema = z.string().uuid('must be a valid UUID');

async function loadProfile(profileId: string | null): Promise<PricingProfileRow | null> {
  if (!profileId) return null;
  const row = await db
    .selectFrom('pricing_profiles')
    .selectAll()
    .where('id', '=', profileId)
    .executeTakeFirst();
  return row ?? null;
}

// ── GET / ────────────────────────────────────────────────────────────────────

marketplaceAccountsRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    const accounts = await db
      .selectFrom('marketplace_accounts')
      .selectAll()
      .orderBy('created_at', 'asc')
      .execute();

    // Resolve every referenced pricing profile in one query rather than one per
    // account (the Java version did a lookup per row).
    const profileIds = [
      ...new Set(accounts.map((a) => a.pricing_profile_id).filter((id): id is string => id !== null)),
    ];

    const profiles = profileIds.length
      ? await db.selectFrom('pricing_profiles').selectAll().where('id', 'in', profileIds).execute()
      : [];

    const profileById = new Map(profiles.map((p) => [p.id, p]));

    res.json(
      accounts.map((a) =>
        toMarketplaceAccountDto(a, a.pricing_profile_id ? profileById.get(a.pricing_profile_id) : null),
      ),
    );
  }),
);

// ── GET /:id ─────────────────────────────────────────────────────────────────

marketplaceAccountsRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = uuidSchema.parse(req.params.id);

    const account = await db
      .selectFrom('marketplace_accounts')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst();

    if (!account) throw new ResourceNotFoundError('MarketplaceAccount', id);

    res.json(toMarketplaceAccountDto(account, await loadProfile(account.pricing_profile_id)));
  }),
);

// ── PATCH /:id/toggle ────────────────────────────────────────────────────────

/**
 * Enable/disable an account. `active` arrives as a QUERY parameter, not a body
 * field — matching @RequestParam boolean active. The frontend calls
 * `api.patch('/marketplace/accounts/${id}/toggle?active=false')`.
 */
marketplaceAccountsRouter.patch(
  '/:id/toggle',
  asyncHandler(async (req, res) => {
    const id = uuidSchema.parse(req.params.id);
    const activeRaw = req.query.active;

    if (activeRaw === undefined) {
      throw new ApiError(400, 'Missing parameter', "Required query parameter 'active' is not present");
    }

    const active = String(activeRaw) === 'true';

    const patch: Record<string, unknown> = { active, updated_at: new Date() };
    // Disabling an account also marks it disconnected; enabling does not
    // presume connectivity, so the status is left alone in that direction.
    if (!active) patch.connection_status = 'DISCONNECTED';

    const saved = await db
      .updateTable('marketplace_accounts')
      .set(patch)
      .where('id', '=', id)
      .returningAll()
      .executeTakeFirst();

    if (!saved) throw new ResourceNotFoundError('MarketplaceAccount', id);

    res.json(toMarketplaceAccountDto(saved, await loadProfile(saved.pricing_profile_id)));
  }),
);

// ── PATCH /:id/pricing-profile ───────────────────────────────────────────────

const assignProfileSchema = z.object({ pricingProfileId: uuidSchema.nullable() });

marketplaceAccountsRouter.patch(
  '/:id/pricing-profile',
  asyncHandler(async (req, res) => {
    const id = uuidSchema.parse(req.params.id);
    const { pricingProfileId } = assignProfileSchema.parse(req.body);

    // Validate the target profile exists before assigning, so a bad id gives a
    // 404 rather than an opaque FK violation.
    const profile = await loadProfile(pricingProfileId);
    if (pricingProfileId && !profile) {
      throw new ResourceNotFoundError('PricingProfile', pricingProfileId);
    }

    const saved = await db
      .updateTable('marketplace_accounts')
      .set({ pricing_profile_id: pricingProfileId, updated_at: new Date() })
      .where('id', '=', id)
      .returningAll()
      .executeTakeFirst();

    if (!saved) throw new ResourceNotFoundError('MarketplaceAccount', id);

    res.json(toMarketplaceAccountDto(saved, profile));
  }),
);

// ── PATCH /:id/settings ──────────────────────────────────────────────────────

const settingsSchema = z.object({
  excludedTags: z.array(z.string()).nullish(),
  /**
   * Shopify tags that make a product "special order" (stock 0 but still
   * orderable; see services/special-order.ts). Sent whole. Unlike excludedTags,
   * an empty list is a real value, not a removal: it switches special order off.
   */
  specialOrderTags: z.array(z.string()).nullish(),
  descriptionSuffix: z.string().nullish(),
  ebayMerchantLocationKey: z.string().nullish(),
  ebayFulfillmentPolicyId: z.string().nullish(),
  ebayReturnPolicyId: z.string().nullish(),
  ebayPaymentPolicyId: z.string().nullish(),
  /**
   * Shopify product type -> Reverb category name or UUID. Sent whole rather
   * than per key: the settings screen edits the entire map at once, and a
   * per-key merge would leave no way to delete a row.
   */
  reverbCategoryMap: z.record(z.string(), z.string()).nullish(),
  reverbDefaultCategory: z.string().nullish(),
  /** "true"/"false" sends offers_enabled on every Reverb listing; blank leaves it to Reverb. */
  reverbOffersEnabled: z.string().nullish(),
  /**
   * Shopify product type -> listing title template, with {product} and
   * {variant} placeholders. Sent whole, like the Reverb category map.
   */
  variantTitleTemplates: z.record(z.string(), z.string()).nullish(),
  variantTitleTemplate: z.string().nullish(),
  /**
   * Shopify product types this ACCOUNT never lists (e.g. "T-Shirt" on Gear
   * Exchange, which bans clothing). Sent whole; empty removes the setting.
   */
  excludedProductTypes: z.array(z.string()).nullish(),
  // ── Gear Exchange ──
  /** Shopify product type -> GX category id. Sent whole, like the Reverb map. */
  gxCategoryMap: z.record(z.string(), z.string()).nullish(),
  /** Internal condition (MINT, OPEN_BOX, ...) -> GX condition id. Sent whole. */
  gxConditionMap: z.record(z.string(), z.string()).nullish(),
  gxDefaultCategory: z.string().nullish(),
  gxShippingCost: z.string().nullish(),
  gxReturnPolicyDays: z.string().nullish(),
  gxPayoutMethod: z.string().nullish(),
  gxAcceptsOffers: z.string().nullish(),
  gxOptedInToSales: z.string().nullish(),
  gxLocalPickup: z.string().nullish(),
  gxPublishImmediately: z.string().nullish(),
});

/**
 * Updates sync_settings with three distinct null/blank behaviours, all carried
 * over from the Java version:
 *
 *   field absent / null  → leave the existing setting untouched
 *   field present, blank → REMOVE the setting
 *   field present, value → store it
 *
 * Excluded tags are normalised (trimmed, lowercased, deduplicated) so tag
 * matching downstream is a plain string comparison.
 */
marketplaceAccountsRouter.patch(
  '/:id/settings',
  asyncHandler(async (req, res) => {
    const id = uuidSchema.parse(req.params.id);
    const body = settingsSchema.parse(req.body);

    const account = await db
      .selectFrom('marketplace_accounts')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst();

    if (!account) throw new ResourceNotFoundError('MarketplaceAccount', id);

    const merge: Record<string, unknown> = {};
    const removeKeys: string[] = [];

    if (body.excludedTags != null) {
      const normalised = [
        ...new Set(
          body.excludedTags
            .map((t) => t.trim().toLowerCase())
            .filter((t) => t !== ''),
        ),
      ];
      merge['excluded_tags'] = normalised;
    }

    if (body.specialOrderTags != null) {
      merge['special_order_tags'] = [
        ...new Set(
          body.specialOrderTags
            .map((t) => t.trim().toLowerCase())
            .filter((t) => t !== ''),
        ),
      ];
    }

    /**
     * The category map replaces wholesale. An empty object means "no mappings",
     * which is a removal — merging would strand rows the operator deleted.
     */
    if (body.variantTitleTemplates != null) {
      const cleaned: Record<string, string> = {};

      for (const [type, template] of Object.entries(body.variantTitleTemplates)) {
        const key = type.trim();
        const value = template.trim();
        if (key !== '' && value !== '') cleaned[key] = value;
      }

      if (Object.keys(cleaned).length === 0) removeKeys.push('variant_title_templates');
      else merge['variant_title_templates'] = cleaned;
    }

    if (body.excludedProductTypes != null) {
      // Matching is case-insensitive downstream (marketplace-eligibility.ts);
      // the operator's spelling is kept for display.
      const cleaned = [...new Set(body.excludedProductTypes.map((t) => t.trim()).filter((t) => t !== ''))];
      if (cleaned.length === 0) removeKeys.push('excluded_product_types');
      else merge['excluded_product_types'] = cleaned;
    }

    if (body.gxConditionMap != null) {
      const cleaned: Record<string, string> = {};

      for (const [condition, gx] of Object.entries(body.gxConditionMap)) {
        const key = condition.trim().toUpperCase();
        const value = gx.trim();
        if (key !== '' && value !== '') cleaned[key] = value;
      }

      if (Object.keys(cleaned).length === 0) removeKeys.push('gx_condition_map');
      else merge['gx_condition_map'] = cleaned;
    }

    if (body.gxCategoryMap != null) {
      const cleaned: Record<string, string> = {};

      for (const [type, category] of Object.entries(body.gxCategoryMap)) {
        const key = type.trim();
        const value = category.trim();
        if (key !== '' && value !== '') cleaned[key] = value;
      }

      if (Object.keys(cleaned).length === 0) removeKeys.push('gx_category_map');
      else merge['gx_category_map'] = cleaned;
    }

    if (body.reverbCategoryMap != null) {
      const cleaned: Record<string, string> = {};

      for (const [type, category] of Object.entries(body.reverbCategoryMap)) {
        const key = type.trim();
        const value = category.trim();
        if (key !== '' && value !== '') cleaned[key] = value;
      }

      if (Object.keys(cleaned).length === 0) removeKeys.push('reverb_category_map');
      else merge['reverb_category_map'] = cleaned;
    }

    const stringSettings: Array<[string | null | undefined, string]> = [
      [body.descriptionSuffix, 'description_suffix'],
      [body.ebayMerchantLocationKey, 'ebay_merchant_location_key'],
      [body.ebayFulfillmentPolicyId, 'ebay_fulfillment_policy_id'],
      [body.ebayReturnPolicyId, 'ebay_return_policy_id'],
      [body.ebayPaymentPolicyId, 'ebay_payment_policy_id'],
      [body.reverbDefaultCategory, 'reverb_default_category'],
      [body.reverbOffersEnabled, 'reverb_offers_enabled'],
      [body.variantTitleTemplate, 'variant_title_template'],
      [body.gxDefaultCategory, 'gx_default_category'],
      [body.gxShippingCost, 'gx_shipping_cost'],
      [body.gxReturnPolicyDays, 'gx_return_policy_days'],
      [body.gxPayoutMethod, 'gx_payout_method'],
      [body.gxAcceptsOffers, 'gx_accepts_offers'],
      [body.gxOptedInToSales, 'gx_opted_in_to_sales'],
      [body.gxLocalPickup, 'gx_local_pickup'],
      [body.gxPublishImmediately, 'gx_publish_immediately'],
    ];

    for (const [value, key] of stringSettings) {
      if (value == null) continue; // absent — no-op
      const trimmed = value.trim();
      if (trimmed === '') removeKeys.push(key);
      else merge[key] = trimmed;
    }

    let saved;

    if (removeKeys.length === 0) {
      // Pure additions — merge server-side with `||` so two concurrent PATCHes
      // touching different keys cannot clobber one another.
      saved = await db
        .updateTable('marketplace_accounts')
        .set({ sync_settings: jsonMerge('sync_settings', merge), updated_at: new Date() })
        .where('id', '=', id)
        .returningAll()
        .executeTakeFirst();
    } else {
      /**
       * A removal cannot be expressed with `||`, so the document is rewritten
       * from the copy we read above. That makes this branch read-modify-write,
       * with the usual lost-update window if two settings PATCHes for the SAME
       * account overlap within a few milliseconds.
       *
       * Guarded with an optimistic-lock predicate on `version`: if another
       * writer moved the row first, the UPDATE matches nothing and we surface a
       * 409 telling the client to retry, rather than silently discarding their
       * change. This is a settings screen driven by one operator at a time, so
       * a conflict here is rare and retrying is cheap.
       */
      const next = { ...(account.sync_settings ?? {}) };
      for (const key of removeKeys) delete next[key];
      Object.assign(next, merge);

      saved = await db
        .updateTable('marketplace_accounts')
        .set({
          sync_settings: toJson(next),
          version: sql<string>`version + 1`,
          updated_at: new Date(),
        })
        .where('id', '=', id)
        .where('version', '=', account.version)
        .returningAll()
        .executeTakeFirst();

      if (!saved) throw new OptimisticLockError();
    }

    if (!saved) throw new ResourceNotFoundError('MarketplaceAccount', id);

    res.json(toMarketplaceAccountDto(saved, await loadProfile(saved.pricing_profile_id)));
  }),
);

// ── POST /:id/health-check ───────────────────────────────────────────────────

/**
 * Tests live connectivity and records the outcome on the account, so the
 * Marketplaces page reflects reality rather than the last known state.
 */
marketplaceAccountsRouter.post(
  '/:id/health-check',
  asyncHandler(async (req, res) => {
    const id = uuidSchema.parse(req.params.id);

    const account = await db
      .selectFrom('marketplace_accounts')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst();

    if (!account) throw new ResourceNotFoundError('MarketplaceAccount', id);

    if (!hasConnector(account.marketplace_type)) {
      // Not an error — that marketplace is simply still served by Java.
      res.json({
        healthy: false,
        message: 'No connector registered',
        marketplaceType: account.marketplace_type,
      });
      return;
    }

    const result = await getConnector(account.marketplace_type).checkHealth(account);

    await db
      .updateTable('marketplace_accounts')
      .set({
        connection_status: result.healthy ? 'CONNECTED' : 'ERROR',
        last_error: result.healthy ? null : result.message,
        updated_at: new Date(),
      })
      .where('id', '=', id)
      .execute();

    res.json(result);
  }),
);

// ── POST /:id/sync-products ──────────────────────────────────────────────────

/**
 * Triggers the one-off bulk catalogue import. Shopify only — it is the sole
 * product source.
 *
 * Returns 202 immediately and runs detached: a large catalogue takes minutes,
 * and the import is idempotent so it can simply be re-run.
 */
marketplaceAccountsRouter.post(
  '/:id/sync-products',
  asyncHandler(async (req, res) => {
    const id = uuidSchema.parse(req.params.id);

    const account = await db
      .selectFrom('marketplace_accounts')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst();

    if (!account) throw new ResourceNotFoundError('MarketplaceAccount', id);

    if (account.marketplace_type !== 'SHOPIFY') {
      res.status(400).json({ error: 'Product sync is only available for Shopify accounts' });
      return;
    }

    void syncAllProducts(account).catch((err: unknown) => {
      log.error({ err, accountId: id }, 'Initial product sync failed');
    });

    res.status(202).json({
      message: 'Product sync started. Products will appear in gearline as they are imported.',
    });
  }),
);

// ── GET /:id/reverb/shipping-profiles ────────────────────────────────────────

marketplaceAccountsRouter.get(
  '/:id/reverb/shipping-profiles',
  asyncHandler(async (req, res) => {
    const id = uuidSchema.parse(req.params.id);

    const account = await db
      .selectFrom('marketplace_accounts')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst();

    if (!account) throw new ResourceNotFoundError('MarketplaceAccount', id);

    if (account.marketplace_type !== 'REVERB') {
      res.status(400).end();
      return;
    }

    // Already slimmed to { id, name } by the client — the id is what gets sent
    // as shipping_profile_id when publishing.
    res.json(await getReverbShippingProfiles(account));
  }),
);

// ── GET /:id/reverb/config ───────────────────────────────────────────────────

/**
 * Everything the Reverb settings screen needs to build its category mapping:
 * Reverb's own category tree, plus the Shopify product types actually present
 * in this catalogue.
 *
 * Sending both together means the form can render one row per product type the
 * operator really has, instead of asking them to recall the exact spelling of a
 * string that lives in Shopify.
 */
marketplaceAccountsRouter.get(
  '/:id/reverb/config',
  asyncHandler(async (req, res) => {
    const id = uuidSchema.parse(req.params.id);

    const account = await db
      .selectFrom('marketplace_accounts')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirst();

    if (!account) throw new ResourceNotFoundError('MarketplaceAccount', id);

    if (account.marketplace_type !== 'REVERB') {
      res.status(400).end();
      return;
    }

    try {
      const [categories, productTypes] = await Promise.all([
        getReverbCategories(account),
        db
          .selectFrom('products')
          .select('category')
          .distinct()
          .where('category', 'is not', null)
          .orderBy('category')
          .execute(),
      ]);

      res.json({
        categories: categories
          .filter((c) => c.uuid)
          .map((c) => ({
            uuid: c.uuid as string,
            // full_name is the qualified path; fall back to the leaf so the
            // dropdown is never blank.
            name: c.full_name ?? c.name ?? (c.uuid as string),
          })),
        productTypes: productTypes
          .map((row) => row.category)
          .filter((c): c is string => typeof c === 'string' && c.trim() !== ''),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log.warn({ err, accountId: id }, 'Reverb config fetch failed');
      res.status(502).json({ error: message });
    }
  }),
);

// ── eBay account configuration ───────────────────────────────────────────────

/** Loads an eBay account or sends the appropriate error. Returns null if handled. */
/**
 * Loads an eBay account with a token that is actually usable.
 *
 * ── Why the refresh is here ──────────────────────────────────────────────────
 *
 * eBay access tokens last about two hours. The connector refreshes before every
 * call it makes, but these settings-screen endpoints did not — they read the row
 * and used whatever token was stored. So the eBay dropdowns and the category
 * search worked right after connecting and then broke a couple of hours later,
 * staying broken until some background job happened to refresh the token as a
 * side effect. From the browser that looked like an intermittent 502 with no
 * explanation.
 *
 * Same logic as the connector's ensureValidToken: refresh only when the stored
 * credentials are past their skew window, then re-read, because
 * refreshAccessToken writes to the database and the caller's copy is stale
 * immediately afterwards.
 */
async function requireEbayAccount(id: string) {
  const account = await db
    .selectFrom('marketplace_accounts')
    .selectAll()
    .where('id', '=', id)
    .executeTakeFirst();

  if (!account) throw new ResourceNotFoundError('MarketplaceAccount', id);
  if (account.marketplace_type !== 'EBAY') return account;

  if (await ebayAuthProvider.areCredentialsValid(account)) return account;

  log.info({ accountId: id }, 'eBay token expired or near-expiry — refreshing');
  await ebayAuthProvider.refreshAccessToken(account);

  const refreshed = await db
    .selectFrom('marketplace_accounts')
    .selectAll()
    .where('id', '=', id)
    .executeTakeFirst();

  return refreshed ?? account;
}

/**
 * Locations, fulfilment policies and return policies in one call — these
 * populate three dropdowns on the Marketplaces settings screen.
 *
 * Fetched in parallel. A failure in any one returns 502 with the message, since
 * a half-populated settings form is worse than a clear error.
 */
marketplaceAccountsRouter.get(
  '/:id/ebay/config',
  asyncHandler(async (req, res) => {
    const id = uuidSchema.parse(req.params.id);
    const account = await requireEbayAccount(id);

    if (account.marketplace_type !== 'EBAY') {
      res.status(400).end();
      return;
    }

    try {
      const [locations, fulfillmentPolicies, returnPolicies, paymentPolicies] = await Promise.all([
        ebayClient.getMerchantLocations(account),
        ebayClient.getFulfillmentPolicies(account),
        ebayClient.getReturnPolicies(account),
        ebayClient.getPaymentPolicies(account),
      ]);

      res.json({
        locations: locations.map((l) => ({
          key: l['merchantLocationKey'] ?? '',
          // eBay omits `name` on locations created without one; fall back to
          // the key so the dropdown is never blank.
          name: l['name'] ?? l['merchantLocationKey'] ?? '',
          status: l['merchantLocationStatus'] ?? '',
        })),
        fulfillmentPolicies: fulfillmentPolicies.map((p) => ({
          id: p['fulfillmentPolicyId'] ?? '',
          name: p['name'] ?? '',
        })),
        returnPolicies: returnPolicies.map((p) => ({
          id: p['returnPolicyId'] ?? '',
          name: p['name'] ?? '',
        })),
        paymentPolicies: paymentPolicies.map((p) => ({
          id: p['paymentPolicyId'] ?? '',
          name: p['name'] ?? '',
        })),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log.warn({ err, accountId: id }, 'eBay config fetch failed');
      res.status(502).json({ error: message });
    }
  }),
);

/**
 * Item specifics eBay requires for a category.
 *
 * The listing editor renders one field per required aspect, so the operator
 * fills them in before publishing instead of discovering them one publish at a
 * time — eBay reports only a single missing aspect per attempt.
 */
marketplaceAccountsRouter.get(
  '/:id/ebay/category-aspects',
  asyncHandler(async (req, res) => {
    const id = uuidSchema.parse(req.params.id);
    const categoryId = typeof req.query.categoryId === 'string' ? req.query.categoryId : '';

    const account = await requireEbayAccount(id);

    if (account.marketplace_type !== 'EBAY') {
      res.status(400).end();
      return;
    }

    if (categoryId.trim() === '') {
      res.json([]);
      return;
    }

    try {
      res.json(await ebayClient.getItemAspectsForCategory(account, categoryId));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log.warn({ err, accountId: id, categoryId }, 'eBay aspect lookup failed');
      res.status(502).json({ error: message });
    }
  }),
);

marketplaceAccountsRouter.get(
  '/:id/ebay/category-suggestions',
  asyncHandler(async (req, res) => {
    const id = uuidSchema.parse(req.params.id);
    const q = typeof req.query.q === 'string' ? req.query.q : '';

    const account = await requireEbayAccount(id);

    if (account.marketplace_type !== 'EBAY') {
      res.status(400).end();
      return;
    }

    // eBay rejects an empty `q` (error 62007); answer directly rather than
    // spending a round trip to be told so.
    if (q.trim() === '') {
      res.json([]);
      return;
    }

    try {
      const suggestions = await ebayClient.getCategorySuggestions(account, q);

      res.json(
        suggestions.map((s) => {
          const category = s['category'];
          const cat =
            typeof category === 'object' && category !== null
              ? (category as Record<string, unknown>)
              : {};

          return {
            categoryId: cat['categoryId'] ?? '',
            categoryName: cat['categoryName'] ?? '',
            level: s['categoryTreeNodeLevel'] ?? 0,
          };
        }),
      );
    } catch (err) {
      /**
       * The previous version answered 502 with an empty array, on the reasoning
       * that the UI would render it as "no matches". It cannot: a 502 makes the
       * browser's HTTP client reject, so the array was never read and the
       * operator saw a bare AxiosError with the reason left in the server log.
       *
       * Same shape as /ebay/config: the message travels, and the UI shows it.
       */
      const message = err instanceof Error ? err.message : String(err);
      log.warn({ err, accountId: id, q }, 'eBay category search failed');
      res.status(502).json({ error: message });
    }
  }),
);

const createLocationSchema = z.object({
  key: z.string().min(1, 'Location key is required').max(36),
  name: z.string().min(1, 'Location name is required'),
  addressLine1: z.string().nullish(),
  city: z.string().nullish(),
  state: z.string().nullish(),
  postalCode: z.string().nullish(),
});

marketplaceAccountsRouter.post(
  '/:id/ebay/location',
  asyncHandler(async (req, res) => {
    const id = uuidSchema.parse(req.params.id);
    const account = await requireEbayAccount(id);

    if (account.marketplace_type !== 'EBAY') {
      res.status(400).end();
      return;
    }

    const parsed = createLocationSchema.safeParse(req.body);

    if (!parsed.success) {
      // Matches the Java shape: a plain { error } rather than a ProblemDetail.
      const first = parsed.error.errors[0];
      res.status(400).json({ error: first?.message ?? 'Invalid request' });
      return;
    }

    const body = parsed.data;

    try {
      await ebayClient.createMerchantLocation(
        account,
        body.key,
        body.name,
        body.addressLine1 ?? null,
        body.city ?? null,
        body.state ?? null,
        body.postalCode ?? null,
      );

      res.json({ key: body.key.trim(), name: body.name.trim(), status: 'ENABLED' });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log.warn({ err, accountId: id }, 'eBay create location failed');
      res.status(502).json({ error: message });
    }
  }),
);

// ── Gear Exchange configuration ──────────────────────────────────────────────

async function requireGxAccount(id: string) {
  const account = await db
    .selectFrom('marketplace_accounts')
    .selectAll()
    .where('id', '=', id)
    .executeTakeFirst();

  if (!account) throw new ResourceNotFoundError('MarketplaceAccount', id);
  if (account.marketplace_type !== 'GEAR_EXCHANGE') {
    throw new ApiError(400, 'Wrong marketplace', 'This endpoint is for Gear Exchange accounts only');
  }
  return account;
}

/**
 * Everything the Gear Exchange settings screen needs in one call: GX's own
 * option lists plus the Shopify product types in this catalogue, so the
 * category map renders one row per type the operator actually has.
 */
marketplaceAccountsRouter.get(
  '/:id/gear-exchange/config',
  asyncHandler(async (req, res) => {
    const account = await requireGxAccount(uuidSchema.parse(req.params.id));

    try {
      const [categories, conditions, returnPolicies, payoutOptions, productTypes] = await Promise.all([
        gxClient.getCategories(account),
        gxClient.getConditions(account),
        gxClient.getReturnPolicies(account),
        gxClient.getPayoutOptions(account),
        db
          .selectFrom('products')
          .select('category')
          .distinct()
          .where('category', 'is not', null)
          .orderBy('category')
          .execute(),
      ]);

      res.json({
        categories,
        conditions,
        returnPolicies,
        payoutOptions,
        productTypes: productTypes
          .map((row) => row.category)
          .filter((c): c is string => typeof c === 'string' && c.trim() !== ''),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log.warn({ err, accountId: account.id }, 'Gear Exchange config fetch failed');
      res.status(502).json({ error: message });
    }
  }),
);

function gxWebhookUrl(): string {
  return `${config.app.baseUrl.replace(/\/+$/, '')}/webhooks/gear-exchange`;
}

/**
 * The URL and bearer token to enter in Gear Exchange's "Set up webhooks" form.
 *
 * Returning the token to an authenticated operator is deliberate: GX has no
 * other way to learn it, and it only authorises GX to TELL Gearline something
 * changed — every webhook is re-verified against the API before anything is
 * imported.
 */
marketplaceAccountsRouter.get(
  '/:id/gear-exchange/webhook',
  asyncHandler(async (req, res) => {
    const account = await requireGxAccount(uuidSchema.parse(req.params.id));
    const token = readCredentials(account.encrypted_credentials)['webhook_token'] ?? null;
    res.json({ url: gxWebhookUrl(), token });
  }),
);

/**
 * Registers the webhook with GX through the API (needs the write_user scope).
 * On a 403 the UI falls back to showing the URL and token for manual entry.
 */
marketplaceAccountsRouter.post(
  '/:id/gear-exchange/webhook/register',
  asyncHandler(async (req, res) => {
    const account = await requireGxAccount(uuidSchema.parse(req.params.id));
    const token = readCredentials(account.encrypted_credentials)['webhook_token'];

    if (!token) {
      res.status(409).json({
        error: 'This account has no webhook token. Reconnect it to generate one.',
      });
      return;
    }

    try {
      await gxClient.setWebhookConfig(account, gxWebhookUrl(), token);
      res.json({ registered: true, url: gxWebhookUrl() });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log.warn({ err, accountId: account.id }, 'Gear Exchange webhook registration failed');
      res.status(502).json({ error: message });
    }
  }),
);

// ── DELETE /:id — remove an account ──────────────────────────────────────────

/**
 * Removes a marketplace account and its not-yet-live listing rows (the FK on
 * marketplace_listings cascades). Admin-only via requireAdminForDelete.
 *
 * Refused while anything would be orphaned:
 *   - a live or in-flight listing — still for sale on the marketplace, and
 *     Gearline would lose the only record that it exists. Delist first.
 *   - any imported order — orders reference the account without a cascade,
 *     and sales history should not disappear. Disable the account instead.
 *
 * Added for the case of a mis-connected account (wrong token, duplicate
 * connect), which previously needed hand-written SQL to undo.
 */
marketplaceAccountsRouter.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = uuidSchema.parse(req.params.id);

    const account = await db
      .selectFrom('marketplace_accounts')
      .select(['id', 'marketplace_type', 'display_name'])
      .where('id', '=', id)
      .executeTakeFirst();

    if (!account) throw new ResourceNotFoundError('MarketplaceAccount', id);

    const [live, orders] = await Promise.all([
      db
        .selectFrom('marketplace_listings')
        .select((eb) => eb.fn.countAll<string>().as('count'))
        .where('marketplace_account_id', '=', id)
        .where('listing_status', 'in', ['ACTIVE', 'PENDING', 'PUBLISHING'])
        .executeTakeFirst(),
      db
        .selectFrom('orders')
        .select((eb) => eb.fn.countAll<string>().as('count'))
        .where('marketplace_account_id', '=', id)
        .executeTakeFirst(),
    ]);

    const liveCount = Number(live?.count ?? 0);
    const orderCount = Number(orders?.count ?? 0);

    if (liveCount > 0) {
      throw new ApiError(
        409,
        'Account has live listings',
        `${liveCount} listing(s) on this account are live or publishing. Delist them first, ` +
          'or they would stay for sale with nothing in gearline tracking them.',
      );
    }

    if (orderCount > 0) {
      throw new ApiError(
        409,
        'Account has order history',
        `${orderCount} order(s) were imported from this account. Disable it instead of removing it, ` +
          'so that sales history is kept.',
      );
    }

    await db.deleteFrom('marketplace_accounts').where('id', '=', id).execute();

    log.info(
      { accountId: id, marketplace: account.marketplace_type, displayName: account.display_name },
      'Marketplace account removed',
    );

    res.status(204).end();
  }),
);

// ── POST / — manual account creation ─────────────────────────────────────────

const createAccountSchema = z.object({
  marketplaceType: z.enum(['SHOPIFY', 'EBAY', 'REVERB', 'GEAR_EXCHANGE']),
  displayName: z.string().min(1, 'must not be blank'),
  credentials: z.record(z.string()).nullish(),
});

/**
 * Creates an account directly, for PAT-based connectors such as Reverb where
 * there is no OAuth handshake to go through.
 *
 * Credentials are encrypted on the way in — the plaintext never reaches the
 * database, and the DTO never returns them.
 */
marketplaceAccountsRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const body = createAccountSchema.parse(req.body);

    const credentials: Record<string, string> = { ...(body.credentials ?? {}) };

    /**
     * Gear Exchange webhooks authenticate with a bearer token WE choose and GX
     * echoes back (see services/gear-exchange-webhooks.ts). Generated here so
     * every GX account has one from the start; the Marketplaces page shows it.
     */
    if (body.marketplaceType === 'GEAR_EXCHANGE' && !credentials['webhook_token']) {
      credentials['webhook_token'] = randomBytes(32).toString('base64url');
    }

    const account = await db
      .insertInto('marketplace_accounts')
      .values({
        marketplace_type: body.marketplaceType,
        display_name: body.displayName,
        encrypted_credentials: encrypt(credentials),
        connection_status: 'CONNECTED',
        active: true,
        sync_settings: toJson({}),
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    /**
     * Backfill NEEDS_REVIEW stubs for the existing catalogue.
     *
     * Shopify is skipped: it is the product SOURCE, not a listing destination,
     * so creating listing stubs against it would be meaningless rows the
     * dispatcher then has to keep skipping.
     *
     * Detached — a large catalogue takes a while and the UI should not block.
     * It is idempotent (ON CONFLICT DO NOTHING), so a partial run is safe to
     * repeat.
     */
    if (account.marketplace_type !== 'SHOPIFY') {
      void backfillListingsForNewAccount(account).catch((err: unknown) => {
        log.error({ err, accountId: account.id }, 'Listing backfill failed');
      });
    }

    res
      .status(201)
      .location(`/api/v1/marketplace/accounts/${account.id}`)
      .json(toMarketplaceAccountDto(account, null));
  }),
);

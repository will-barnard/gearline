<template>
  <div class="flex flex-col h-full overflow-auto">
    <header class="flex h-16 flex-shrink-0 items-center gap-4 border-b border-gray-800 px-6">
      <router-link to="/products" class="text-gray-500 hover:text-gray-300 transition-colors">← Products</router-link>
      <h1 class="text-lg font-semibold text-white truncate">
        <span v-if="product?.parentTitle" class="font-normal text-gray-400">{{ product.parentTitle }} · </span>{{ product?.title || 'Loading…' }}
      </h1>
    </header>

    <div v-if="loading" class="flex items-center justify-center py-16">
      <div class="h-8 w-8 animate-spin rounded-full border-2 border-brand-500 border-t-transparent"></div>
    </div>

    <div v-else-if="product" class="flex-1 overflow-auto p-6">

      <!-- Archived banner -->
      <div v-if="product.status === 'ARCHIVED'"
           class="mb-5 flex items-start gap-3 rounded-lg border border-gray-700 bg-gray-900 px-4 py-3">
        <div class="flex-1 min-w-0">
          <p class="text-sm font-semibold text-gray-200">This product is archived</p>
          <p class="mt-0.5 text-xs text-gray-400">
            It can't be listed on marketplaces while archived. Un-archiving puts its listings back in the review queue — you still publish them yourself.
          </p>
          <p v-for="w in unarchiveWarnings" :key="w" class="mt-1 text-xs text-amber-400">{{ w }}</p>
        </div>
        <button
          @click="unarchive"
          :disabled="unarchiving"
          class="shrink-0 btn-secondary px-3 py-1.5 text-xs text-green-400 border-green-700/50 hover:border-green-500"
        >{{ unarchiving ? 'Restoring…' : '↩ Un-archive' }}</button>
      </div>

      <!-- Marketplace exclusion banner -->
      <div v-if="product.marketplaceExcluded"
           class="mb-5 flex items-start gap-3 rounded-lg border border-orange-700/60 bg-orange-950/40 px-4 py-3">
        <span class="text-orange-400 text-lg leading-none mt-0.5">⊘</span>
        <div class="flex-1 min-w-0">
          <p class="text-sm font-semibold text-orange-200">Excluded from all marketplaces</p>
          <p class="mt-0.5 text-xs text-orange-400">
            This product will not appear in any marketplace review queue and no listings will be created for it,
            even if its status changes in Shopify. The Shopify listing is unaffected.
          </p>
        </div>
        <button
          @click="setExcluded(false)"
          :disabled="togglingExclusion"
          class="shrink-0 btn-secondary px-3 py-1.5 text-xs text-green-400 border-green-700/50 hover:border-green-500"
        >
          {{ togglingExclusion ? 'Updating…' : '↩ Re-include on marketplaces' }}
        </button>
      </div>

      <div class="grid grid-cols-1 gap-6 lg:grid-cols-3">

        <!-- Marketplace listings -->
        <div class="lg:col-span-2 space-y-4">

          <!-- Exclude from marketplaces card -->
          <div class="card" v-if="!product.marketplaceExcluded">
            <h2 class="mb-2 text-sm font-semibold uppercase tracking-wider text-gray-500">Shopify-only product?</h2>
            <p class="text-xs text-gray-500 mb-3">
              Deposit listings, restoration placeholders, and in-store inventory should never appear
              in the eBay or Reverb review queue. Excluding keeps Shopify untouched.
            </p>
            <button
              @click="setExcluded(true)"
              :disabled="togglingExclusion"
              class="btn-secondary w-full py-2 text-xs text-orange-400 border-orange-700/50 hover:border-orange-500"
            >
              {{ togglingExclusion ? 'Updating…' : '✕ Exclude from all marketplaces' }}
            </button>
          </div>

          <!-- Per-marketplace exclusion -->
          <div class="card" v-if="!product.marketplaceExcluded">
            <h2 class="mb-2 text-sm font-semibold uppercase tracking-wider text-gray-500">Keep off specific marketplaces</h2>
            <p class="text-xs text-gray-500 mb-3">
              For items one marketplace doesn't allow — Gear Exchange bans clothing, for example.
              Ticking one takes down any live listing there and stops new ones being created.
            </p>
            <div class="flex flex-wrap gap-4">
              <label
                v-for="type in EXCLUDABLE_MARKETPLACES"
                :key="type"
                class="flex items-center gap-2 text-xs text-gray-300 cursor-pointer"
              >
                <input
                  type="checkbox"
                  :checked="isExcludedFrom(type)"
                  :disabled="savingMarketplaceExclusions"
                  @change="toggleMarketplaceExclusion(type)"
                  class="rounded border-gray-600 bg-gray-800"
                />
                Keep off {{ marketplaceName(type) }}
              </label>
            </div>
          </div>

          <!-- Variant grouping: one listing per size × cut, colour chosen after the sale -->
          <VariantGroupingCard v-if="!product.marketplaceExcluded" :product="product" @changed="load" />

          <ListingPhotosCard v-if="!product.marketplaceExcluded" :product="product" />

          <div id="listings" class="card scroll-mt-6">
            <div class="flex items-center justify-between mb-4">
              <h2 class="text-sm font-semibold uppercase tracking-wider text-gray-500">Marketplace Listings</h2>
              <button
                @click="openPublishModal"
                class="btn-primary px-3 py-1.5 text-xs"
                :disabled="availableAccounts.length === 0 || product.marketplaceExcluded"
                :title="product.marketplaceExcluded ? 'Product is excluded from marketplaces' : availableAccounts.length === 0 ? 'No marketplace accounts connected' : 'Publish to a marketplace'"
              >
                + New Listing
              </button>
            </div>

            <div v-if="listingsLoading" class="space-y-2">
              <div v-for="i in 2" :key="i" class="h-16 animate-pulse rounded-lg bg-gray-800"></div>
            </div>

            <div v-else-if="listings.length === 0" class="py-6 text-center text-sm text-gray-500">
              No listings yet
            </div>

            <div v-else class="space-y-2">
              <div v-for="l in listings" :key="l.id" :class="listingCardClass(l)" class="rounded-lg border p-3">

                <!-- Header: marketplace name + status pill -->
                <div class="flex items-center justify-between">
                  <div class="flex items-center gap-2">
                    <span :class="listingDot(l.listingStatus)"></span>
                    <span class="text-xs font-semibold text-gray-200">{{ marketplaceName(l.marketplaceType) }}</span>
                  </div>
                  <span :class="listingBadge(l.listingStatus)" class="text-xs">{{ listingStatusLabel(l.listingStatus) }}</span>
                </div>

                <!-- Live: show synced price + qty -->
                <div v-if="l.listingStatus === 'ACTIVE' && l.syncedPrice" class="mt-1.5 text-xs text-gray-400">
                  Listed at <span class="text-gray-200 font-medium">${{ l.syncedPrice }}</span> · qty {{ l.syncedQuantity }}
                  <a
                    v-if="listingUrl(l)"
                    :href="listingUrl(l)"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="ml-2 text-brand-400 hover:text-brand-300"
                  >View on {{ marketplaceName(l.marketplaceType) }} ↗</a>
                </div>

                <!-- In-flight -->
                <div v-else-if="l.listingStatus === 'PENDING' || l.listingStatus === 'PUBLISHING'" class="mt-1.5 text-xs text-gray-500">
                  Being published to {{ marketplaceName(l.marketplaceType) }}…
                </div>

                <!-- Not yet published -->
                <div v-else-if="l.listingStatus === 'NEEDS_REVIEW' && !l.lastError" class="mt-1.5 text-xs text-gray-500">
                  Not yet published. Review and click Publish when ready.
                </div>

                <!-- On hold: product is out of stock in Shopify -->
                <div v-else-if="l.listingStatus === 'ON_HOLD'" class="mt-1.5 text-xs text-gray-500">
                  On hold — product has 0 quantity in Shopify. Will become publishable automatically once stock is back.
                </div>

                <!-- Failed -->
                <div v-if="l.lastError && l.listingStatus !== 'ON_HOLD'" class="mt-1.5 text-xs text-red-400 break-words" :title="l.lastError">{{ l.lastError }}</div>

                <!-- Taken down -->
                <div v-if="l.listingStatus === 'DELISTED' || l.listingStatus === 'INACTIVE'" class="mt-1.5 text-xs text-gray-500">
                  Removed from {{ marketplaceName(l.marketplaceType) }}. Publish again to relist.
                </div>
                <div v-if="l.listingStatus === 'SOLD'" class="mt-1.5 text-xs text-gray-500">
                  Sold on {{ marketplaceName(l.marketplaceType) }}.
                </div>

                <!-- Actions -->
                <div class="mt-2.5 flex items-center gap-3">
                  <!-- Publish / Republish -->
                  <button
                    v-if="l.listingStatus !== 'ACTIVE' && l.listingStatus !== 'PENDING' && l.listingStatus !== 'PUBLISHING' && l.listingStatus !== 'SOLD' && l.listingStatus !== 'ON_HOLD' && !soldOut"
                    @click="publishListing(l)"
                    :disabled="publishingId === l.id || hasOverrideErrors(l)"
                    class="text-xs font-medium text-brand-400 hover:text-brand-300 disabled:opacity-40"
                    :title="hasOverrideErrors(l) ? 'Fix field limit violations before publishing' : ''"
                  >
                    {{ publishingId === l.id ? 'Publishing…' : (l.listingStatus === 'DELISTED' || l.listingStatus === 'INACTIVE' ? 'Relist' : 'Publish') }}
                  </button>

                  <!-- In-flight spinner -->
                  <span v-if="l.listingStatus === 'PENDING' || l.listingStatus === 'PUBLISHING'" class="text-xs text-gray-500">
                    Publishing…
                  </span>

                  <!-- Sold out: publishing would be refused, and is not what's wanted -->
                  <span
                    v-if="soldOut && ['FAILED', 'DELISTED', 'INACTIVE', 'NEEDS_REVIEW'].includes(l.listingStatus)"
                    class="text-xs text-gray-500"
                  >Sold out — nothing to publish</span>

                  <!--
                    Delist when live — or FAILED, which can still be for sale (a
                    failed update leaves the marketplace listing in place) or be
                    a stale error on a sold item. The takedown checks the
                    marketplace first, so delisting an already-ended listing just
                    tidies the record.
                  -->
                  <button
                    v-if="l.listingStatus === 'ACTIVE' || l.listingStatus === 'FAILED'"
                    @click="delistListing(l)"
                    :disabled="delistingId === l.id"
                    class="text-xs text-gray-500 hover:text-gray-300 disabled:opacity-40"
                  >
                    {{ delistingId === l.id ? 'Removing…' : 'Delist' }}
                  </button>

                  <button
                    @click="toggleOverridesEditor(l.id)"
                    class="text-xs text-gray-500 hover:text-gray-300 ml-auto"
                  >
                    {{ overridesOpen[l.id] ? 'Hide overrides ▲' : 'Edit overrides ▼' }}
                  </button>
                </div>

                <!-- Overrides editor (inline expand) -->
                <div v-if="overridesOpen[l.id]" class="mt-3 border-t border-gray-800 pt-3 space-y-3">
                  <div class="flex items-start justify-between gap-3">
                    <p class="text-xs text-gray-500">
                      Override specific fields for this channel. Leave blank to use product defaults.
                    </p>
                    <CopyOverridesPicker :listing-id="l.id" class="shrink-0" @apply="(sibling) => applySiblingOverrides(l, sibling)" />
                  </div>
                  <p v-if="overridesCopiedMessage[l.id]" class="text-xs text-green-400">{{ overridesCopiedMessage[l.id] }}</p>

                  <!-- Product title warning if it exceeds the marketplace limit -->
                  <div
                    v-if="productTitleWarning(l.marketplaceType) && !editOverrides[l.id]?.title"
                    class="rounded-lg bg-yellow-900/30 border border-yellow-700/50 px-3 py-2 text-xs text-yellow-300"
                  >
                    ⚠ Product title is <strong>{{ product.title.length }} chars</strong> —
                    over {{ l.marketplaceType }}'s {{ LIMITS[l.marketplaceType]?.title }}-character limit.
                    Enter a title override below.
                  </div>

                  <!-- Generic overrides -->
                  <div class="grid grid-cols-2 gap-2">
                    <div>
                      <label class="text-xs text-gray-500">Price override</label>
                      <input v-model="editOverrides[l.id].price" type="number" step="0.01" class="input w-full mt-1 py-1 text-xs" />
                    </div>
                    <div>
                      <FieldWithCounter
                        label="Title override"
                        v-model="editOverrides[l.id].title"
                        :placeholder="product.title"
                        :limit="LIMITS[l.marketplaceType]?.title"
                        :effective-value="editOverrides[l.id].title || product.title"
                      />
                    </div>
                  </div>

                  <!-- Description override (all marketplaces) — carries the "Remove links" action -->
                  <DescriptionOverrideField
                    v-model="editOverrides[l.id].description"
                    v-model:strip-links="editOverrides[l.id].strip_links"
                    :marketplace="marketplaceName(l.marketplaceType)"
                    :fallback="product.description || ''"
                    :limit="descriptionLimitFor(l.marketplaceType)"
                    :placeholder="`Override the description for ${marketplaceName(l.marketplaceType)}`"
                  />

                  <!-- Reverb-specific -->
                  <template v-if="l.marketplaceType === 'REVERB'">
                    <p class="text-xs font-medium text-gray-400">Reverb</p>
                    <div class="grid grid-cols-2 gap-2">
                      <FieldWithCounter
                        label="Model"
                        v-model="editOverrides[l.id].reverb_model"
                        :placeholder="product.category"
                        :limit="LIMITS.REVERB.model"
                      />
                      <div>
                        <label class="text-xs text-gray-500">Year</label>
                        <input v-model="editOverrides[l.id].reverb_year" placeholder="e.g. 1965"
                          class="input w-full mt-1 py-1 text-xs"
                          :class="yearError(editOverrides[l.id].reverb_year) ? 'border-red-500' : ''" />
                        <p v-if="yearError(editOverrides[l.id].reverb_year)" class="mt-1 text-xs text-red-400">{{ yearError(editOverrides[l.id].reverb_year) }}</p>
                      </div>
                      <FieldWithCounter
                        label="Finish"
                        v-model="editOverrides[l.id].reverb_finish"
                        placeholder="e.g. Sunburst"
                        :limit="LIMITS.REVERB.finish"
                      />
                      <div>
                        <label class="text-xs text-gray-500">Shipping profile</label>
                        <select
                          v-model="editOverrides[l.id].reverb_shipping_profile_name"
                          class="input w-full mt-1 py-1 text-xs"
                        >
                          <option value="">
                            {{ reverbProfilesLoading[l.marketplaceAccountId] ? 'Loading…' : '— Select profile —' }}
                          </option>
                          <option
                            v-for="p in reverbProfilesFor(l.marketplaceAccountId)"
                            :key="p.id"
                            :value="String(p.id)"
                          >{{ p.name }}</option>
                        </select>
                      </div>
                      <div>
                        <label class="text-xs text-gray-500">Accept offers</label>
                        <select v-model="editOverrides[l.id].reverb_offers_enabled" class="input w-full mt-1 py-1 text-xs">
                          <option value="">{{ reverbOffersDefaultLabel(l.marketplaceAccountId) }}</option>
                          <option value="true">Yes</option>
                          <option value="false">No</option>
                        </select>
                      </div>
                      <div>
                        <label class="text-xs text-gray-500">Product type</label>
                        <ReverbProductTypeSelect
                          v-model="editOverrides[l.id].category_id"
                          :account-id="l.marketplaceAccountId"
                          :categories="reverbCategoriesFor(l.marketplaceAccountId)"
                          :loading="!!reverbCategoriesLoading[l.marketplaceAccountId]"
                          :placeholder="reverbCategoryFallback(l.marketplaceAccountId) ? 'Use account mapping' : '— Select product type —'"
                        />
                        <p
                          v-if="!editOverrides[l.id].category_id"
                          class="mt-1 text-xs"
                          :class="reverbCategoryFallback(l.marketplaceAccountId) ? 'text-gray-600' : 'text-amber-500/90'"
                        >
                          <template v-if="reverbCategoryFallback(l.marketplaceAccountId)">
                            Using {{ reverbCategoryFallback(l.marketplaceAccountId).source }}:
                            {{ reverbCategoryFallback(l.marketplaceAccountId).value }}
                          </template>
                          <template v-else>
                            No account mapping for this product type — Reverb will reject the publish.
                          </template>
                        </p>
                      </div>
                    </div>
                  </template>

                  <!-- Gear Exchange-specific -->
                  <template v-if="l.marketplaceType === 'GEAR_EXCHANGE'">
                    <p
                      v-if="l.marketplaceMetadata?.images_processing"
                      class="text-xs text-gray-500"
                    >Gear Exchange is importing the photos — the listing goes live when that finishes.</p>
                    <p class="text-xs font-medium text-gray-400">Gear Exchange</p>
                    <div
                      v-if="gxPriceTooLow(editOverrides[l.id].price)"
                      class="rounded-lg bg-yellow-900/30 border border-yellow-700/50 px-3 py-2 text-xs text-yellow-300"
                    >
                      ⚠ Gear Exchange only accepts prices above $25. Set a higher price override, or keep this
                      product off Gear Exchange (see "Keep off specific marketplaces").
                    </div>
                    <div class="grid grid-cols-2 gap-2">
                      <div>
                        <label class="text-xs text-gray-500">Delivery</label>
                        <select v-model="editOverrides[l.id].gx_delivery" class="input w-full mt-1 py-1 text-xs">
                          <option value="">Account default (ships)</option>
                          <option value="ship">Ship only</option>
                          <option value="pickup">Local pickup only</option>
                          <option value="both">Ship or local pickup</option>
                        </select>
                      </div>
                      <div>
                        <label class="text-xs text-gray-500">Shipping cost</label>
                        <input v-model="editOverrides[l.id].gx_shipping_cost" :disabled="editOverrides[l.id].gx_delivery === 'pickup'" type="number" step="0.01" min="0"
                          :placeholder="gxAccountDefault(l.marketplaceAccountId, 'gxShippingCost', 'Account default')"
                          class="input w-full mt-1 py-1 text-xs" />
                      </div>
                      <div>
                        <label class="text-xs text-gray-500">Return window (days)</label>
                        <input v-model="editOverrides[l.id].gx_return_policy_days" type="number" step="1" min="0"
                          :placeholder="gxAccountDefault(l.marketplaceAccountId, 'gxReturnPolicyDays', 'Account default')"
                          class="input w-full mt-1 py-1 text-xs" />
                      </div>
                      <div>
                        <label class="text-xs text-gray-500">Accept offers</label>
                        <select v-model="editOverrides[l.id].gx_accepts_offers" class="input w-full mt-1 py-1 text-xs">
                          <option value="">Account default</option>
                          <option value="true">Yes</option>
                          <option value="false">No</option>
                        </select>
                      </div>
                      <div>
                        <label class="text-xs text-gray-500">Minimum offer</label>
                        <input v-model="editOverrides[l.id].gx_min_offer" type="number" step="0.01" min="0" placeholder="None"
                          class="input w-full mt-1 py-1 text-xs" />
                      </div>
                      <div>
                        <label class="text-xs text-gray-500">Condition</label>
                        <select v-model="editOverrides[l.id].condition_mapping" class="input w-full mt-1 py-1 text-xs">
                          <option value="">Automatic — {{ gxAutoConditionLabel(l.marketplaceAccountId) }}</option>
                          <option v-for="c in gxConditionsFor(l.marketplaceAccountId)" :key="c.id" :value="c.id">{{ c.name }}</option>
                        </select>
                      </div>
                      <div>
                        <label class="text-xs text-gray-500">Brand override</label>
                        <input v-model="editOverrides[l.id].gx_brand" :placeholder="product.brand || 'Required — product has no brand'"
                          class="input w-full mt-1 py-1 text-xs" />
                      </div>
                      <div>
                        <label class="text-xs text-gray-500">Category</label>
                        <ReverbProductTypeSelect
                          v-model="editOverrides[l.id].category_id"
                          :account-id="l.marketplaceAccountId"
                          :categories="gxCategoriesFor(l.marketplaceAccountId)"
                          :loading="!!gxCategoriesLoading[l.marketplaceAccountId]"
                          :placeholder="gxCategoryFallback(l.marketplaceAccountId) ? 'Use account mapping' : '— Select category —'"
                          size="xs"
                          noun="category"
                        />
                        <p
                          v-if="!editOverrides[l.id].category_id"
                          class="mt-1 text-xs"
                          :class="gxCategoryFallback(l.marketplaceAccountId) ? 'text-gray-600' : 'text-amber-500/90'"
                        >
                          <template v-if="gxCategoryFallback(l.marketplaceAccountId)">
                            Using {{ gxCategoryFallback(l.marketplaceAccountId).source }}:
                            {{ gxCategoryFallback(l.marketplaceAccountId).value }}
                          </template>
                          <template v-else>
                            No account mapping for this product type — pick a category, or Gear Exchange will reject the publish.
                          </template>
                        </p>
                      </div>
                    </div>
                    <p class="text-xs text-gray-600">
                      Gear Exchange sells one unit per listing. With more stock, gearline lists the next unit
                      automatically after each sale.
                    </p>
                  </template>

                  <!-- eBay-specific -->
                  <template v-if="l.marketplaceType === 'EBAY'">
                    <p class="text-xs font-medium text-gray-400">eBay</p>

                    <!-- Account-level defaults summary -->
                    <div class="rounded-lg bg-gray-800/60 border border-gray-700/50 px-3 py-2 text-xs text-gray-400 space-y-1">
                      <p class="font-medium text-gray-300">Account defaults (set on Marketplaces page)</p>
                      <div class="grid grid-cols-2 gap-2 mt-1">
                        <div>
                          <span class="text-gray-600">Location: </span>
                          <span>{{ ebayAccountDefault(l.marketplaceAccountId, 'location') }}</span>
                        </div>
                        <div>
                          <span class="text-gray-600">Shipping: </span>
                          <span>{{ ebayAccountDefault(l.marketplaceAccountId, 'fulfillment') }}</span>
                        </div>
                        <div>
                          <span class="text-gray-600">Returns: </span>
                          <span>{{ ebayAccountDefault(l.marketplaceAccountId, 'return') }}</span>
                        </div>
                        <div>
                          <span class="text-gray-600">Payment: </span>
                          <span>{{ ebayAccountDefault(l.marketplaceAccountId, 'payment') }}</span>
                        </div>
                      </div>
                      <p class="text-gray-600 mt-1">
                        Applied to every eBay listing unless overridden below.
                      </p>
                      <p v-if="!hasEbayDefaults(l.marketplaceAccountId)" class="text-yellow-400 mt-1">
                        ⚠ No account defaults set — go to Marketplaces → eBay → Edit to configure them.
      </p>
                    </div>

                    <!-- Category search -->
                    <div>
                      <label class="text-xs text-gray-500">Category</label>
                      <div class="flex gap-2 mt-1">
                        <input
                          v-model="ebayCategorySearch[l.id]"
                          placeholder="Search e.g. 'electric guitar'"
                          class="input flex-1 py-1 text-xs"
                          @keydown.enter.prevent="searchEbayCategories(l)"
                        />
                        <button
                          @click="searchEbayCategories(l)"
                          :disabled="ebayCategorySearching[l.id]"
                          class="btn-secondary px-3 py-1 text-xs shrink-0"
                        >{{ ebayCategorySearching[l.id] ? '…' : 'Search' }}</button>
                      </div>
                      <!-- Search results -->
                      <div v-if="ebayCategoryResults[l.id]?.length" class="mt-1 rounded-lg border border-gray-700 overflow-hidden">
                        <button
                          v-for="cat in ebayCategoryResults[l.id]"
                          :key="cat.categoryId"
                          class="block w-full text-left px-3 py-1.5 text-xs hover:bg-gray-800 border-b border-gray-800 last:border-0"
                          :class="editOverrides[l.id].ebay_category_id === cat.categoryId ? 'text-brand-400 bg-gray-800' : 'text-gray-300'"
                          @click="selectEbayCategory(l.id, cat)"
                        >
                          {{ cat.categoryName }}
                          <span class="text-gray-600 ml-1">#{{ cat.categoryId }}</span>
                        </button>
                      </div>
                      <div
                        v-else-if="ebayCategoryError[l.id]"
                        class="mt-1 rounded-lg border border-red-700/50 bg-red-900/25 px-2.5 py-2 text-xs text-red-300"
                      >
                        <p class="font-medium text-red-200">Could not search eBay categories</p>
                        <p class="break-all font-mono mt-0.5">{{ ebayCategoryError[l.id] }}</p>
                        <p class="mt-1">
                          If the token has expired beyond refresh, disconnect and reconnect the eBay
                          account on the Marketplaces page.
                        </p>
                      </div>
                      <div v-else-if="ebayCategoryResults[l.id]?.length === 0" class="mt-1 text-xs text-gray-600 px-1">No results.</div>
                      <!-- Selected value -->
                      <p v-if="editOverrides[l.id].ebay_category_id" class="mt-1 text-xs text-gray-500">
                        Selected: <span class="text-gray-300 font-mono">{{ editOverrides[l.id].ebay_category_id }}</span>
                        <button @click="editOverrides[l.id].ebay_category_id = ''; ebayCategoryResults[l.id] = null; ebayCategoryError[l.id] = null; ebayAspects[l.id] = null" class="ml-2 text-gray-600 hover:text-gray-400">✕</button>
                      </p>
                    </div>

                    <div>
                      <label class="text-xs text-gray-500">Condition override</label>
                      <select
                        v-model="editOverrides[l.id].condition_mapping"
                        class="input w-full mt-1 py-1 text-xs"
                      >
                        <option value="">From the product ({{ product?.condition || '—' }})</option>
                        <option v-for="c in EBAY_CONDITIONS" :key="c" :value="c">{{ c }}</option>
                      </select>
                      <p class="mt-1 text-xs text-gray-600">
                        eBay restricts which conditions each category accepts, so a valid value can
                        still be refused. Set one here if the product's mapped condition is rejected.
                      </p>
                    </div>

                    <div>
                      <label class="text-xs text-gray-500">Shipping policy override</label>
                      <select
                        v-model="editOverrides[l.id].ebay_fulfillment_policy_id"
                        class="input w-full mt-1 py-1 text-xs"
                      >
                        <option value="">
                          Account default ({{ ebayAccountDefault(l.marketplaceAccountId, 'fulfillment') }})
                        </option>
                        <option v-for="p in ebayConfigFor(l.marketplaceAccountId).fulfillmentPolicies || []" :key="p.id" :value="p.id">
                          {{ p.name }}
                        </option>
                      </select>
                      <p class="mt-1 text-xs text-gray-600">
                        Decides what eBay charges for shipping. A policy meant for large
                        instruments will quote freight rates on a small parcel.
                      </p>
                    </div>

                    <div>
                      <label class="text-xs text-gray-500">Return policy override</label>
                      <select
                        v-model="editOverrides[l.id].ebay_return_policy_id"
                        class="input w-full mt-1 py-1 text-xs"
                      >
                        <option value="">
                          Account default ({{ ebayAccountDefault(l.marketplaceAccountId, 'return') }})
                        </option>
                        <option v-for="p in ebayConfigFor(l.marketplaceAccountId).returnPolicies || []" :key="p.id" :value="p.id">
                          {{ p.name }}
                        </option>
                      </select>
                    </div>

                    <div>
                      <label class="text-xs text-gray-500">Payment policy override</label>
                      <select
                        v-model="editOverrides[l.id].ebay_payment_policy_id"
                        class="input w-full mt-1 py-1 text-xs"
                      >
                        <option value="">
                          Account default ({{ ebayAccountDefault(l.marketplaceAccountId, 'payment') }})
                        </option>
                        <option v-for="p in ebayConfigFor(l.marketplaceAccountId).paymentPolicies || []" :key="p.id" :value="p.id">
                          {{ p.name }}
                        </option>
                      </select>
                    </div>

                    <div>
                      <label class="text-xs text-gray-500">Package type</label>
                      <select
                        v-model="editOverrides[l.id].ebay_package_type"
                        class="input w-full mt-1 py-1 text-xs"
                      >
                        <option value="">Automatic (by weight)</option>
                        <option v-for="pt in EBAY_PACKAGE_TYPES" :key="pt" :value="pt">{{ pt }}</option>
                      </select>
                      <p class="mt-1 text-xs text-gray-600">
                        eBay decides which package types it allows from the category, site and
                        carrier — rules gearline can't see. Set one here if a publish comes back
                        with <span class="font-mono">Invalid &lt;ShippingPackage&gt;</span>.
                      </p>
                    </div>

                    <!-- ── Item specifics ──────────────────────────────────── -->
                    <div v-if="editOverrides[l.id].ebay_category_id">
                      <div class="flex items-center justify-between mb-1">
                        <label class="text-xs text-gray-500">Item specifics</label>
                        <button
                          @click="loadEbayAspects(l)"
                          :disabled="ebayAspectsLoading[l.id]"
                          class="text-xs text-brand-400 hover:text-brand-300 underline underline-offset-2 disabled:opacity-50"
                        >{{ ebayAspectsLoading[l.id] ? 'Loading…' : (ebayAspects[l.id] ? 'Reload' : 'Load required fields') }}</button>
                      </div>
                      <p class="text-xs text-gray-600 mb-1.5">
                        eBay refuses to publish without the required ones, and names only one per
                        attempt — so fill them in here first.
                      </p>

                      <div
                        v-if="ebayAspectsError[l.id]"
                        class="rounded-lg border border-red-700/50 bg-red-900/25 px-2.5 py-2 text-xs text-red-300"
                      >
                        <p class="font-medium text-red-200">Could not load eBay's required fields</p>
                        <p class="break-all font-mono mt-0.5">{{ ebayAspectsError[l.id] }}</p>
                        <p class="mt-1">You can still add specifics by hand below.</p>
                      </div>

                      <div v-if="ebayAspectRows(l).length" class="space-y-1.5">
                        <div v-for="(row, i) in ebayAspectRows(l)" :key="row.name + i" class="flex items-center gap-2">
                          <span
                            class="w-40 shrink-0 truncate text-xs"
                            :class="row.required ? 'text-gray-300' : 'text-gray-500'"
                            :title="row.name"
                          >
                            {{ row.name }}<span v-if="row.required" class="text-amber-400 ml-0.5">*</span>
                          </span>
                          <input
                            :value="specificValue(l.id, row.name)"
                            @input="setSpecific(l.id, row.name, $event.target.value)"
                            class="input flex-1 py-1 text-xs"
                            :placeholder="row.required ? 'Required by eBay' : 'Optional'"
                          />
                        </div>
                      </div>
                      <p v-else-if="!ebayAspectsLoading[l.id]" class="text-xs text-gray-600">
                        None loaded yet.
                      </p>

                      <!-- Free-form addition, for anything the lookup does not list -->
                      <div class="mt-2 flex items-center gap-2">
                        <input
                          v-model="ebayNewSpecific[l.id]"
                          placeholder="Add another specific (e.g. Model)"
                          class="input flex-1 py-1 text-xs"
                          @keydown.enter.prevent="addSpecific(l.id)"
                        />
                        <button
                          @click="addSpecific(l.id)"
                          class="text-xs text-brand-400 hover:text-brand-300 underline underline-offset-2 shrink-0"
                        >Add</button>
                      </div>
                    </div>
                  </template>

                  <!-- Validation summary -->
                  <div v-if="overrideValidationErrors(l).length > 0" class="rounded-lg bg-red-900/30 border border-red-700/50 px-3 py-2 space-y-1">
                    <p v-for="err in overrideValidationErrors(l)" :key="err" class="text-xs text-red-300">{{ err }}</p>
                  </div>

                  <div class="flex items-center gap-2 pt-1">
                    <button
                      @click="saveOverrides(l)"
                      :disabled="savingOverridesId === l.id || overrideValidationErrors(l).length > 0"
                      class="btn-primary px-3 py-1 text-xs disabled:opacity-50"
                    >
                      {{ savingOverridesId === l.id ? 'Saving…' : 'Save overrides' }}
                    </button>
                    <span v-if="overridesSavedId === l.id" class="text-xs text-green-400">
                      Saved — applies when published
                    </span>
                    <span
                      v-else-if="overridesPushMessage[l.id]"
                      class="text-xs"
                      :class="overridesPushMessage[l.id].startsWith('Pushed') ? 'text-green-400'
                             : overridesPushMessage[l.id].startsWith('Pushing') ? 'text-gray-400'
                             : 'text-red-400'"
                    >{{ overridesPushMessage[l.id] }}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Product info -->
        <div class="space-y-6">
          <div class="card">
            <h2 class="mb-4 text-sm font-semibold uppercase tracking-wider text-gray-500">Product Details</h2>
            <dl class="grid grid-cols-2 gap-4">
              <div><dt class="text-xs text-gray-500">SKU</dt><dd class="mt-1 font-mono text-sm text-gray-200">{{ product.sku }}</dd></div>
              <div><dt class="text-xs text-gray-500">Brand</dt><dd class="mt-1 text-sm text-gray-200">{{ product.brand || '—' }}</dd></div>
              <div><dt class="text-xs text-gray-500">Category</dt><dd class="mt-1 text-sm text-gray-200">{{ product.category || '—' }}</dd></div>
              <div><dt class="text-xs text-gray-500">Condition</dt><dd class="mt-1"><span class="badge-gray">{{ product.condition }}</span></dd></div>
              <div><dt class="text-xs text-gray-500">Price</dt><dd class="mt-1 text-lg font-bold text-white">${{ product.price }}</dd></div>
              <div><dt class="text-xs text-gray-500">Quantity</dt><dd class="mt-1 text-lg font-bold" :class="product.quantity === 0 && !product.specialOrder ? 'text-red-400' : 'text-white'">{{ product.quantity }}<span v-if="product.specialOrder" class="badge-gray ml-2 align-middle" :title="`Special order: no stock, but listed on marketplaces at ${product.specialOrderQuantity}`">special order</span></dd></div>
              <div v-if="product.serialNumber"><dt class="text-xs text-gray-500">Serial Number</dt><dd class="mt-1 font-mono text-sm text-gray-200">{{ product.serialNumber }}</dd></div>
              <div v-if="product.shopifyProductId"><dt class="text-xs text-gray-500">Shopify ID</dt><dd class="mt-1 font-mono text-xs text-gray-400">{{ product.shopifyProductId }}</dd></div>
            </dl>
          </div>

          <!-- Shipping dimensions card -->
          <div class="card">
            <h2 class="mb-1 text-sm font-semibold uppercase tracking-wider text-gray-500">Shipping</h2>
            <p class="text-xs text-gray-600 mb-4">Used for calculated shipping on eBay and Reverb. Weight and dimensions sync from Shopify automatically — dimensions from the variant's Packed dimensions.</p>
            <dl class="grid grid-cols-2 gap-4">
              <div>
                <dt class="text-xs text-gray-500">Weight</dt>
                <dd class="mt-1 text-sm" :class="product.weightKg ? 'text-gray-200' : 'text-yellow-500'">
                  <template v-if="product.weightKg">
                    {{ kgToOz(product.weightKg) }} oz
                    <span class="text-gray-500 text-xs ml-1">({{ product.weightKg }} kg)</span>
                  </template>
                  <template v-else>Not set — calculated shipping unavailable</template>
                </dd>
              </div>
              <div>
                <dt class="text-xs text-gray-500">Package dimensions</dt>
                <dd class="mt-1 text-sm" :class="hasDimensions ? 'text-gray-200' : 'text-yellow-500'">
                  <template v-if="hasDimensions">
                    {{ product.dimLengthIn }}" × {{ product.dimWidthIn }}" × {{ product.dimHeightIn }}"
                    <span class="text-gray-500 text-xs">(L × W × H)</span>
                  </template>
                  <template v-else>Not set</template>
                </dd>
              </div>
            </dl>
            <div v-if="!hasDimensions" class="mt-4 rounded-lg bg-gray-800/60 border border-gray-700/50 px-3 py-2.5 text-xs text-gray-400 space-y-1.5">
              <p class="font-medium text-gray-300">How to add dimensions in Shopify</p>
              <ol class="list-decimal list-inside space-y-1 text-gray-500">
                <li>Open the product in Shopify admin and select this variant.</li>
                <li>Under <strong class="text-gray-400">Shipping</strong>, fill in <strong class="text-gray-400">Packed dimensions</strong> (length, width and height of the box), next to the weight.</li>
                <li>Save — gearline picks the box size up on the next sync.</li>
              </ol>
              <p class="text-gray-600">The older <code>custom.dim_length_in</code> / <code>dim_width_in</code> / <code>dim_height_in</code> metafields still work as a fallback.</p>
            </div>
          </div>

          <div v-if="product.description" class="card">
            <h2 class="mb-3 text-sm font-semibold uppercase tracking-wider text-gray-500">Description</h2>
            <!-- Shopify's description is HTML; render it (sanitised) rather than showing the tags. -->
            <div class="product-description text-sm text-gray-300 leading-relaxed" v-html="safeHtml(product.description)"></div>
          </div>

          <!-- Video URL -->
          <div class="card">
            <h2 class="mb-3 text-sm font-semibold uppercase tracking-wider text-gray-500">Demo Video</h2>
            <div v-if="product.videoUrl && !editingVideo" class="space-y-3">
              <div class="aspect-video w-full overflow-hidden rounded-lg bg-gray-900">
                <iframe
                  :src="youtubeEmbedUrl(product.videoUrl)"
                  class="h-full w-full"
                  frameborder="0"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowfullscreen
                ></iframe>
              </div>
              <div class="flex items-center gap-2">
                <a :href="product.videoUrl" target="_blank" class="truncate text-xs text-brand-400 hover:text-brand-300">{{ product.videoUrl }}</a>
                <button @click="editingVideo = true; videoUrlDraft = product.videoUrl" class="ml-auto shrink-0 text-xs text-gray-500 hover:text-gray-300">Edit</button>
                <button @click="saveVideoUrl(null)" class="shrink-0 text-xs text-red-500 hover:text-red-400">Remove</button>
              </div>
            </div>
            <div v-else-if="editingVideo || !product.videoUrl" class="space-y-2">
              <input
                v-model="videoUrlDraft"
                type="url"
                placeholder="https://www.youtube.com/watch?v=..."
                class="input w-full text-sm"
              />
              <p class="text-xs text-gray-500">Paste a YouTube URL. It will sync automatically to Reverb listings.</p>
              <div class="flex gap-2">
                <button @click="saveVideoUrl(videoUrlDraft)" class="btn-primary px-3 py-1.5 text-xs">Save</button>
                <button v-if="editingVideo" @click="editingVideo = false" class="btn-secondary px-3 py-1.5 text-xs">Cancel</button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Publish modal -->
    <div v-if="showPublishModal" class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div class="w-full max-w-md rounded-xl bg-gray-900 border border-gray-800 shadow-2xl max-h-[90vh] overflow-y-auto">
        <div class="flex items-center justify-between border-b border-gray-800 px-5 py-4">
          <h3 class="text-sm font-semibold text-white">Publish to Marketplace</h3>
          <button @click="closePublishModal" class="text-gray-500 hover:text-gray-300">✕</button>
        </div>

        <form @submit.prevent="submitPublish" class="p-5 space-y-4">
          <!-- Marketplace account -->
          <div>
            <label class="block text-xs font-medium text-gray-400 mb-1">Marketplace account</label>
            <select v-model="publishForm.accountId" required class="input w-full py-2 text-sm">
              <option value="">Select an account…</option>
              <option v-for="a in availableAccounts" :key="a.id" :value="a.id">
                {{ a.marketplaceType }} — {{ a.displayName || a.id }}
              </option>
            </select>
          </div>

          <template v-if="selectedAccountType">
            <!-- Product title warning banner -->
            <div
              v-if="productTitleWarning(selectedAccountType) && !publishForm.title"
              class="rounded-lg bg-yellow-900/30 border border-yellow-700/50 px-3 py-2 text-xs text-yellow-300"
            >
              ⚠ Product title is <strong>{{ product.title.length }} chars</strong> —
              over {{ selectedAccountType }}'s {{ LIMITS[selectedAccountType]?.title }}-character limit.
              Enter a shorter title override below.
            </div>

            <!-- Generic overrides -->
            <div class="grid grid-cols-2 gap-3">
              <div>
                <label class="block text-xs font-medium text-gray-400 mb-1">Price override</label>
                <input v-model="publishForm.price" type="number" step="0.01" :placeholder="String(product.price)" class="input w-full py-1.5 text-sm" />
              </div>
              <FieldWithCounter
                label="Title override"
                v-model="publishForm.title"
                :placeholder="product.title"
                :limit="LIMITS[selectedAccountType]?.title"
                :effective-value="publishForm.title || product.title"
                size="sm"
              />
            </div>

            <!-- Description override (all marketplaces) — carries the "Remove links" action -->
            <DescriptionOverrideField
              v-model="publishForm.description"
              v-model:strip-links="publishForm.strip_links"
              :marketplace="marketplaceName(selectedAccountType)"
              :fallback="product.description || ''"
              :limit="descriptionLimitFor(selectedAccountType)"
              :placeholder="`Override the description for ${marketplaceName(selectedAccountType)}`"
              size="sm"
            />

            <!-- Reverb fields -->
            <template v-if="selectedAccountType === 'REVERB'">
              <p class="text-xs font-semibold text-gray-500 uppercase tracking-wider">Reverb</p>
              <div class="grid grid-cols-2 gap-3">
                <FieldWithCounter
                  label="Model"
                  v-model="publishForm.reverb_model"
                  :placeholder="product.category || product.title"
                  :limit="LIMITS.REVERB.model"
                  size="sm"
                />
                <div>
                  <label class="block text-xs font-medium text-gray-400 mb-1">Year</label>
                  <input v-model="publishForm.reverb_year" placeholder="e.g. 1965"
                    class="input w-full py-1.5 text-sm"
                    :class="yearError(publishForm.reverb_year) ? 'border-red-500' : ''" />
                  <p v-if="yearError(publishForm.reverb_year)" class="mt-1 text-xs text-red-400">{{ yearError(publishForm.reverb_year) }}</p>
                </div>
                <FieldWithCounter
                  label="Finish"
                  v-model="publishForm.reverb_finish"
                  placeholder="e.g. Sunburst"
                  :limit="LIMITS.REVERB.finish"
                  size="sm"
                />
                <div>
                  <label class="block text-xs font-medium text-gray-400 mb-1">Shipping profile</label>
                  <select
                    v-model="publishForm.reverb_shipping_profile_name"
                    class="input w-full py-1.5 text-sm"
                  >
                    <option value="">
                      {{ reverbProfilesLoading[publishForm.accountId] ? 'Loading…' : '— Select profile —' }}
                    </option>
                    <option
                      v-for="p in reverbProfilesFor(publishForm.accountId)"
                      :key="p.id"
                      :value="String(p.id)"
                    >{{ p.name }}</option>
                  </select>
                </div>
                <div>
                  <label class="block text-xs font-medium text-gray-400 mb-1">Accept offers</label>
                  <select v-model="publishForm.reverb_offers_enabled" class="input w-full py-1.5 text-sm">
                    <option value="">{{ reverbOffersDefaultLabel(publishForm.accountId) }}</option>
                    <option value="true">Yes</option>
                    <option value="false">No</option>
                  </select>
                </div>
                <div>
                  <label class="block text-xs font-medium text-gray-400 mb-1">Product type</label>
                  <ReverbProductTypeSelect
                    v-model="publishForm.category_id"
                    :account-id="publishForm.accountId"
                    :categories="reverbCategoriesFor(publishForm.accountId)"
                    :loading="!!reverbCategoriesLoading[publishForm.accountId]"
                    size="sm"
                    :placeholder="reverbCategoryFallback(publishForm.accountId) ? 'Use account mapping' : '— Select product type —'"
                  />
                  <p
                    v-if="!publishForm.category_id"
                    class="mt-1 text-xs"
                    :class="reverbCategoryFallback(publishForm.accountId) ? 'text-gray-500' : 'text-amber-500/90'"
                  >
                    <template v-if="reverbCategoryFallback(publishForm.accountId)">
                      Using {{ reverbCategoryFallback(publishForm.accountId).source }}:
                      {{ reverbCategoryFallback(publishForm.accountId).value }}
                    </template>
                    <template v-else>
                      No account mapping for this product type. Reverb requires a product type —
                      pick one here, or set up the mapping on the Marketplaces page.
                    </template>
                  </p>
                </div>
              </div>
            </template>

            <!-- Gear Exchange fields -->
            <template v-if="selectedAccountType === 'GEAR_EXCHANGE'">
              <p class="text-xs font-medium text-gray-400">Gear Exchange</p>
                    <div
                      v-if="gxPriceTooLow(publishForm.price)"
                      class="rounded-lg bg-yellow-900/30 border border-yellow-700/50 px-3 py-2 text-xs text-yellow-300"
                    >
                      ⚠ Gear Exchange only accepts prices above $25. Set a higher price override, or keep this
                      product off Gear Exchange (see "Keep off specific marketplaces").
                    </div>
                    <div class="grid grid-cols-2 gap-2">
                      <div>
                        <label class="block text-xs font-medium text-gray-400 mb-1">Delivery</label>
                        <select v-model="publishForm.gx_delivery" class="input w-full py-1.5 text-sm">
                          <option value="">Account default (ships)</option>
                          <option value="ship">Ship only</option>
                          <option value="pickup">Local pickup only</option>
                          <option value="both">Ship or local pickup</option>
                        </select>
                      </div>
                      <div>
                        <label class="block text-xs font-medium text-gray-400 mb-1">Shipping cost</label>
                        <input v-model="publishForm.gx_shipping_cost" :disabled="publishForm.gx_delivery === 'pickup'" type="number" step="0.01" min="0"
                          :placeholder="gxAccountDefault(publishForm.accountId, 'gxShippingCost', 'Account default')"
                          class="input w-full py-1.5 text-sm" />
                      </div>
                      <div>
                        <label class="block text-xs font-medium text-gray-400 mb-1">Return window (days)</label>
                        <input v-model="publishForm.gx_return_policy_days" type="number" step="1" min="0"
                          :placeholder="gxAccountDefault(publishForm.accountId, 'gxReturnPolicyDays', 'Account default')"
                          class="input w-full py-1.5 text-sm" />
                      </div>
                      <div>
                        <label class="block text-xs font-medium text-gray-400 mb-1">Accept offers</label>
                        <select v-model="publishForm.gx_accepts_offers" class="input w-full py-1.5 text-sm">
                          <option value="">Account default</option>
                          <option value="true">Yes</option>
                          <option value="false">No</option>
                        </select>
                      </div>
                      <div>
                        <label class="block text-xs font-medium text-gray-400 mb-1">Minimum offer</label>
                        <input v-model="publishForm.gx_min_offer" type="number" step="0.01" min="0" placeholder="None"
                          class="input w-full py-1.5 text-sm" />
                      </div>
                      <div>
                        <label class="block text-xs font-medium text-gray-400 mb-1">Condition</label>
                        <select v-model="publishForm.condition_mapping" class="input w-full py-1.5 text-sm">
                          <option value="">Automatic — {{ gxAutoConditionLabel(publishForm.accountId) }}</option>
                          <option v-for="c in gxConditionsFor(publishForm.accountId)" :key="c.id" :value="c.id">{{ c.name }}</option>
                        </select>
                      </div>
                      <div>
                        <label class="block text-xs font-medium text-gray-400 mb-1">Brand override</label>
                        <input v-model="publishForm.gx_brand" :placeholder="product.brand || 'Required — product has no brand'"
                          class="input w-full py-1.5 text-sm" />
                      </div>
                      <div>
                        <label class="block text-xs font-medium text-gray-400 mb-1">Category</label>
                        <ReverbProductTypeSelect
                          v-model="publishForm.category_id"
                          :account-id="publishForm.accountId"
                          :categories="gxCategoriesFor(publishForm.accountId)"
                          :loading="!!gxCategoriesLoading[publishForm.accountId]"
                          :placeholder="gxCategoryFallback(publishForm.accountId) ? 'Use account mapping' : '— Select category —'"
                          size="sm"
                          noun="category"
                        />
                        <p
                          v-if="!publishForm.category_id"
                          class="mt-1 text-xs"
                          :class="gxCategoryFallback(publishForm.accountId) ? 'text-gray-600' : 'text-amber-500/90'"
                        >
                          <template v-if="gxCategoryFallback(publishForm.accountId)">
                            Using {{ gxCategoryFallback(publishForm.accountId).source }}:
                            {{ gxCategoryFallback(publishForm.accountId).value }}
                          </template>
                          <template v-else>
                            No account mapping for this product type — pick a category, or Gear Exchange will reject the publish.
                          </template>
                        </p>
                      </div>
                    </div>
                    <p class="text-xs text-gray-600">
                      Gear Exchange sells one unit per listing. With more stock, gearline lists the next unit
                      automatically after each sale.
                    </p>
            </template>

            <!-- eBay fields -->
            <template v-if="selectedAccountType === 'EBAY'">
              <p class="text-xs font-semibold text-gray-500 uppercase tracking-wider">eBay</p>
              <div class="grid grid-cols-2 gap-3">
                <FieldWithCounter
                  label="Merchant location key *"
                  v-model="publishForm.ebay_merchant_location_key"
                  placeholder="Required"
                  :limit="LIMITS.EBAY.merchantLocationKey"
                  size="sm"
                />
                <div>
                  <label class="block text-xs font-medium text-gray-400 mb-1">Category ID</label>
                  <input v-model="publishForm.ebay_category_id" placeholder="eBay leaf category ID" class="input w-full py-1.5 text-sm" />
                </div>
                <div>
                  <label class="block text-xs font-medium text-gray-400 mb-1">Fulfillment policy ID</label>
                  <input v-model="publishForm.ebay_fulfillment_policy_id" placeholder="UUID" class="input w-full py-1.5 text-sm" />
                </div>
                <div>
                  <label class="block text-xs font-medium text-gray-400 mb-1">Return policy ID</label>
                  <input v-model="publishForm.ebay_return_policy_id" placeholder="UUID" class="input w-full py-1.5 text-sm" />
                </div>
              </div>
            </template>

            <!-- Publish modal validation errors -->
            <div v-if="publishValidationErrors.length > 0" class="rounded-lg bg-red-900/30 border border-red-700/50 px-3 py-2 space-y-1">
              <p v-for="err in publishValidationErrors" :key="err" class="text-xs text-red-300">{{ err }}</p>
            </div>
          </template>

          <div v-if="publishError" class="text-xs text-red-400">{{ publishError }}</div>

          <div class="flex justify-end gap-3 pt-2">
            <button type="button" @click="closePublishModal" class="btn-secondary px-4 py-2 text-sm">Cancel</button>
            <button
              type="submit"
              :disabled="publishing || publishValidationErrors.length > 0"
              class="btn-primary px-4 py-2 text-sm disabled:opacity-50"
            >
              {{ publishing ? 'Publishing…' : 'Create & Publish' }}
            </button>
          </div>
        </form>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, watch, defineComponent, h, nextTick } from 'vue'
import ReverbProductTypeSelect from '@/components/products/ReverbProductTypeSelect.vue'
import CopyOverridesPicker from '@/components/products/CopyOverridesPicker.vue'
import VariantGroupingCard from '@/components/products/VariantGroupingCard.vue'
import ListingPhotosCard from '@/components/products/ListingPhotosCard.vue'
import DescriptionOverrideField from '@/components/products/DescriptionOverrideField.vue'
import { useRoute } from 'vue-router'
import api from '@/lib/api'
import { confirmDialog, errorMessage, notify } from '@/lib/feedback'
import { listingUrl, productName, safeHtml } from '@/lib/display'
import { setPageTitle } from '@/router'
import { isTransientStatus, pollUntilSettled } from '@/lib/listingStatus'

// ── Field limit constants (sourced from official API docs) ────────────────────
// eBay Inventory API: https://developer.ebay.com/api-docs/sell/inventory/types/slr:Product
// eBay Offer:         https://developer.ebay.com/api-docs/sell/inventory/types/slr:EbayOfferDetailsWithAll
// Reverb API:         https://www.reverb.com/api#listings
const LIMITS = {
  REVERB: {
    title: 70,          // Reverb listing title hard limit
    make: 255,          // product.brand → Reverb make field
    model: 255,         // reverb_model extra param
    finish: 255,        // reverb_finish extra param
    description: 15000, // No stated hard limit; 15k is a practical warning threshold
  },
  EBAY: {
    title: 80,               // product.title → eBay Product.title: Max Length 80
    description: 4000,       // product.description → eBay Product.description: Max Length 4000
    brand: 65,               // product.brand → eBay product.brand: Max Length 65
    conditionDescription: 1000, // conditionDescription: Max Length 1000
    merchantLocationKey: 36, // merchantLocationKey: Max Length 36
    sku: 50,                 // sku: Max Length 50
    subtitle: 55,            // subtitle: Max Length 55
  },
}

// ── Sub-components ────────────────────────────────────────────────────────────

/**
 * Inline character counter badge.
 * Props: value (string), limit (number)
 */
const CharCounter = defineComponent({
  props: { value: String, limit: Number },
  setup(props) {
    return () => {
      if (!props.limit) return null
      const len = (props.value || '').length
      const pct = len / props.limit
      const color = len > props.limit
        ? 'text-red-400'
        : pct >= 0.9 ? 'text-yellow-400' : 'text-gray-500'
      return h('span', { class: `text-xs tabular-nums ${color}` }, `${len}/${props.limit}`)
    }
  },
})

/**
 * Text input with live char counter.
 * Props: label, modelValue, placeholder, limit, effectiveValue (for when the actual sent value
 *        is a fallback rather than what's typed), size ('xs'|'sm')
 */
const FieldWithCounter = defineComponent({
  props: {
    label: String,
    modelValue: String,
    placeholder: String,
    limit: Number,
    effectiveValue: String,   // value actually sent to API (may differ from modelValue when blank=fallback)
    size: { type: String, default: 'xs' },
  },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    return () => {
      const val = props.modelValue || ''
      const effective = props.effectiveValue || val
      const len = effective.length
      const overLimit = props.limit && len > props.limit
      const nearLimit = props.limit && len >= props.limit * 0.9 && !overLimit
      const inputClass = [
        'input w-full mt-1 py-1',
        props.size === 'sm' ? 'text-sm' : 'text-xs',
        overLimit ? 'border-red-500' : '',
      ].join(' ')

      return h('div', {}, [
        h('div', { class: 'flex items-center justify-between' }, [
          h('label', { class: 'text-xs text-gray-500' }, props.label),
          props.limit
            ? h(CharCounter, { value: effective, limit: props.limit })
            : null,
        ]),
        h('input', {
          type: 'text',
          value: props.modelValue,
          placeholder: props.placeholder,
          class: inputClass,
          onInput: (e) => emit('update:modelValue', e.target.value),
        }),
        overLimit
          ? h('p', { class: 'mt-1 text-xs text-red-400' },
              `Exceeds ${props.limit}-character limit by ${len - props.limit}.`)
          : nearLimit
            ? h('p', { class: 'mt-1 text-xs text-yellow-400' },
                `Approaching ${props.limit}-character limit.`)
            : null,
      ])
    }
  },
})

// ── Page state ────────────────────────────────────────────────────────────────

const route = useRoute()
const product = ref(null)
const listings = ref([])
const accounts = ref([])
const loading = ref(true)
const togglingExclusion = ref(false)
const unarchiving = ref(false)
const unarchiveWarnings = ref([])
const listingsLoading = ref(true)

// Publish modal state
const showPublishModal = ref(false)
const publishing = ref(false)
const publishError = ref(null)
const publishForm = ref(emptyPublishForm())

// Inline listing actions
const publishingId = ref(null)
const delistingId = ref(null)

/**
 * No stock and not special order — the item has sold. Grouped variants are
 * left out: their listing's quantity is the whole group's, not this row's.
 */
const soldOut = computed(() => {
  const p = product.value
  if (!p || p.variantGroupLeadId) return false
  return (p.quantity ?? 0) <= 0 && !p.specialOrder
})

// Overrides editor state
const overridesOpen = ref({})  // { [listingId]: boolean } — which listings show the overrides editor.
                                // Defaults to open for any not-yet-live listing (set in load()); the
                                // user's own toggling after that is left alone.
const editOverrides = ref({})
const savingOverridesId = ref(null)
const overridesSavedId = ref(null)
const overridesPushMessage = ref({})   // { [listingId]: string | null }
const overridesCopiedMessage = ref({}) // { [listingId]: string | null } — feedback for "Copy from another size"

// Reverb shipping profiles — keyed by accountId, loaded on demand
const reverbShippingProfiles = ref({}) // { [accountId]: [{id, name}, ...] }
const reverbProfilesLoading = ref({})  // { [accountId]: boolean }

// eBay category search — keyed by listing ID
const ebayCategorySearch = ref({})    // { [listingId]: string }
const ebayCategorySearching = ref({}) // { [listingId]: boolean }
const ebayCategoryResults = ref({})   // { [listingId]: [{categoryId, categoryName, level}] | null }
const ebayCategoryError = ref({})     // { [listingId]: string | null }
const ebayAspects = ref({})           // { [listingId]: [{name, required}] | null }
const ebayAspectsLoading = ref({})
const ebayAspectsError = ref({})
const ebayNewSpecific = ref({})       // { [listingId]: string } — free-form key being added

/** eBay's ConditionEnum, for the per-listing override. */
const EBAY_CONDITIONS = [
  'NEW', 'LIKE_NEW', 'NEW_OTHER', 'NEW_WITH_DEFECTS', 'CERTIFIED_REFURBISHED',
  'EXCELLENT_REFURBISHED', 'VERY_GOOD_REFURBISHED', 'GOOD_REFURBISHED', 'SELLER_REFURBISHED',
  'USED_EXCELLENT', 'USED_VERY_GOOD', 'USED_GOOD', 'USED_ACCEPTABLE', 'FOR_PARTS_OR_NOT_WORKING',
]

/**
 * The US-relevant slice of eBay's PackageTypeEnum. The full enum includes
 * Canada Post and vehicle types that would only be noise here.
 *
 * MAILING_BOX is deliberately left out, not just unlisted by omission — it's
 * an Australia-site value that EBAY_US always rejects at publish with
 * `25101 Invalid <ShippingPackage>`, so offering it here would just be a
 * trap. The backend's PACKAGE_TYPES vocabulary (listing-mapper.ts) excludes
 * it too, so this isn't only a UI-level filter.
 */
const EBAY_PACKAGE_TYPES = [
  'PACKAGE_THICK_ENVELOPE', 'LARGE_ENVELOPE', 'PARCEL_OR_PADDED_ENVELOPE',
  'PADDED_BAGS', 'LETTER', 'TOUGH_BAGS', 'ROLL', 'USPS_FLAT_RATE_ENVELOPE', 'USPS_LARGE_PACK',
  'UPS_LETTER', 'EXTRA_LARGE_PACK', 'VERY_LARGE_PACK', 'BULKY_GOODS', 'FURNITURE',
]

// Video URL editor state
const editingVideo = ref(false)
const videoUrlDraft = ref('')

// ── Shipping unit helpers ─────────────────────────────────────────────────────

/** Convert kg to oz, rounded to 1 decimal place. */
function kgToOz(kg) {
  if (kg == null) return null
  return (parseFloat(kg) * 35.27396).toFixed(1)
}

/** Convert cm to inches, rounded to 2 decimal places. */
function cmToIn(cm) {
  if (cm == null) return null
  return (parseFloat(cm) * 0.393701).toFixed(2)
}

// ── Computed ──────────────────────────────────────────────────────────────────

const hasDimensions = computed(() =>
  product.value?.dimLengthIn != null &&
  product.value?.dimWidthIn  != null &&
  product.value?.dimHeightIn != null
)

const existingAccountIds = computed(() =>
  new Set(listings.value.map(l => l.marketplaceAccountId))
)
const availableAccounts = computed(() =>
  accounts.value.filter(a =>
    a.active &&
    a.marketplaceType !== 'SHOPIFY' &&
    !existingAccountIds.value.has(a.id) &&
    accountAllowsProduct(a)
  )
)
const selectedAccountType = computed(() => {
  const a = accounts.value.find(a => a.id === publishForm.value.accountId)
  return a?.marketplaceType ?? null
})

/** Validation errors for the publish modal — blocks the Publish button */
const publishValidationErrors = computed(() => {
  if (!selectedAccountType.value || !product.value) return []
  return validateFields(publishForm.value, selectedAccountType.value, product.value)
})

// Load Reverb shipping profiles as soon as a Reverb account is chosen in the publish modal
watch(() => publishForm.value.accountId, (accountId) => {
  if (selectedAccountType.value === 'REVERB' && accountId) {
    loadReverbShippingProfiles(accountId)
    loadReverbCategories(accountId)
  }
  if (selectedAccountType.value === 'GEAR_EXCHANGE' && accountId) {
    loadGxCategories(accountId)
  }
})

// ── Validation helpers ────────────────────────────────────────────────────────

/**
 * Returns true if product.title (the fallback) would exceed the marketplace title limit,
 * and no override has been entered yet.
 */
/** Character limit to show on the description box; 0 hides the counter (Gear Exchange has no stated limit). */
function descriptionLimitFor(marketplaceType) {
  return LIMITS[marketplaceType]?.description || 0
}

function productTitleWarning(marketplaceType) {
  if (!product.value || !LIMITS[marketplaceType]?.title) return false
  return product.value.title.length > LIMITS[marketplaceType].title
}

/**
 * Returns an error string if the year value is invalid, otherwise null.
 */
function yearError(val) {
  if (!val || val === '') return null
  const n = parseInt(val, 10)
  if (!/^\d{4}$/.test(String(val).trim())) return 'Must be a 4-digit year (e.g. 1965)'
  if (n < 1900 || n > new Date().getFullYear() + 1)
    return `Year must be between 1900 and ${new Date().getFullYear() + 1}`
  return null
}

/**
 * Validates a form data object against the given marketplace's field limits.
 * Returns an array of human-readable error strings. Empty = no errors.
 */
function validateFields(form, marketplaceType, prod) {
  const errors = []
  const limits = LIMITS[marketplaceType]
  if (!limits) return errors

  // Effective title = override if set, otherwise product title
  const effectiveTitle = (form.title || '').trim() || (prod?.title || '')
  if (limits.title && effectiveTitle.length > limits.title) {
    errors.push(
      `Title is ${effectiveTitle.length} chars — ${marketplaceType} allows ${limits.title}. ` +
      (form.title ? 'Shorten the title override.' : 'Enter a shorter title override.')
    )
  }

  if (marketplaceType === 'REVERB') {
    if (form.reverb_model && form.reverb_model.length > limits.model) {
      errors.push(`Model is ${form.reverb_model.length} chars — limit is ${limits.model}.`)
    }
    if (form.reverb_finish && form.reverb_finish.length > limits.finish) {
      errors.push(`Finish is ${form.reverb_finish.length} chars — limit is ${limits.finish}.`)
    }
    const ye = yearError(form.reverb_year)
    if (ye) errors.push(`Year: ${ye}`)
  }

  if (marketplaceType === 'EBAY') {
    // Description: check override if set, otherwise check product description fallback
    const effectiveDesc = (form.description || '').trim() || (prod?.description || '')
    if (limits.description && effectiveDesc.length > limits.description) {
      errors.push(
        `Description is ${effectiveDesc.length} chars — eBay allows ${limits.description}. ` +
        (form.description ? 'Shorten the description override.' : 'Enter a shorter description override.')
      )
    }
    if (form.ebay_merchant_location_key && form.ebay_merchant_location_key.length > limits.merchantLocationKey) {
      errors.push(`Merchant location key is ${form.ebay_merchant_location_key.length} chars — limit is ${limits.merchantLocationKey}.`)
    }
  }

  return errors
}

/** Returns validation errors for a listing's current override values */
function overrideValidationErrors(listing) {
  if (!editOverrides.value[listing.id] || !product.value) return []
  return validateFields(editOverrides.value[listing.id], listing.marketplaceType, product.value)
}

/** Returns true if the current override state has any blocking errors */
function hasOverrideErrors(listing) {
  return overrideValidationErrors(listing).length > 0
}

// ── Archive ───────────────────────────────────────────────────────────────────

async function unarchive() {
  unarchiving.value = true
  try {
    const res = await api.post(`/products/${route.params.id}/unarchive`)
    unarchiveWarnings.value = res.data.warnings || []
    product.value = res.data.product
    listings.value = res.data.listings
    // Reload so the per-listing override editors initialise for the restored stubs.
    await load()
  } catch (e) {
    notify.error(errorMessage(e, 'Failed to un-archive product.'))
  } finally {
    unarchiving.value = false
  }
}

// ── Marketplace exclusion ─────────────────────────────────────────────────────

async function setExcluded(excluded) {
  togglingExclusion.value = true
  try {
    const res = await api.patch(`/products/${route.params.id}/marketplace-excluded`, { excluded })
    product.value = res.data
    // If we just excluded, reload listings too — stubs will have been deleted server-side
    if (excluded) {
      const l = await api.get(`/listings/product/${route.params.id}`)
      listings.value = l.data
    }
  } catch (e) {
    notify.error(errorMessage(e, 'Failed to update marketplace exclusion.'))
  } finally {
    togglingExclusion.value = false
  }
}

// ── Data loading ──────────────────────────────────────────────────────────────

async function load() {
  try {
    const [p, l, accs] = await Promise.all([
      api.get(`/products/${route.params.id}`),
      api.get(`/listings/product/${route.params.id}`),
      api.get('/marketplace/accounts'),
    ])
    product.value = p.data
    listings.value = l.data
    accounts.value = accs.data
    l.data.forEach(listing => {
      editOverrides.value[listing.id] = flattenOverrides(listing)
    })

    // Default to showing the overrides editor for any listing that isn't live
    // yet, so required fields (like Reverb's product type) are visible right
    // away instead of behind an extra click. Once a listing is ACTIVE, it
    // starts collapsed to keep the page from being a wall of fields for
    // listings that don't need attention.
    l.data.forEach(listing => {
      if (listing.listingStatus !== 'ACTIVE') {
        overridesOpen.value[listing.id] = true
        if (listing.marketplaceType === 'REVERB') {
          loadReverbShippingProfiles(listing.marketplaceAccountId)
          loadReverbCategories(listing.marketplaceAccountId)
        } else if (listing.marketplaceType === 'EBAY') {
          loadEbayConfigFor(listing.marketplaceAccountId)
        } else if (listing.marketplaceType === 'GEAR_EXCHANGE') {
          loadGxCategories(listing.marketplaceAccountId)
        }
      }
    })
  } catch (e) {
    notify.error(errorMessage(e, 'Could not load this product.'))
  } finally {
    loading.value = false
    listingsLoading.value = false
  }
}

// ── Publish modal ─────────────────────────────────────────────────────────────

function openPublishModal() {
  publishForm.value = emptyPublishForm()
  publishError.value = null
  showPublishModal.value = true
}

function closePublishModal() {
  showPublishModal.value = false
}

async function submitPublish() {
  if (!publishForm.value.accountId) return
  if (publishValidationErrors.value.length > 0) return
  publishing.value = true
  publishError.value = null

  try {
    const overrides = buildOverrides(publishForm.value)
    const createRes = await api.post('/listings', {
      productId: product.value.id,
      marketplaceAccountId: publishForm.value.accountId,
      overrides: Object.keys(overrides).length > 0 ? overrides : undefined,
    })
    const listingId = createRes.data.id
    await api.post(`/listings/${listingId}/publish`)

    const syncOverrideForms = () => {
      listings.value.forEach(listing => {
        if (!editOverrides.value[listing.id]) {
          editOverrides.value[listing.id] = flattenOverrides(listing)
        }
      })
    }

    await refreshListings()
    syncOverrideForms()

    // Keep the modal open until the publish settles, so a failure is seen here
    // with its reason instead of the modal closing on an apparent success.
    await pollUntilSettled(
      async () => { await refreshListings(); syncOverrideForms() },
      () => stillWorking(listingId),
    )

    const published = listings.value.find(l => l.id === listingId)

    if (published && published.listingStatus === 'FAILED') {
      publishError.value = published.lastError || 'Publishing failed on the marketplace.'
      return
    }

    closePublishModal()
  } catch (e) {
    publishError.value = e.response?.data?.message
      || e.response?.data?.error
      || 'Failed to create listing'
  } finally {
    publishing.value = false
  }
}

// ── Listing actions ───────────────────────────────────────────────────────────

/** True while this listing is still queued or mid-publish. */
function stillWorking(id) {
  const listing = listings.value.find((l) => l.id === id)
  return !!listing && isTransientStatus(listing.listingStatus)
}

async function publishListing(listing) {
  if (hasOverrideErrors(listing)) return
  publishingId.value = listing.id
  try {
    await api.post(`/listings/${listing.id}/publish`)
    await refreshListings()
    // 202 — the worker runs it afterwards. Poll so the outcome shows up here
    // rather than on the operator's next manual refresh.
    await pollUntilSettled(refreshListings, () => stillWorking(listing.id))
    const after = listings.value.find((x) => x.id === listing.id)
    if (after?.listingStatus === 'ACTIVE') notify.success(`Live on ${marketplaceName(listing.marketplaceType)}`)
    else if (after?.listingStatus === 'FAILED') notify.error(`${marketplaceName(listing.marketplaceType)} rejected the listing — the reason is on its card.`)
  } catch (e) {
    notify.error(errorMessage(e, 'Could not start the publish.'))
  }
  finally { publishingId.value = null }
}

async function delistListing(listing) {
  if (!(await confirmDialog({
    title: `Delist from ${marketplaceName(listing.marketplaceType)}?`,
    message: 'The listing comes down on the marketplace. You can publish it again later.',
    confirmLabel: 'Delist',
    danger: true,
  }))) return
  delistingId.value = listing.id
  try {
    await api.post(`/listings/${listing.id}/delist`)
    await refreshListings()
    await pollUntilSettled(refreshListings, () => stillWorking(listing.id))
    const after = listings.value.find((x) => x.id === listing.id)
    if (after?.listingStatus === 'DELISTED') notify.success(`Delisted from ${marketplaceName(listing.marketplaceType)}`)
  } catch (e) {
    notify.error(errorMessage(e, 'Could not start the delist.'))
  }
  finally { delistingId.value = null }
}

// ── Overrides editor ──────────────────────────────────────────────────────────

function toggleOverridesEditor(listingId) {
  const opening = !overridesOpen.value[listingId]
  overridesOpen.value[listingId] = opening
  // Eagerly load Reverb shipping profiles if opening a Reverb listing
  if (opening) {
    const listing = listings.value.find(l => l.id === listingId)
    if (listing?.marketplaceType === 'REVERB') {
      loadReverbShippingProfiles(listing.marketplaceAccountId)
      loadReverbCategories(listing.marketplaceAccountId)
    }
    if (listing.marketplaceType === 'EBAY') {
      loadEbayConfigFor(listing.marketplaceAccountId)
    }
    if (listing.marketplaceType === 'GEAR_EXCHANGE') {
      loadGxCategories(listing.marketplaceAccountId)
    }
  }
}

// ── Reverb shipping profiles ──────────────────────────────────────────────────

/**
 * Fetches shipping profiles for a Reverb account and caches them by account ID.
 * No-ops if already loaded or currently loading.
 */
async function loadReverbShippingProfiles(accountId) {
  if (!accountId) return
  if (reverbShippingProfiles.value[accountId] || reverbProfilesLoading.value[accountId]) return
  reverbProfilesLoading.value[accountId] = true
  try {
    const res = await api.get(`/marketplace/accounts/${accountId}/reverb/shipping-profiles`)
    reverbShippingProfiles.value[accountId] = res.data
  } catch (e) {
    console.error('Failed to load Reverb shipping profiles', e)
    reverbShippingProfiles.value[accountId] = [] // empty = fall back to typed input
  } finally {
    reverbProfilesLoading.value[accountId] = false
  }
}

function reverbProfilesFor(accountId) {
  return reverbShippingProfiles.value[accountId] || []
}

// ── Reverb categories (Reverb calls them "product types") ─────────────────────

const reverbCategories = ref({})        // accountId -> [{ uuid, name }]
const reverbCategoriesLoading = ref({})

/**
 * Fetches the Reverb category tree for an account and caches it by account ID.
 *
 * Reverb refuses to publish without a category. The account-level map (set on
 * the Marketplaces page) covers the normal case; this dropdown is the per-
 * listing escape hatch for a product whose Shopify type maps to the wrong
 * thing, or to nothing at all.
 */
async function loadReverbCategories(accountId) {
  if (!accountId) return
  if (reverbCategories.value[accountId] || reverbCategoriesLoading.value[accountId]) return
  reverbCategoriesLoading.value[accountId] = true
  try {
    const res = await api.get(`/marketplace/accounts/${accountId}/reverb/config`)
    reverbCategories.value[accountId] = res.data?.categories || []
  } catch (e) {
    notify.error(errorMessage(e, 'Could not load Reverb categories — type the category instead.'))
    reverbCategories.value[accountId] = []
  } finally {
    reverbCategoriesLoading.value[accountId] = false
  }
}

function reverbCategoriesFor(accountId) {
  return reverbCategories.value[accountId] || []
}

/**
 * What this listing will actually publish under, for the hint under the
 * dropdown — the account map is invisible from here otherwise, which is what
 * made the whole thing feel arbitrary.
 */
function reverbCategoryFallback(accountId) {
  const account = accounts.value.find(a => a.id === accountId)
  if (!account) return null

  const map = account.reverbCategoryMap || {}
  const type = product.value?.category

  if (type) {
    const hit = Object.entries(map).find(([k]) => k.trim().toLowerCase() === type.trim().toLowerCase())
    if (hit) return { source: `product type "${type}"`, value: hit[1] }
  }

  if (account.reverbDefaultCategory) {
    return { source: 'account fallback', value: account.reverbDefaultCategory }
  }

  return null
}

// ── Gear Exchange categories ──────────────────────────────────────────────────

const gxCategories = ref({})        // accountId -> [{ uuid: id, name }] (uuid so the shared picker works)
const gxConditions = ref({})        // accountId -> [{ id, name }]
const gxCategoriesLoading = ref({})

/**
 * Fetches Gear Exchange's category list for an account and caches it.
 *
 * Same role as the Reverb picker: the account map on the Marketplaces page
 * covers most products; this is the per-listing choice for anything it maps
 * wrong or not at all. The stored override is the GX category id.
 */
async function loadGxCategories(accountId) {
  if (!accountId) return
  if (gxCategories.value[accountId] || gxCategoriesLoading.value[accountId]) return
  gxCategoriesLoading.value[accountId] = true
  try {
    const res = await api.get(`/marketplace/accounts/${accountId}/gear-exchange/config`)
    gxCategories.value[accountId] = (res.data?.categories || []).map(c => ({ uuid: String(c.id), name: c.name }))
    gxConditions.value[accountId] = res.data?.conditions || []
  } catch (e) {
    notify.error(errorMessage(e, 'Could not load Gear Exchange categories.'))
    gxCategories.value[accountId] = []
    gxConditions.value[accountId] = []
  } finally {
    gxCategoriesLoading.value[accountId] = false
  }
}

function gxConditionsFor(accountId) {
  return gxConditions.value[accountId] || []
}

/**
 * Mirrors CONDITION_NAMES in backend gear-exchange/listing-mapper.ts — the
 * grade a product gets when neither the listing nor the account says otherwise.
 */
const GX_DEFAULT_CONDITIONS = {
  NEW: 'Mint', OPEN_BOX: 'Mint', MINT: 'Mint',
  EXCELLENT: 'Excellent', VERY_GOOD: 'Excellent',
  GOOD: 'Good', USED: 'Good',
  FAIR: 'Fair', POOR: 'Poor', FOR_PARTS: 'Poor',
}

/** What "Automatic" resolves to for this product: account map first, then the default. */
function gxAutoConditionLabel(accountId) {
  const condition = product.value?.condition
  if (!condition) return 'from product condition'
  const account = accounts.value.find(a => a.id === accountId)
  const mapped = account?.gxConditionMap?.[condition]
  if (mapped) {
    const name = gxConditionsFor(accountId).find(c => String(c.id) === String(mapped))?.name || mapped
    return `${name} (account mapping for ${condition})`
  }
  return `${GX_DEFAULT_CONDITIONS[condition] || 'Good'} (from ${condition})`
}

function gxCategoriesFor(accountId) {
  return gxCategories.value[accountId] || []
}

/** Category name for an id, falling back to the raw id until the list loads. */
function gxCategoryName(accountId, id) {
  return gxCategoriesFor(accountId).find(c => c.uuid === String(id))?.name || id
}

/** What the listing will publish under when no per-listing category is set. */
function gxCategoryFallback(accountId) {
  const account = accounts.value.find(a => a.id === accountId)
  if (!account) return null

  const map = account.gxCategoryMap || {}
  const type = product.value?.category

  if (type) {
    const hit = Object.entries(map).find(([k]) => k.trim().toLowerCase() === type.trim().toLowerCase())
    if (hit) return { source: `product type "${type}"`, value: gxCategoryName(accountId, hit[1]) }
  }

  if (account.gxDefaultCategory) {
    return { source: 'account fallback', value: gxCategoryName(accountId, account.gxDefaultCategory) }
  }

  return null
}

// ── eBay category search ──────────────────────────────────────────────────────

/**
 * Returns a human-readable label for an account-level eBay default.
 * type: 'location' | 'fulfillment' | 'return'
 */
/**
 * The account default for a policy, by NAME.
 *
 * This used to show the first 8 characters of the ID. A policy called
 * "Standard Shipping Large Instruments" being silently applied to an 8 lb cable
 * is invisible when it reads "5091234…" — the name is the whole point.
 */
function ebayAccountDefault(accountId, type) {
  const account = accounts.value.find(a => a.id === accountId)
  if (!account) return '—'
  if (type === 'location') return account.ebayMerchantLocationKey || '—'

  const id =
    type === 'fulfillment' ? account.ebayFulfillmentPolicyId
    : type === 'return'    ? account.ebayReturnPolicyId
    : type === 'payment'   ? account.ebayPaymentPolicyId
    : null

  if (!id) return '—'

  const list =
    type === 'fulfillment' ? ebayConfigFor(accountId).fulfillmentPolicies
    : type === 'return'    ? ebayConfigFor(accountId).returnPolicies
    : ebayConfigFor(accountId).paymentPolicies

  return (list || []).find(p => p.id === id)?.name || id.slice(0, 8) + '…'
}

/** True if the eBay account has at least one default configured. */
function hasEbayDefaults(accountId) {
  const account = accounts.value.find(a => a.id === accountId)
  if (!account) return false
  return !!(account.ebayMerchantLocationKey || account.ebayFulfillmentPolicyId || account.ebayReturnPolicyId)
}

/** Hits the category-suggestions endpoint and stores results keyed by listing ID. */
async function searchEbayCategories(listing) {
  const q = (ebayCategorySearch.value[listing.id] || '').trim()
  if (!q) return
  ebayCategorySearching.value[listing.id] = true
  ebayCategoryResults.value[listing.id] = null
  ebayCategoryError.value[listing.id] = null
  try {
    const res = await api.get(
      `/marketplace/accounts/${listing.marketplaceAccountId}/ebay/category-suggestions`,
      { params: { q } }
    )
    ebayCategoryResults.value[listing.id] = res.data?.slice(0, 8) ?? []
  } catch (e) {
    /**
     * The backend answers 502 with { error } when eBay refuses. Showing "No
     * results" for that would be a lie — the search never happened — so the
     * reason goes on screen instead of only into the console.
     */
    ebayCategoryError.value[listing.id] =
      e.response?.data?.error || e.message || 'eBay category search failed'
    console.error('eBay category search failed', e)
  } finally {
    ebayCategorySearching.value[listing.id] = false
  }
}

// ── eBay item specifics ───────────────────────────────────────────────────────

/**
 * Loads the aspects eBay defines for the selected category.
 *
 * eBay only validates required aspects at publish, and names one per attempt.
 * Pulling the list here turns a multi-round guessing game into a form.
 */
/**
 * eBay account config (policies, locations) cached per account, so the listing
 * editor can offer the same payment policies the Marketplaces page does.
 */
const ebayConfigByAccount = ref({})

function ebayConfigFor(accountId) {
  return ebayConfigByAccount.value[accountId] || {}
}

async function loadEbayConfigFor(accountId) {
  if (!accountId || ebayConfigByAccount.value[accountId]) return
  try {
    const res = await api.get(`/marketplace/accounts/${accountId}/ebay/config`)
    if (!res.data?.error) ebayConfigByAccount.value[accountId] = res.data
  } catch (e) {
    console.error('Failed to load eBay config', e)
  }
}

async function loadEbayAspects(listing) {
  const categoryId = editOverrides.value[listing.id]?.ebay_category_id
  if (!categoryId) return

  ebayAspectsLoading.value[listing.id] = true
  ebayAspectsError.value[listing.id] = null
  try {
    const res = await api.get(
      `/marketplace/accounts/${listing.marketplaceAccountId}/ebay/category-aspects`,
      { params: { categoryId } }
    )
    ebayAspects.value[listing.id] = Array.isArray(res.data) ? res.data : []
  } catch (e) {
    ebayAspectsError.value[listing.id] =
      e.response?.data?.error || e.message || 'Could not load required fields'
    console.error('eBay aspect lookup failed', e)
  } finally {
    ebayAspectsLoading.value[listing.id] = false
  }
}

/**
 * Rows to render: every required aspect, then anything already filled in.
 *
 * Optional aspects eBay merely offers are left out — the list runs to dozens for
 * some categories, and the point of this panel is what blocks publishing.
 */
function ebayAspectRows(listing) {
  const defined = ebayAspects.value[listing.id] || []
  const rows = defined.filter(a => a.required).map(a => ({ name: a.name, required: true }))
  const seen = new Set(rows.map(r => r.name.toLowerCase()))

  for (const name of Object.keys(specificsFor(listing.id))) {
    if (!seen.has(name.toLowerCase())) {
      rows.push({ name, required: false })
      seen.add(name.toLowerCase())
    }
  }

  return rows
}

function specificsFor(listingId) {
  const current = editOverrides.value[listingId]?.ebay_item_specifics
  return current && typeof current === 'object' && !Array.isArray(current) ? current : {}
}

function specificValue(listingId, name) {
  const value = specificsFor(listingId)[name]
  return Array.isArray(value) ? value.join(', ') : (value ?? '')
}

function setSpecific(listingId, name, value) {
  if (!editOverrides.value[listingId]) return
  const next = { ...specificsFor(listingId) }

  // Drop emptied keys rather than sending a blank value — eBay treats a blank
  // required aspect exactly like a missing one.
  if (value.trim() === '') delete next[name]
  else next[name] = value

  editOverrides.value[listingId].ebay_item_specifics = next
}

/**
 * Adds an empty row for a specific eBay's lookup did not list.
 *
 * Written directly rather than through setSpecific, which deletes empty keys —
 * here the empty key IS the point: it puts a labelled field on screen to fill in.
 */
function addSpecific(listingId) {
  const name = (ebayNewSpecific.value[listingId] || '').trim()
  if (!name || !editOverrides.value[listingId]) return

  editOverrides.value[listingId].ebay_item_specifics = {
    ...specificsFor(listingId),
    [name]: '',
  }
  ebayNewSpecific.value[listingId] = ''
}

/** Selects a category from the search results and collapses the list. */
function selectEbayCategory(listingId, cat) {
  if (!editOverrides.value[listingId]) return
  editOverrides.value[listingId].ebay_category_id = cat.categoryId
  // Different category, different required aspects.
  ebayAspects.value[listingId] = null
  ebayAspectsError.value[listingId] = null
  ebayCategoryResults.value[listingId] = null
  ebayCategorySearch.value[listingId] = cat.categoryName
}

// ── Copy overrides from another size ──────────────────────────────────────────

/**
 * Applies a sibling listing's overrides (another Shopify variant of the same
 * parent product — another size of the same shirt — on the same marketplace
 * account) onto this listing's edit form.
 *
 * price and title are deliberately skipped: those are exactly the two fields
 * that legitimately differ between sizes (a title usually names the size, and
 * a price can too), while everything else — Reverb's product type, model,
 * finish, shipping profile; eBay's category, condition, policies, package
 * type, item specifics — is normally identical across sizes of the same
 * product. This only fills the form; nothing is sent to the backend until
 * "Save overrides" is clicked, so it is easy to review or undo before saving.
 */
function applySiblingOverrides(listing, sibling) {
  const source = sibling.listingOverrides || {}
  const target = editOverrides.value[listing.id]
  if (!target) return

  const SKIPPED_FIELDS = new Set(['price', 'title'])
  let copiedCount = 0

  for (const [key, value] of Object.entries(source)) {
    if (SKIPPED_FIELDS.has(key)) continue
    target[key] = value
    copiedCount++
  }

  const label = sibling.productSku || sibling.productTitle || 'that listing'
  overridesCopiedMessage.value[listing.id] = copiedCount > 0
    ? `Copied ${copiedCount} field${copiedCount === 1 ? '' : 's'} from ${label} — review below, then Save overrides.`
    : `${label} only had price/title set — nothing to copy.`

  // Refresh whatever the copied fields need in order to render as names
  // rather than raw IDs (a Reverb category uuid, an eBay policy ID).
  if (listing.marketplaceType === 'GEAR_EXCHANGE') {
    loadGxCategories(listing.marketplaceAccountId)
  }
  if (listing.marketplaceType === 'REVERB') {
    loadReverbShippingProfiles(listing.marketplaceAccountId)
    loadReverbCategories(listing.marketplaceAccountId)
  } else if (listing.marketplaceType === 'EBAY') {
    loadEbayConfigFor(listing.marketplaceAccountId)
    if (target.ebay_category_id) {
      ebayCategoryResults.value[listing.id] = null
      loadEbayAspects(listing)
    }
  }
}

/**
 * Saves overrides and, for a LIVE listing, waits for the marketplace update the
 * backend queues.
 *
 * Saying "Saved" and stopping was misleading: the value was stored but the
 * marketplace still had the old one, with nothing on screen to say so.
 */
async function saveOverrides(listing) {
  if (overrideValidationErrors(listing).length > 0) return
  savingOverridesId.value = listing.id
  overridesSavedId.value = null
  overridesPushMessage.value[listing.id] = null
  try {
    const overrides = buildOverrides(editOverrides.value[listing.id])
    // Fields that were set before and are now blank are sent as null, which the
    // server treats as "remove". Omitting them would leave the old value in force.
    for (const key of Object.keys(listing.listingOverrides || {})) {
      if (!(key in overrides) && key in OVERRIDE_FORM_KEYS) overrides[key] = null
    }
    const res = await api.patch(`/listings/${listing.id}/overrides`, { overrides })

    if (!res.data?.updateQueued) {
      // Not live — the overrides apply when it is published.
      overridesSavedId.value = listing.id
      setTimeout(() => { if (overridesSavedId.value === listing.id) overridesSavedId.value = null }, 2000)
      return
    }

    overridesPushMessage.value[listing.id] = `Pushing to ${listing.marketplaceType}…`
    await refreshListings()
    await pollUntilSettled(refreshListings, () => stillWorking(listing.id))

    const updated = listings.value.find(l => l.id === listing.id)
    overridesPushMessage.value[listing.id] =
      updated?.listingStatus === 'FAILED'
        ? `Update failed: ${updated.lastError || 'see the listing for details'}`
        : `Pushed to ${listing.marketplaceType}`

    setTimeout(() => {
      if (overridesPushMessage.value[listing.id]?.startsWith('Pushed')) {
        overridesPushMessage.value[listing.id] = null
      }
    }, 4000)
  } catch (e) {
    overridesPushMessage.value[listing.id] = errorMessage(e, e.message || 'Save failed')
  }
  finally { savingOverridesId.value = null }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

async function refreshListings() {
  const l = await api.get(`/listings/product/${route.params.id}`)
  listings.value = l.data
}

function emptyPublishForm() {
  return {
    accountId: '',
    price: '',
    title: '',
    description: '',
    strip_links: false,
    reverb_model: '',
    reverb_year: '',
    reverb_finish: '',
    reverb_shipping_profile_name: '',
    reverb_offers_enabled: '',
    category_id: '',
    ebay_merchant_location_key: '',
    ebay_category_id: '',
    ebay_item_specifics: null,
    ebay_package_type: '',
    ebay_payment_policy_id: '',
    condition_mapping: '',
    ebay_fulfillment_policy_id: '',
    ebay_return_policy_id: '',
    gx_shipping_cost: '',
    gx_return_policy_days: '',
    gx_accepts_offers: '',
    gx_min_offer: '',
    gx_brand: '',
    gx_delivery: '',
  }
}

function buildOverrides(form) {
  const result = {}
  const map = OVERRIDE_FORM_KEYS
  for (const [formKey, overrideKey] of Object.entries(map)) {
    const val = form[formKey]
    // `false` is "off", which is the same as the key being absent — skipping it
    // lets saveOverrides send null for a previously-saved true, clearing it.
    if (val !== '' && val != null && val !== false) result[overrideKey] = val
  }
  return result
}

/**
 * Every override the editor manages, form key -> stored key. Only these are
 * ever cleared on save; a key set some other way (copied from a sibling, or by
 * an older build) and not shown in the form is left alone.
 */
const OVERRIDE_FORM_KEYS = {
    price: 'price',
    title: 'title',
    description: 'description',
    strip_links: 'strip_links',
    reverb_model: 'reverb_model',
    reverb_year: 'reverb_year',
    reverb_finish: 'reverb_finish',
    reverb_shipping_profile_name: 'reverb_shipping_profile_name',
    reverb_offers_enabled: 'reverb_offers_enabled',
    category_id: 'category_id',
    ebay_merchant_location_key: 'ebay_merchant_location_key',
    ebay_category_id: 'ebay_category_id',
    ebay_item_specifics: 'ebay_item_specifics',
    ebay_package_type: 'ebay_package_type',
    ebay_payment_policy_id: 'ebay_payment_policy_id',
    condition_mapping: 'condition_mapping',
    ebay_fulfillment_policy_id: 'ebay_fulfillment_policy_id',
    ebay_return_policy_id: 'ebay_return_policy_id',
    gx_shipping_cost: 'gx_shipping_cost',
    gx_return_policy_days: 'gx_return_policy_days',
    gx_accepts_offers: 'gx_accepts_offers',
    gx_min_offer: 'gx_min_offer',
    gx_brand: 'gx_brand',
    gx_delivery: 'gx_delivery',
  }

function flattenOverrides(listing) {
  const o = listing.listingOverrides || {}
  return {
    price: o.price ?? '',
    title: o.title ?? '',
    description: o.description ?? '',
    // Strictly true: the server only honours a real boolean.
    strip_links: o.strip_links === true,
    reverb_model: o.reverb_model ?? '',
    reverb_year: o.reverb_year ?? '',
    reverb_finish: o.reverb_finish ?? '',
    reverb_shipping_profile_name: o.reverb_shipping_profile_name ?? '',
    reverb_offers_enabled: o.reverb_offers_enabled ?? '',
    category_id: o.category_id ?? '',
    ebay_merchant_location_key: o.ebay_merchant_location_key ?? '',
    ebay_category_id: o.ebay_category_id ?? '',
    ebay_item_specifics: o.ebay_item_specifics ?? null,
    ebay_package_type: o.ebay_package_type ?? '',
    ebay_payment_policy_id: o.ebay_payment_policy_id ?? '',
    condition_mapping: o.condition_mapping ?? '',
    ebay_fulfillment_policy_id: o.ebay_fulfillment_policy_id ?? '',
    ebay_return_policy_id: o.ebay_return_policy_id ?? '',
    gx_shipping_cost: o.gx_shipping_cost ?? '',
    gx_return_policy_days: o.gx_return_policy_days ?? '',
    gx_accepts_offers: o.gx_accepts_offers ?? '',
    gx_min_offer: o.gx_min_offer ?? '',
    gx_brand: o.gx_brand ?? '',
    gx_delivery: o.gx_delivery ?? '',
  }
}

function listingStatusLabel(s) {
  return {
    ACTIVE:       'Live',
    FAILED:       'Failed',
    PENDING:      'Queued',
    PUBLISHING:   'Publishing',
    NEEDS_REVIEW: 'Not published',
    ON_HOLD:      'On hold (0 qty)',
    DELISTED:     'Delisted',
    INACTIVE:     'Inactive',
    SOLD:         'Sold',
  }[s] || s
}

function listingBadge(s) {
  return {
    ACTIVE:       'badge-green',
    FAILED:       'badge-red',
    PENDING:      'badge-yellow',
    PUBLISHING:   'badge-yellow',
    NEEDS_REVIEW: 'badge-gray',
    ON_HOLD:      'badge-gray',
    DELISTED:     'badge-gray',
    INACTIVE:     'badge-gray',
    SOLD:         'badge-blue',
  }[s] || 'badge-gray'
}

function listingDot(s) {
  const base = 'inline-block w-2 h-2 rounded-full flex-shrink-0'
  const color = {
    ACTIVE:       'bg-green-400',
    FAILED:       'bg-red-400',
    PENDING:      'bg-yellow-400',
    PUBLISHING:   'bg-yellow-400',
    NEEDS_REVIEW: 'bg-gray-600',
    ON_HOLD:      'bg-gray-600',
    DELISTED:     'bg-gray-600',
    INACTIVE:     'bg-gray-600',
    SOLD:         'bg-blue-400',
  }[s] || 'bg-gray-600'
  return `${base} ${color}`
}

function listingCardClass(l) {
  return {
    ACTIVE:       'border-green-800/60 bg-green-950/20',
    FAILED:       'border-red-800/60 bg-red-950/20',
    PENDING:      'border-yellow-800/40',
    PUBLISHING:   'border-yellow-800/40',
    NEEDS_REVIEW: 'border-gray-800',
    ON_HOLD:      'border-gray-800 opacity-75',
    DELISTED:     'border-gray-800 opacity-75',
    INACTIVE:     'border-gray-800 opacity-75',
    SOLD:         'border-gray-800 opacity-75',
  }[l.listingStatus] || 'border-gray-800'
}

function marketplaceName(type) {
  return { REVERB: 'Reverb', EBAY: 'eBay', SHOPIFY: 'Shopify', GEAR_EXCHANGE: 'Gear Exchange' }[type] || type
}

// ── Gear Exchange helpers ─────────────────────────────────────────────────────

/** GX rejects prices at or below $25; warn before the publish does. */
function gxPriceTooLow(priceOverride) {
  const effective = Number(priceOverride !== '' && priceOverride != null ? priceOverride : product.value?.price)
  return Number.isFinite(effective) && effective <= 25
}

/**
 * Label for the blank "Accept offers" option on a Reverb listing: what the
 * listing gets when it has no override of its own.
 */
function reverbOffersDefaultLabel(accountId) {
  const value = accounts.value.find(a => a.id === accountId)?.reverbOffersEnabled
  if (value === 'true') return 'Account default (Yes)'
  if (value === 'false') return 'Account default (No)'
  return 'Leave as on Reverb'
}

/** Placeholder text showing the account-level value a blank override falls back to. */
function gxAccountDefault(accountId, key, fallback) {
  const value = accounts.value.find(a => a.id === accountId)?.[key]
  return value ? `Account: ${value}` : fallback
}

// ── Per-marketplace exclusion ─────────────────────────────────────────────────

const EXCLUDABLE_MARKETPLACES = ['REVERB', 'EBAY', 'GEAR_EXCHANGE']
const savingMarketplaceExclusions = ref(false)

function isExcludedFrom(type) {
  return (product.value?.excludedMarketplaces || []).includes(type)
}

async function toggleMarketplaceExclusion(type) {
  const current = new Set(product.value?.excludedMarketplaces || [])
  if (current.has(type)) current.delete(type)
  else current.add(type)

  savingMarketplaceExclusions.value = true
  try {
    const res = await api.patch(`/products/${route.params.id}/excluded-marketplaces`, {
      marketplaces: [...current],
    })
    product.value = res.data
    // Excluding delists or removes that marketplace's listing server-side.
    const l = await api.get(`/listings/product/${route.params.id}`)
    listings.value = l.data
    l.data.forEach(listing => {
      if (!editOverrides.value[listing.id]) editOverrides.value[listing.id] = flattenOverrides(listing)
    })
  } catch (e) {
    notify.error(errorMessage(e, 'Failed to update marketplace exclusions.'))
  } finally {
    savingMarketplaceExclusions.value = false
  }
}

/**
 * Mirrors services/marketplace-eligibility.ts so the "+ New Listing" picker
 * does not offer an account the server would refuse.
 */
function accountAllowsProduct(account) {
  if (!product.value) return true
  // A variant-group member is sold through its lead's listing.
  const lead = product.value.variantGroupLeadId
  if (lead && lead !== product.value.id) return false
  if ((product.value.excludedMarketplaces || []).includes(account.marketplaceType)) return false
  const type = (product.value.category || '').trim().toLowerCase()
  if (!type) return true
  return !(account.excludedProductTypes || []).some(t => t.trim().toLowerCase() === type)
}

// ── Video URL helpers ─────────────────────────────────────────────────────────

function youtubeEmbedUrl(url) {
  if (!url) return null
  // Handle youtu.be short links
  const shortMatch = url.match(/youtu\.be\/([A-Za-z0-9_-]+)/)
  if (shortMatch) return `https://www.youtube.com/embed/${shortMatch[1]}`
  // Handle standard watch?v= links and embed links
  const idMatch = url.match(/[?&]v=([A-Za-z0-9_-]+)/) || url.match(/\/embed\/([A-Za-z0-9_-]+)/)
  if (idMatch) return `https://www.youtube.com/embed/${idMatch[1]}`
  return null
}

async function saveVideoUrl(url) {
  try {
    const res = await api.put(`/products/${product.value.id}`, { videoUrl: url || '' })
    product.value = res.data
    editingVideo.value = false
    videoUrlDraft.value = ''
    notify.success(url ? 'Video saved' : 'Video removed')
  } catch (e) {
    notify.error(errorMessage(e, 'Failed to save the video URL.'))
  }
}

// Arriving from the dashboard's Review button (#listings): bring the listings
// card into view once the page has rendered.
watch(loading, async (isLoading) => {
  if (isLoading || route.hash !== '#listings') return
  await nextTick()
  document.getElementById('listings')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
})

// Name the browser tab after the product, so several open product tabs can be told apart.
watch(product, (p) => { if (p) setPageTitle(productName(p.title, p.parentTitle), 'Products') })

onMounted(load)
// Same component for /products/:id → /products/:otherId (e.g. a variant
// group's "sold through" link), so reload when only the id changes.
watch(() => route.params.id, (id, previous) => { if (id && id !== previous) load() })
</script>

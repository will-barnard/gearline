<template>
  <div class="flex flex-col h-full">
    <header class="flex h-16 flex-shrink-0 items-center justify-between border-b border-gray-800 px-6">
      <h1 class="text-lg font-semibold text-white">Marketplace Accounts</h1>
      <!-- One menu instead of four buttons: every marketplace is usually connected
           already, so connecting is the rare action, not the headline. -->
      <div class="relative" ref="connectMenuEl">
        <button
          @click="connectMenuOpen = !connectMenuOpen"
          class="btn-secondary px-3 py-1.5 text-sm"
          :aria-expanded="connectMenuOpen"
          aria-haspopup="menu"
        >
          + Connect account
          <span class="text-xs text-gray-400" aria-hidden="true">▾</span>
        </button>
        <div
          v-if="connectMenuOpen"
          class="absolute right-0 z-20 mt-1 w-56 overflow-hidden rounded-lg border border-gray-700 bg-gray-900 py-1 shadow-xl"
          role="menu"
        >
          <button
            v-for="option in connectOptions"
            :key="option.key"
            role="menuitem"
            class="flex w-full items-center justify-between px-4 py-2 text-left text-sm text-gray-200 hover:bg-gray-800"
            @click="connectMenuOpen = false; option.action()"
          >
            {{ option.label }}
            <span v-if="connectedTypes.has(option.type)" class="text-xs text-green-400">connected</span>
          </button>
        </div>
      </div>
    </header>

    <!-- Connection success / error banners -->
    <div v-if="shopifyConnected === 'true'" class="mx-6 mt-4 rounded-lg bg-green-900/40 border border-green-700 px-4 py-3 text-sm text-green-300">
      Shopify store connected successfully. Webhooks have been registered.
    </div>
    <div v-if="shopifyConnected === 'false'" class="mx-6 mt-4 rounded-lg bg-red-900/40 border border-red-700 px-4 py-3 text-sm text-red-300">
      Shopify connection failed{{ connectionError ? ': ' + connectionError : '.' }} Please try again.
    </div>
    <div v-if="ebayConnected === 'true'" class="mx-6 mt-4 rounded-lg bg-green-900/40 border border-green-700 px-4 py-3 text-sm text-green-300">
      eBay account connected successfully.
    </div>
    <div v-if="ebayConnected === 'false'" class="mx-6 mt-4 rounded-lg bg-red-900/40 border border-red-700 px-4 py-3 text-sm text-red-300">
      eBay connection failed{{ connectionError ? ': ' + connectionError : '.' }} Please try again.
    </div>

    <div class="flex-1 overflow-auto p-6 space-y-8">
      <!-- ── Accounts ─────────────────────────────────────────────────────── -->
      <section>
        <div v-if="loading" class="flex justify-center py-16">
          <div class="h-8 w-8 animate-spin rounded-full border-2 border-brand-500 border-t-transparent"></div>
        </div>

        <template v-else>
          <div v-if="accounts.length === 0" class="card text-center py-12">
            <p class="text-gray-500 text-sm">No marketplace accounts connected yet.</p>
            <p class="mt-2 text-xs text-gray-600">Click one of the <span class="text-gray-400">+ Connect</span> buttons above to link an account.</p>
          </div>

          <div v-for="account in accounts" :key="account.id" class="card">
            <div class="flex items-start justify-between">
              <div>
                <div class="flex items-center gap-3">
                  <span class="badge-blue text-xs">{{ account.marketplaceType }}</span>
                  <h3 class="font-semibold text-white">{{ account.displayName }}</h3>
                  <span :class="connectionBadge(account.connectionStatus)">{{ account.connectionStatus }}</span>
                </div>
                <p v-if="account.externalShopUrl" class="mt-1 text-xs text-gray-500">{{ account.externalShopUrl }}</p>
                <p v-if="account.lastSyncAt" class="mt-1 text-xs text-gray-600">Last sync: {{ formatDate(account.lastSyncAt) }}</p>
                <p v-if="account.lastError" class="mt-1 text-xs text-red-400">{{ account.lastError }}</p>
                <!-- Pricing profile badge -->
                <div class="mt-2 flex items-center gap-2">
                  <span v-if="account.pricingProfileName" class="text-xs text-brand-400">
                    ⬗ {{ account.pricingProfileName }}
                  </span>
                  <button
                    @click="openAssignProfile(account)"
                    class="text-xs text-gray-500 hover:text-gray-300 underline underline-offset-2"
                  >
                    {{ account.pricingProfileName ? 'Change profile' : 'Assign pricing profile' }}
                  </button>
                  <button
                    v-if="account.pricingProfileId"
                    @click="clearProfile(account)"
                    class="text-xs text-red-500 hover:text-red-400 underline underline-offset-2"
                  >
                    Remove
                  </button>
                </div>

                <!-- Excluded tags (Shopify only) -->
                <div v-if="account.marketplaceType === 'SHOPIFY'" class="mt-2">
                  <div class="flex items-center gap-2 flex-wrap">
                    <span class="text-xs text-gray-500">Excluded tags:</span>
                    <template v-if="account.excludedTags && account.excludedTags.length">
                      <span
                        v-for="tag in account.excludedTags"
                        :key="tag"
                        class="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs bg-gray-700 text-gray-300"
                      >
                        {{ tag }}
                      </span>
                    </template>
                    <span v-else class="text-xs text-gray-600 italic">none</span>
                    <button
                      @click="openTagEditor(account)"
                      class="text-xs text-gray-500 hover:text-gray-300 underline underline-offset-2"
                    >
                      Edit
                    </button>
                  </div>
                </div>

                <!-- Special-order tags (Shopify only) -->
                <div v-if="account.marketplaceType === 'SHOPIFY'" class="mt-2">
                  <div class="flex items-center gap-2 flex-wrap">
                    <span class="text-xs text-gray-500">Special-order tags:</span>
                    <template v-if="account.specialOrderTags && account.specialOrderTags.length">
                      <span
                        v-for="tag in account.specialOrderTags"
                        :key="tag"
                        class="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs bg-gray-700 text-gray-300"
                      >
                        {{ tag }}
                      </span>
                    </template>
                    <span v-else class="text-xs text-gray-600 italic">off</span>
                    <button
                      @click="openSpecialEditor(account)"
                      class="text-xs text-gray-500 hover:text-gray-300 underline underline-offset-2"
                    >
                      Edit
                    </button>
                  </div>
                </div>

                <!-- Listing titles for variants (Shopify is where products come from) -->
                <template v-if="account.marketplaceType === 'SHOPIFY'">
                  <div class="mt-3 border-t border-gray-800 pt-3 space-y-2">
                    <div class="flex items-center justify-between">
                      <p class="text-xs font-medium text-gray-400">Variant listing titles</p>
                      <button
                        @click="openTitleTemplates(account)"
                        class="text-xs text-gray-500 hover:text-gray-300 underline underline-offset-2"
                      >Edit</button>
                    </div>
                    <p class="text-xs text-gray-600">
                      What a variant is called on Reverb and eBay. A size needs its product name;
                      a variant already called "Peterson 4-Pin Square" does not.
                    </p>
                    <div v-if="Object.keys(account.variantTitleTemplates || {}).length" class="space-y-0.5">
                      <div
                        v-for="(template, type) in account.variantTitleTemplates"
                        :key="type"
                        class="flex items-center gap-2 text-xs"
                      >
                        <span class="text-gray-400 truncate max-w-[10rem]" :title="type">{{ type }}</span>
                        <span class="text-gray-600">&rarr;</span>
                        <span class="text-gray-400 font-mono truncate">{{ template }}</span>
                      </div>
                    </div>
                    <div class="flex items-start gap-2">
                      <span class="text-xs text-gray-600 shrink-0">Everything else:</span>
                      <span class="text-xs text-gray-400 font-mono">
                        {{ account.variantTitleTemplate || '{variant}' }}
                      </span>
                    </div>
                  </div>
                </template>

                <!-- Description suffix (all marketplace types) -->
                <div class="mt-2 flex items-start gap-2">
                  <span class="text-xs text-gray-500 shrink-0 mt-0.5">Description suffix:</span>
                  <span
                    v-if="account.descriptionSuffix"
                    class="text-xs text-gray-400 italic truncate max-w-xs"
                    :title="account.descriptionSuffix"
                  >{{ account.descriptionSuffix }}</span>
                  <span v-else class="text-xs text-gray-600 italic">none</span>
                  <button
                    @click="openSuffixEditor(account)"
                    class="text-xs text-gray-500 hover:text-gray-300 underline underline-offset-2 shrink-0"
                  >Edit</button>
                </div>

                <!-- eBay account defaults -->
                <template v-if="account.marketplaceType === 'EBAY'">
                  <div class="mt-3 border-t border-gray-800 pt-3 space-y-2">
                    <div class="flex items-center justify-between">
                      <p class="text-xs font-medium text-gray-400">eBay account defaults</p>
                      <button
                        @click="openEbayDefaults(account)"
                        class="text-xs text-gray-500 hover:text-gray-300 underline underline-offset-2"
                      >Edit</button>
                    </div>
                    <div class="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-4">
                      <div>
                        <p class="text-xs text-gray-600">Location</p>
                        <p class="text-xs text-gray-400 font-mono truncate" :title="account.ebayMerchantLocationKey">
                          {{ account.ebayMerchantLocationKey || '—' }}
                        </p>
                      </div>
                      <div>
                        <p class="text-xs text-gray-600">Fulfillment policy</p>
                        <p class="text-xs text-gray-400 truncate" :title="account.ebayFulfillmentPolicyId">
                          {{ ebayPolicyName(account.id, 'fulfillment', account.ebayFulfillmentPolicyId) }}
                        </p>
                      </div>
                      <div>
                        <p class="text-xs text-gray-600">Return policy</p>
                        <p class="text-xs text-gray-400 truncate" :title="account.ebayReturnPolicyId">
                          {{ ebayPolicyName(account.id, 'return', account.ebayReturnPolicyId) }}
                        </p>
                      </div>
                      <div>
                        <p class="text-xs text-gray-600">Payment policy</p>
                        <p
                          class="text-xs truncate"
                          :class="account.ebayPaymentPolicyId ? 'text-gray-400' : 'text-amber-500/90'"
                          :title="account.ebayPaymentPolicyId"
                        >
                          {{ account.ebayPaymentPolicyId
                              ? ebayPolicyName(account.id, 'payment', account.ebayPaymentPolicyId)
                              : 'not set — offers will be rejected' }}
                        </p>
                      </div>
                    </div>
                  </div>
                </template>

                <!-- Reverb category mapping -->
                <template v-if="account.marketplaceType === 'REVERB'">
                  <div class="mt-3 border-t border-gray-800 pt-3 space-y-2">
                    <div class="flex items-center justify-between">
                      <p class="text-xs font-medium text-gray-400">Reverb product types</p>
                      <button
                        @click="openReverbCategories(account)"
                        class="text-xs text-gray-500 hover:text-gray-300 underline underline-offset-2"
                      >Edit</button>
                    </div>
                    <p class="text-xs text-gray-600">
                      Reverb refuses to publish a listing without a product type.
                    </p>
                    <div v-if="Object.keys(account.reverbCategoryMap || {}).length" class="space-y-0.5">
                      <div
                        v-for="(category, type) in account.reverbCategoryMap"
                        :key="type"
                        class="flex items-center gap-2 text-xs"
                      >
                        <span class="text-gray-400 truncate max-w-[10rem]" :title="type">{{ type }}</span>
                        <span class="text-gray-600">&rarr;</span>
                        <span class="text-gray-400 truncate" :title="category">{{ category }}</span>
                      </div>
                    </div>
                    <p v-else class="text-xs text-yellow-500/80 italic">
                      No product types mapped — listings cannot publish yet.
                    </p>
                    <div class="flex items-start gap-2">
                      <span class="text-xs text-gray-600 shrink-0">Fallback:</span>
                      <span v-if="account.reverbDefaultCategory" class="text-xs text-gray-400 truncate">
                        {{ account.reverbDefaultCategory }}
                      </span>
                      <span v-else class="text-xs text-gray-600 italic">none</span>
                    </div>
                    <div class="flex items-center gap-2 pt-1">
                      <label class="text-xs text-gray-600 shrink-0" :for="`reverb-offers-${account.id}`">Accept offers:</label>
                      <select
                        :id="`reverb-offers-${account.id}`"
                        :value="account.reverbOffersEnabled || ''"
                        :disabled="savingReverbOffers === account.id"
                        @change="saveReverbOffers(account, $event.target.value)"
                        class="input py-0.5 text-xs"
                      >
                        <option value="">Leave as on Reverb</option>
                        <option value="true">Yes, on every listing</option>
                        <option value="false">No, on every listing</option>
                      </select>
                    </div>
                    <p class="text-xs text-gray-600">
                      Any listing can override this on its product page.
                    </p>
                  </div>
                </template>

                <!-- Gear Exchange listing defaults + webhooks -->
                <template v-if="account.marketplaceType === 'GEAR_EXCHANGE'">
                  <div class="mt-3 border-t border-gray-800 pt-3 space-y-2">
                    <div class="flex items-center justify-between">
                      <p class="text-xs font-medium text-gray-400">Gear Exchange listing defaults</p>
                      <button
                        @click="openGxSettings(account)"
                        class="text-xs text-gray-500 hover:text-gray-300 underline underline-offset-2"
                      >Edit</button>
                    </div>
                    <p class="text-xs text-gray-600">
                      Gear Exchange has no shipping or return profiles — every listing carries its own, taken from here
                      unless a listing overrides it.
                    </p>
                    <div class="grid grid-cols-2 gap-x-4 gap-y-0.5 text-xs">
                      <span class="text-gray-600">Categories mapped</span>
                      <span :class="Object.keys(account.gxCategoryMap || {}).length || account.gxDefaultCategory ? 'text-gray-400' : 'text-yellow-500/80 italic'">
                        {{ Object.keys(account.gxCategoryMap || {}).length }}{{ account.gxDefaultCategory ? ' + fallback' : '' }}
                      </span>
                      <span class="text-gray-600">Conditions</span>
                      <span class="text-gray-400">
                        {{ Object.keys(account.gxConditionMap || {}).length ? Object.keys(account.gxConditionMap).length + ' remapped' : 'defaults' }}
                      </span>
                      <span class="text-gray-600">Shipping cost</span>
                      <span :class="account.gxShippingCost ? 'text-gray-400' : 'text-yellow-500/80 italic'">
                        {{ account.gxShippingCost ? '$' + account.gxShippingCost : 'not set — required' }}
                      </span>
                      <span class="text-gray-600">Return window</span>
                      <span :class="account.gxReturnPolicyDays ? 'text-gray-400' : 'text-yellow-500/80 italic'">
                        {{ account.gxReturnPolicyDays ? account.gxReturnPolicyDays + ' days' : 'not set — required' }}
                      </span>
                      <span class="text-gray-600">Offers</span>
                      <span class="text-gray-400">{{ account.gxAcceptsOffers === 'true' ? 'accepted' : 'off' }}</span>
                      <span class="text-gray-600">Payout</span>
                      <span class="text-gray-400">{{ account.gxPayoutMethod || 'Gear Exchange default' }}</span>
                    </div>

                    <div class="flex items-center gap-3 pt-1">
                      <span class="text-xs text-gray-600">Webhooks:</span>
                      <button
                        @click="registerGxWebhook(account)"
                        :disabled="gxWebhookBusy[account.id]"
                        class="text-xs text-gray-500 hover:text-gray-300 underline underline-offset-2"
                      >{{ gxWebhookBusy[account.id] ? 'Registering…' : 'Register automatically' }}</button>
                      <button
                        @click="showGxWebhook(account)"
                        class="text-xs text-gray-500 hover:text-gray-300 underline underline-offset-2"
                      >Show URL &amp; token</button>
                    </div>
                    <p v-if="gxWebhookMessage[account.id]" class="text-xs break-all"
                       :class="gxWebhookMessage[account.id].ok ? 'text-green-400' : 'text-red-400'">
                      {{ gxWebhookMessage[account.id].text }}
                    </p>
                    <div v-if="gxWebhookInfo[account.id]" class="rounded bg-gray-800/60 px-3 py-2 space-y-1 text-xs">
                      <p class="text-gray-500">Paste these into Gear Exchange → API Settings → Set up webhooks:</p>
                      <p><span class="text-gray-500">URL</span> <span class="font-mono text-gray-300 break-all">{{ gxWebhookInfo[account.id].url }}</span></p>
                      <p><span class="text-gray-500">Bearer token</span> <span class="font-mono text-gray-300 break-all">{{ gxWebhookInfo[account.id].token || '(none — reconnect this account)' }}</span></p>
                    </div>
                  </div>
                </template>

                <!-- Product types this account never lists (all destination marketplaces) -->
                <div v-if="account.marketplaceType !== 'SHOPIFY'" class="mt-2 flex items-start gap-2">
                  <span class="text-xs text-gray-500 shrink-0 mt-0.5">Never list types:</span>
                  <template v-if="(account.excludedProductTypes || []).length">
                    <span class="flex flex-wrap gap-1">
                      <span
                        v-for="t in account.excludedProductTypes"
                        :key="t"
                        class="inline-flex items-center rounded px-1.5 py-0.5 text-xs bg-gray-700 text-gray-300"
                      >{{ t }}</span>
                    </span>
                  </template>
                  <span v-else class="text-xs text-gray-600 italic">none</span>
                  <button
                    @click="openExcludedTypes(account)"
                    class="text-xs text-gray-500 hover:text-gray-300 underline underline-offset-2 shrink-0"
                  >Edit</button>
                </div>
              </div>
              <div class="flex items-center gap-2">
                <button
                  v-if="account.marketplaceType === 'SHOPIFY'"
                  @click="syncProducts(account)"
                  :disabled="syncing[account.id]"
                  class="btn-secondary px-3 py-1.5 text-xs text-brand-400"
                  title="Import all existing products from this Shopify store"
                >
                  {{ syncing[account.id] ? 'Syncing…' : 'Sync Products' }}
                </button>
                <button
                  v-if="account.marketplaceType !== 'SHOPIFY'"
                  @click="pushPhotos(account)"
                  :disabled="pushingPhotos[account.marketplaceType]"
                  class="btn-secondary px-3 py-1.5 text-xs"
                  title="Replace the photos on every live listing with the photos gearline would publish today"
                >
                  {{ pushingPhotos[account.marketplaceType] ? 'Queuing…' : photoPushResult[account.marketplaceType] || 'Push Photos' }}
                </button>
                <button
                  @click="healthCheck(account.id)"
                  :disabled="checking[account.id]"
                  class="btn-secondary px-3 py-1.5 text-xs"
                >
                  {{ checking[account.id] ? 'Checking…' : 'Health Check' }}
                </button>
                <button
                  @click="toggleActive(account)"
                  class="btn-secondary px-3 py-1.5 text-xs"
                  :class="!account.active ? 'text-green-400' : 'text-red-400'"
                >
                  {{ account.active ? 'Disable' : 'Enable' }}
                </button>
                <button
                  v-if="account.marketplaceType !== 'SHOPIFY'"
                  @click="removeAccount(account)"
                  :disabled="removing[account.id]"
                  class="btn-secondary px-3 py-1.5 text-xs text-red-400"
                  title="Remove this account and its unpublished listings"
                >
                  {{ removing[account.id] ? 'Removing…' : 'Remove' }}
                </button>
              </div>
            </div>
          </div>
        </template>
      </section>

      <!-- ── Pricing Profiles ───────────────────────────────────────────── -->
      <section>
        <div class="flex items-center justify-between mb-3">
          <h2 class="text-sm font-semibold text-gray-300">Pricing Profiles</h2>
          <button @click="showProfileForm = true" class="btn-secondary px-3 py-1.5 text-xs">
            + New Profile
          </button>
        </div>

        <div v-if="profilesLoading" class="flex justify-center py-8">
          <div class="h-6 w-6 animate-spin rounded-full border-2 border-brand-500 border-t-transparent"></div>
        </div>

        <template v-else>
          <div v-if="profiles.length === 0" class="card text-center py-8">
            <p class="text-gray-500 text-sm">No pricing profiles yet.</p>
            <p class="mt-1 text-xs text-gray-600">Create a profile to automatically adjust prices when syncing to a marketplace.</p>
          </div>

          <div v-for="profile in profiles" :key="profile.id" class="card mb-3">
            <div class="flex items-center justify-between">
              <div>
                <div class="flex items-center gap-3">
                  <h3 class="font-semibold text-white text-sm">{{ profile.name }}</h3>
                  <span :class="profile.active ? 'badge-green' : 'badge-gray'" class="text-xs">
                    {{ profile.active ? 'Active' : 'Inactive' }}
                  </span>
                </div>
                <p class="mt-1 text-xs text-gray-400">
                  {{ formatAdjustment(profile.adjustmentPercent) }} relative to product price
                </p>
              </div>
              <div class="flex items-center gap-2">
                <button @click="editProfile(profile)" class="btn-secondary px-3 py-1.5 text-xs">Edit</button>
                <button @click="deleteProfile(profile.id)" class="btn-secondary px-3 py-1.5 text-xs text-red-400">Delete</button>
              </div>
            </div>
          </div>
        </template>
      </section>
    </div>

    <!-- ── Connect Shopify modal ─────────────────────────────────────────── -->
    <div v-if="showConnectModal === 'shopify'" class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div class="card w-full max-w-md p-6">
        <h2 class="text-base font-semibold text-white mb-4">Connect Shopify Store</h2>

        <p class="text-sm text-gray-400 mb-4">
          Enter your Shopify store domain. You'll be redirected to Shopify to authorise the connection.
        </p>

        <div class="space-y-4">
          <div>
            <label class="block text-xs font-medium text-gray-400 mb-1">Store domain</label>
            <div class="flex items-center rounded-lg bg-gray-800 border border-gray-700 focus-within:border-brand-500 overflow-hidden">
              <input
                v-model="shopDomain"
                type="text"
                placeholder="mystore"
                class="flex-1 bg-transparent px-3 py-2 text-sm text-white placeholder-gray-600 outline-none"
                @keydown.enter="connectShopify"
              />
              <span class="pr-3 text-sm text-gray-500 select-none">.myshopify.com</span>
            </div>
            <p v-if="domainError" class="mt-1 text-xs text-red-400">{{ domainError }}</p>
          </div>
        </div>

        <div class="mt-6 flex gap-3 justify-end">
          <button @click="closeConnectModal" class="btn-secondary px-4 py-2 text-sm">Cancel</button>
          <button @click="connectShopify" :disabled="connecting" class="btn-primary px-4 py-2 text-sm">
            {{ connecting ? 'Redirecting…' : 'Connect' }}
          </button>
        </div>
      </div>
    </div>

    <!-- ── Connect Reverb modal ──────────────────────────────────────────── -->
    <div v-if="showConnectModal === 'reverb'" class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div class="card w-full max-w-md p-6">
        <h2 class="text-base font-semibold text-white mb-4">Connect Reverb Account</h2>

        <p class="text-sm text-gray-400 mb-4">
          Reverb uses a Personal Access Token for API access. You can generate one in your
          <a href="https://reverb.com/my/account/apps" target="_blank" rel="noopener" class="text-brand-400 hover:underline">
            Reverb account settings → Apps & Integrations
          </a>.
        </p>

        <div class="space-y-4">
          <div>
            <label class="block text-xs font-medium text-gray-400 mb-1">Display name</label>
            <input
              v-model="reverbDisplayName"
              type="text"
              placeholder="My Reverb Store"
              class="w-full rounded-lg bg-gray-800 border border-gray-700 focus:border-brand-500 px-3 py-2 text-sm text-white placeholder-gray-600 outline-none"
            />
          </div>
          <div>
            <label class="block text-xs font-medium text-gray-400 mb-1">Personal Access Token</label>
            <input
              v-model="reverbToken"
              type="password"
              placeholder="••••••••••••••••"
              class="w-full rounded-lg bg-gray-800 border border-gray-700 focus:border-brand-500 px-3 py-2 text-sm text-white placeholder-gray-600 outline-none font-mono"
              @keydown.enter="connectReverb"
            />
          </div>
          <p v-if="reverbError" class="text-xs text-red-400">{{ reverbError }}</p>
        </div>

        <div class="mt-6 flex gap-3 justify-end">
          <button @click="closeConnectModal" class="btn-secondary px-4 py-2 text-sm">Cancel</button>
          <button @click="connectReverb" :disabled="connecting" class="btn-primary px-4 py-2 text-sm">
            {{ connecting ? 'Saving…' : 'Connect' }}
          </button>
        </div>
      </div>
    </div>

    <!-- ── Pricing Profile form modal ────────────────────────────────────── -->
    <div v-if="showProfileForm" class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div class="card w-full max-w-sm p-6">
        <h2 class="text-base font-semibold text-white mb-4">
          {{ editingProfile ? 'Edit Pricing Profile' : 'New Pricing Profile' }}
        </h2>

        <div class="space-y-4">
          <div>
            <label class="block text-xs font-medium text-gray-400 mb-1">Profile name</label>
            <input
              v-model="profileForm.name"
              type="text"
              placeholder="e.g. eBay markup 5%"
              class="w-full rounded-lg bg-gray-800 border border-gray-700 focus:border-brand-500 px-3 py-2 text-sm text-white placeholder-gray-600 outline-none"
            />
          </div>
          <div>
            <label class="block text-xs font-medium text-gray-400 mb-1">Adjustment (%)</label>
            <div class="flex items-center rounded-lg bg-gray-800 border border-gray-700 focus-within:border-brand-500 overflow-hidden">
              <input
                v-model="profileForm.adjustmentPercent"
                type="number"
                step="0.01"
                placeholder="0"
                class="flex-1 bg-transparent px-3 py-2 text-sm text-white placeholder-gray-600 outline-none"
              />
              <span class="pr-3 text-sm text-gray-500 select-none">%</span>
            </div>
            <p class="mt-1 text-xs text-gray-600">
              Positive = markup, negative = markdown. Final price = product price × (1 + %/100).
            </p>
          </div>
          <div v-if="editingProfile" class="flex items-center gap-2">
            <input id="profile-active" type="checkbox" v-model="profileForm.active" class="rounded" />
            <label for="profile-active" class="text-sm text-gray-300">Active</label>
          </div>
          <p v-if="profileError" class="text-xs text-red-400">{{ profileError }}</p>
        </div>

        <div class="mt-6 flex gap-3 justify-end">
          <button @click="closeProfileForm" class="btn-secondary px-4 py-2 text-sm">Cancel</button>
          <button @click="saveProfile" :disabled="savingProfile" class="btn-primary px-4 py-2 text-sm">
            {{ savingProfile ? 'Saving…' : 'Save' }}
          </button>
        </div>
      </div>
    </div>

    <!-- ── Excluded Tags editor modal ───────────────────────────────────── -->
    <div v-if="editingTagsAccount" class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div class="card w-full max-w-md p-6">
        <h2 class="text-base font-semibold text-white mb-1">Excluded Tags</h2>
        <p class="text-xs text-gray-500 mb-4">
          Products tagged with any of these Shopify tags will be imported into gearline
          but will <strong class="text-gray-300">not</strong> appear in the marketplace
          review queue. Useful for in-store-only inventory, consignment items, or anything
          you never intend to list on Reverb or eBay.
        </p>

        <!-- Current tags as removable chips -->
        <div class="flex flex-wrap gap-2 mb-3 min-h-[2rem]">
          <span
            v-for="tag in tagEditorTags"
            :key="tag"
            class="inline-flex items-center gap-1.5 rounded px-2 py-1 text-xs bg-gray-700 text-gray-200"
          >
            {{ tag }}
            <button @click="removeTag(tag)" class="text-gray-400 hover:text-red-400 leading-none">✕</button>
          </span>
          <span v-if="tagEditorTags.length === 0" class="text-xs text-gray-600 italic self-center">No tags configured</span>
        </div>

        <!-- Add a tag -->
        <div class="flex gap-2">
          <input
            v-model="tagInput"
            type="text"
            placeholder="e.g. no-marketplace"
            class="flex-1 rounded-lg bg-gray-800 border border-gray-700 focus:border-brand-500 px-3 py-2 text-sm text-white placeholder-gray-600 outline-none"
            @keydown.enter.prevent="addTag"
            @keydown.comma.prevent="addTag"
          />
          <button @click="addTag" class="btn-secondary px-3 py-2 text-sm">Add</button>
        </div>
        <p class="mt-1 text-xs text-gray-600">Press Enter or comma to add. Matching is case-insensitive.</p>

        <div class="mt-6 flex gap-3 justify-end">
          <button @click="editingTagsAccount = null" class="btn-secondary px-4 py-2 text-sm">Cancel</button>
          <button @click="saveTags" :disabled="savingTags" class="btn-primary px-4 py-2 text-sm">
            {{ savingTags ? 'Saving…' : 'Save' }}
          </button>
        </div>
      </div>
    </div>

    <!-- ── Special-order tags editor modal ──────────────────────────────── -->
    <div v-if="editingSpecialAccount" class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div class="card w-full max-w-md p-6">
        <h2 class="text-base font-semibold text-white mb-1">Special-order Tags</h2>
        <p class="text-xs text-gray-500 mb-4">
          Products with any of these Shopify tags stay listed on marketplaces when
          Shopify stock is 0 (shown as a small quantity, so a sale doesn't end the
          listing). Real stock always wins once there is any. Restoration pre-orders
          are never treated as special order. Removing every tag switches the feature
          <strong class="text-gray-300">off</strong>.
        </p>

        <!-- Current tags as removable chips -->
        <div class="flex flex-wrap gap-2 mb-3 min-h-[2rem]">
          <span
            v-for="tag in specialEditorTags"
            :key="tag"
            class="inline-flex items-center gap-1.5 rounded px-2 py-1 text-xs bg-gray-700 text-gray-200"
          >
            {{ tag }}
            <button @click="removeSpecialTag(tag)" class="text-gray-400 hover:text-red-400 leading-none">✕</button>
          </span>
          <span v-if="specialEditorTags.length === 0" class="text-xs text-gray-600 italic self-center">No tags — special order is off</span>
        </div>

        <!-- Add a tag -->
        <div class="flex gap-2">
          <input
            v-model="specialInput"
            type="text"
            placeholder="e.g. always-available"
            class="flex-1 rounded-lg bg-gray-800 border border-gray-700 focus:border-brand-500 px-3 py-2 text-sm text-white placeholder-gray-600 outline-none"
            @keydown.enter.prevent="addSpecialTag"
            @keydown.comma.prevent="addSpecialTag"
          />
          <button @click="addSpecialTag" class="btn-secondary px-3 py-2 text-sm">Add</button>
        </div>
        <p class="mt-1 text-xs text-gray-600">
          Press Enter or comma to add. Matching is case-insensitive. A change applies to
          each product the next time Shopify updates it (or on a resync), not retroactively.
        </p>

        <div class="mt-6 flex gap-3 justify-end">
          <button @click="editingSpecialAccount = null" class="btn-secondary px-4 py-2 text-sm">Cancel</button>
          <button @click="saveSpecialTags" :disabled="savingSpecial" class="btn-primary px-4 py-2 text-sm">
            {{ savingSpecial ? 'Saving…' : 'Save' }}
          </button>
        </div>
      </div>
    </div>

    <!-- ── Description Suffix editor modal ──────────────────────────────── -->
    <div v-if="editingSuffixAccount" class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div class="card w-full max-w-md p-6">
        <h2 class="text-base font-semibold text-white mb-1">Description Suffix</h2>
        <p class="text-xs text-gray-500 mb-4">
          This text is appended to <em>every</em> listing description for
          <strong class="text-gray-300">{{ editingSuffixAccount.displayName }}</strong>,
          separated by a blank line. Leave empty to remove the suffix.
        </p>

        <textarea
          v-model="suffixEditorText"
          rows="4"
          placeholder="e.g. Contact us for international shipping quotes."
          class="w-full rounded-lg bg-gray-800 border border-gray-700 focus:border-brand-500 px-3 py-2 text-sm text-white placeholder-gray-600 outline-none resize-y"
        ></textarea>
        <p class="mt-1 text-xs text-gray-600">{{ suffixEditorText.length }} characters</p>

        <div class="mt-6 flex gap-3 justify-end">
          <button @click="editingSuffixAccount = null" class="btn-secondary px-4 py-2 text-sm">Cancel</button>
          <button @click="saveSuffix" :disabled="savingSuffix" class="btn-primary px-4 py-2 text-sm">
            {{ savingSuffix ? 'Saving…' : 'Save' }}
          </button>
        </div>
      </div>
    </div>

    <!-- ── eBay account defaults modal ──────────────────────────────────── -->
    <div v-if="editingEbayDefaults" class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div class="card w-full max-w-lg p-6">
        <h2 class="text-base font-semibold text-white mb-1">eBay Account Defaults</h2>
        <p class="text-xs text-gray-500 mb-5">
          These values apply automatically to every eBay listing. Set them once here instead of entering
          them per-listing. Any listing can still override them individually.
        </p>

        <!-- Error banner — shown when eBay API call fails -->
        <div v-if="ebayConfigError" class="rounded-lg bg-red-900/30 border border-red-700/50 px-4 py-3 mb-4 text-xs text-red-300 space-y-2">
          <p class="font-medium text-red-200">Could not load eBay account data</p>
          <p class="break-all font-mono">{{ ebayConfigError }}</p>
          <template v-if="ebayConfigError.includes('not eligible for Business Policy') || ebayConfigError.includes('bizpolicies')">
            <p class="text-yellow-300 font-medium">Business Policies are not enabled on this eBay account.</p>
            <p>
              eBay's Inventory API requires Business Policies to publish listings.
              Enable them at
              <a href="https://www.bizpolicies.ebay.com/pa/bizpolicies/PolicySelection"
                 target="_blank" rel="noopener"
                 class="underline text-yellow-200 hover:text-white">bizpolicies.ebay.com</a>,
              create at least one shipping policy, one return policy, and one payment policy,
              then come back here and set your defaults.
            </p>
          </template>
          <template v-else>
            <p>
              If your token recently expired, try
              <strong>disconnecting and reconnecting</strong> your eBay account via OAuth.
            </p>
          </template>
        </div>

        <div class="space-y-4">
          <!-- Merchant location -->
          <div>
            <div class="flex items-center justify-between mb-1">
              <label class="text-xs font-medium text-gray-300">Shipping location</label>
              <button
                v-if="!showCreateLocation"
                @click="showCreateLocation = true"
                class="text-xs text-brand-400 hover:text-brand-300 underline underline-offset-2"
              >+ Create new location</button>
            </div>
            <p class="text-xs text-gray-500 mb-1.5">
              Tells eBay where items ship from. Required before any listing can be published.
            </p>
            <select v-model="ebayDefaultsForm.merchantLocationKey" class="input w-full text-sm"
              @focus="loadEbayConfig">
              <option value="">
                {{ ebayConfigLoading ? 'Loading…' : (ebayConfig?.locations?.length ? '— Select location —' : 'No locations found — create one below') }}
              </option>
              <option v-for="loc in ebayConfig?.locations || []" :key="loc.key" :value="loc.key">
                {{ loc.name || loc.key }}{{ loc.status === 'DISABLED' ? ' (disabled)' : '' }}
              </option>
            </select>

            <!-- Inline create-location form -->
            <div v-if="showCreateLocation" class="mt-3 rounded-lg bg-gray-800/60 border border-gray-700 p-3 space-y-2">
              <p class="text-xs font-medium text-gray-300">Create a new shipping location</p>
              <div class="grid grid-cols-2 gap-2">
                <div>
                  <label class="text-xs text-gray-500 block mb-0.5">Location key <span class="text-gray-600">(e.g. MAIN)</span></label>
                  <input
                    v-model="createLocationForm.key"
                    type="text"
                    placeholder="MAIN"
                    maxlength="36"
                    class="input w-full text-sm font-mono"
                  />
                </div>
                <div>
                  <label class="text-xs text-gray-500 block mb-0.5">Display name</label>
                  <input
                    v-model="createLocationForm.name"
                    type="text"
                    placeholder="Main Warehouse"
                    class="input w-full text-sm"
                  />
                </div>
              </div>
              <div>
                <label class="text-xs text-gray-500 block mb-0.5">Street address</label>
                <input
                  v-model="createLocationForm.addressLine1"
                  type="text"
                  placeholder="123 Main St"
                  class="input w-full text-sm"
                />
              </div>
              <div class="grid grid-cols-3 gap-2">
                <div class="col-span-1">
                  <label class="text-xs text-gray-500 block mb-0.5">City</label>
                  <input v-model="createLocationForm.city" type="text" placeholder="Chicago" class="input w-full text-sm" />
                </div>
                <div>
                  <label class="text-xs text-gray-500 block mb-0.5">State</label>
                  <input v-model="createLocationForm.state" type="text" placeholder="IL" maxlength="2" class="input w-full text-sm" />
                </div>
                <div>
                  <label class="text-xs text-gray-500 block mb-0.5">ZIP</label>
                  <input v-model="createLocationForm.postalCode" type="text" placeholder="60601" class="input w-full text-sm" />
                </div>
              </div>
              <p v-if="createLocationError" class="text-xs text-red-400">{{ createLocationError }}</p>
              <div class="flex gap-2 justify-end pt-1">
                <button @click="showCreateLocation = false; createLocationError = ''" class="btn-secondary px-3 py-1 text-xs">Cancel</button>
                <button @click="createEbayLocation" :disabled="creatingLocation" class="btn-primary px-3 py-1 text-xs">
                  {{ creatingLocation ? 'Creating…' : 'Create location' }}
                </button>
              </div>
            </div>
          </div>

          <!-- Fulfillment policy -->
          <div>
            <label class="text-xs font-medium text-gray-300 block mb-1">Fulfillment (shipping) policy</label>
            <p class="text-xs text-gray-500 mb-1.5">
              A shipping policy from eBay Seller Hub (Account → Policies). Defines delivery
              timeframes and carrier options.
            </p>
            <select v-model="ebayDefaultsForm.fulfillmentPolicyId" class="input w-full text-sm"
              @focus="loadEbayConfig">
              <option value="">
                {{ ebayConfigLoading ? 'Loading…' : (ebayConfig?.fulfillmentPolicies?.length ? '— Select policy —' : 'No policies found') }}
              </option>
              <option v-for="p in ebayConfig?.fulfillmentPolicies || []" :key="p.id" :value="p.id">
                {{ p.name }}
              </option>
            </select>
          </div>

          <!-- Return policy -->
          <div>
            <label class="text-xs font-medium text-gray-300 block mb-1">Return policy</label>
            <p class="text-xs text-gray-500 mb-1.5">
              A return policy from eBay Seller Hub (Account → Policies). Defines your return window
              and who pays for return shipping.
            </p>
            <select v-model="ebayDefaultsForm.returnPolicyId" class="input w-full text-sm"
              @focus="loadEbayConfig">
              <option value="">
                {{ ebayConfigLoading ? 'Loading…' : (ebayConfig?.returnPolicies?.length ? '— Select policy —' : 'No policies found') }}
              </option>
              <option v-for="p in ebayConfig?.returnPolicies || []" :key="p.id" :value="p.id">
                {{ p.name }}
              </option>
            </select>
          </div>

          <!-- Payment policy -->
          <div>
            <label class="text-xs font-medium text-gray-300">Payment policy</label>
            <p class="text-xs text-gray-500 mb-1.5">
              Required. eBay rejects an offer published without one.
            </p>
            <select v-model="ebayDefaultsForm.paymentPolicyId" class="input w-full text-sm"
              @focus="loadEbayConfig">
              <option value="">
                {{ ebayConfigLoading ? 'Loading…' : (ebayConfig?.paymentPolicies?.length ? '— Select policy —' : 'No policies found') }}
              </option>
              <option v-for="p in ebayConfig?.paymentPolicies || []" :key="p.id" :value="p.id">
                {{ p.name }}
              </option>
            </select>
          </div>
        </div>

        <div class="mt-6 flex gap-3 justify-end">
          <button @click="editingEbayDefaults = null" class="btn-secondary px-4 py-2 text-sm">Cancel</button>
          <button @click="saveEbayDefaults" :disabled="savingEbayDefaults" class="btn-primary px-4 py-2 text-sm">
            {{ savingEbayDefaults ? 'Saving…' : 'Save' }}
          </button>
        </div>
      </div>
    </div>

    <!-- ── Variant title template modal ──────────────────────────────────── -->
    <div v-if="editingTitleTemplates" class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div class="card w-full max-w-2xl p-6">
        <h2 class="text-base font-semibold text-white mb-1">Variant Listing Titles</h2>
        <p class="text-xs text-gray-500 mb-4">
          Each Shopify variant becomes its own listing, and needs a name that identifies it on its
          own. Use <span class="font-mono text-gray-400">{product}</span> and
          <span class="font-mono text-gray-400">{variant}</span>.
        </p>

        <div class="rounded-lg bg-gray-800/60 border border-gray-700/50 px-3 py-2 mb-4 text-xs text-gray-400 space-y-1">
          <p><span class="font-mono text-gray-300">{variant}</span> &rarr; Peterson 4-Pin Square (1970–1973)</p>
          <p><span class="font-mono text-gray-300">{product} - {variant}</span> &rarr; Chicago Electric Piano Cream T-Shirt - S</p>
          <p class="text-gray-600 pt-0.5">
            Products with no options keep their own title regardless — Shopify's "Default Title"
            placeholder is never a real name.
          </p>
        </div>

        <div class="max-h-72 overflow-y-auto space-y-2 pr-1">
          <div v-for="(row, i) in titleTemplateRows" :key="i" class="flex items-center gap-2">
            <input v-model="row.productType" class="input flex-1 text-sm" placeholder="Shopify product type" />
            <span class="text-gray-600 text-xs shrink-0">&rarr;</span>
            <input v-model="row.template" class="input flex-1 text-sm font-mono" placeholder="{product} - {variant}" />
            <button
              @click="titleTemplateRows.splice(i, 1)"
              class="text-xs text-gray-600 hover:text-red-400 shrink-0 px-1"
              title="Remove"
            >&times;</button>
          </div>
          <p v-if="!titleTemplateRows.length" class="text-xs text-gray-600 italic py-2">
            No product types mapped — everything uses the fallback below.
          </p>
        </div>

        <button
          @click="titleTemplateRows.push({ productType: '', template: '{product} - {variant}' })"
          class="mt-2 text-xs text-brand-400 hover:text-brand-300 underline underline-offset-2"
        >+ Add product type</button>

        <div class="mt-5 border-t border-gray-800 pt-4">
          <label class="text-xs font-medium text-gray-300">Everything else</label>
          <p class="text-xs text-gray-500 mb-1.5">
            Applied to any product type not listed above. Leave blank for
            <span class="font-mono">{variant}</span>.
          </p>
          <input v-model="titleTemplateDefault" class="input w-full text-sm font-mono" placeholder="{variant}" />
        </div>

        <p class="mt-4 text-xs text-gray-600">
          Titles are written when products sync, so existing rows keep their current names until
          the next Sync Products.
        </p>

        <div class="mt-5 flex gap-3 justify-end">
          <button @click="editingTitleTemplates = null" class="btn-secondary px-4 py-2 text-sm">Cancel</button>
          <button @click="saveTitleTemplates" :disabled="savingTitleTemplates" class="btn-primary px-4 py-2 text-sm">
            {{ savingTitleTemplates ? 'Saving…' : 'Save' }}
          </button>
        </div>
      </div>
    </div>

    <!-- ── Reverb product type mapping modal ─────────────────────────────── -->
    <div v-if="editingReverbCategories" class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div class="card w-full max-w-2xl p-6">
        <h2 class="text-base font-semibold text-white mb-1">Reverb Product Types</h2>
        <p class="text-xs text-gray-500 mb-5">
          Reverb calls its categories &ldquo;product types&rdquo; and will not publish a listing without one.
          Map each Shopify product type to the Reverb category it should list under. Any listing can still
          override this individually.
        </p>

        <div v-if="reverbConfigError" class="rounded-lg bg-red-900/30 border border-red-700/50 px-4 py-3 mb-4 text-xs text-red-300 space-y-2">
          <p class="font-medium text-red-200">Could not load Reverb categories</p>
          <p class="break-all font-mono">{{ reverbConfigError }}</p>
          <p>Check that the Reverb account's token is still valid, then reopen this dialog.</p>
        </div>

        <div class="max-h-80 overflow-y-auto space-y-2 pr-1">
          <div
            v-for="(row, i) in reverbCategoryRows"
            :key="i"
            class="flex items-center gap-2"
          >
            <input
              v-model="row.productType"
              class="input flex-1 text-sm"
              placeholder="Shopify product type"
            />
            <span class="text-gray-600 text-xs shrink-0">&rarr;</span>
            <select v-model="row.category" class="input flex-1 text-sm">
              <option value="">
                {{ reverbConfigLoading ? 'Loading…' : (reverbConfig?.categories?.length ? '— Select category —' : 'No categories found') }}
              </option>
              <option v-for="c in reverbConfig?.categories || []" :key="c.uuid" :value="c.name">
                {{ c.name }}
              </option>
            </select>
            <button
              @click="reverbCategoryRows.splice(i, 1)"
              class="text-xs text-gray-600 hover:text-red-400 shrink-0 px-1"
              title="Remove this mapping"
            >&times;</button>
          </div>

          <p v-if="!reverbCategoryRows.length" class="text-xs text-gray-600 italic py-2">
            No mappings yet.
          </p>
        </div>

        <button
          @click="reverbCategoryRows.push({ productType: '', category: '' })"
          class="mt-2 text-xs text-brand-400 hover:text-brand-300 underline underline-offset-2"
        >+ Add mapping</button>

        <div class="mt-5 border-t border-gray-800 pt-4">
          <label class="text-xs font-medium text-gray-300">Fallback category</label>
          <p class="text-xs text-gray-500 mb-1.5">
            Used for any product type not listed above. Leave blank to make an unmapped
            product type fail loudly instead of publishing under the wrong category.
          </p>
          <select v-model="reverbDefaultCategory" class="input w-full text-sm">
            <option value="">— None —</option>
            <option v-for="c in reverbConfig?.categories || []" :key="c.uuid" :value="c.name">
              {{ c.name }}
            </option>
          </select>
        </div>

        <div class="mt-6 flex gap-3 justify-end">
          <button @click="editingReverbCategories = null" class="btn-secondary px-4 py-2 text-sm">Cancel</button>
          <button @click="saveReverbCategories" :disabled="savingReverbCategories" class="btn-primary px-4 py-2 text-sm">
            {{ savingReverbCategories ? 'Saving…' : 'Save' }}
          </button>
        </div>
      </div>
    </div>

    <!-- ── Assign Pricing Profile modal ──────────────────────────────────── -->
    <div v-if="assigningAccount" class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div class="card w-full max-w-sm p-6">
        <h2 class="text-base font-semibold text-white mb-1">Assign Pricing Profile</h2>
        <p class="text-xs text-gray-500 mb-4">{{ assigningAccount.displayName }}</p>

        <div class="space-y-2">
          <div
            v-for="profile in activeProfiles"
            :key="profile.id"
            @click="assignProfile(profile.id)"
            class="flex items-center justify-between rounded-lg border border-gray-700 px-4 py-3 cursor-pointer hover:border-brand-500 transition-colors"
            :class="assigningAccount.pricingProfileId === profile.id ? 'border-brand-500 bg-brand-900/20' : ''"
          >
            <div>
              <p class="text-sm text-white font-medium">{{ profile.name }}</p>
              <p class="text-xs text-gray-400">{{ formatAdjustment(profile.adjustmentPercent) }}</p>
            </div>
            <span v-if="assigningAccount.pricingProfileId === profile.id" class="text-brand-400 text-xs">Current</span>
          </div>
          <p v-if="activeProfiles.length === 0" class="text-xs text-gray-500 text-center py-4">
            No active pricing profiles. Create one in the section below.
          </p>
        </div>

        <div class="mt-6 flex justify-end">
          <button @click="assigningAccount = null" class="btn-secondary px-4 py-2 text-sm">Close</button>
        </div>
      </div>
    </div>

    <!-- ── Connect Gear Exchange modal ───────────────────────────────────── -->
    <div v-if="showConnectModal === 'gearExchange'" class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div class="card w-full max-w-md p-6">
        <h2 class="text-base font-semibold text-white mb-4">Connect Gear Exchange Account</h2>

        <p class="text-sm text-gray-400 mb-4">
          Generate a token on Gear Exchange under
          <a href="https://www.sweetwater.com/used/account/listings/api-settings" target="_blank" rel="noopener" class="text-brand-400 hover:underline">
            Sold Items → API Settings
          </a>. Give it the read and write permissions for listings and orders, plus
          <span class="font-mono text-gray-300">write_user</span> if you want gearline to register webhooks for you.
        </p>

        <div class="space-y-4">
          <div>
            <label class="block text-xs font-medium text-gray-400 mb-1">Display name</label>
            <!-- autocomplete off + a non-login field name: a text box followed by a
                 password box reads as a login form, and Chrome autofilled the
                 Sweetwater username and password into it. -->
            <input v-model="gxDisplayName" type="text" name="gx-display-name" autocomplete="off" data-1p-ignore data-lpignore="true" placeholder="Gear Exchange" class="w-full rounded-lg bg-gray-800 border border-gray-700 focus:border-brand-500 px-3 py-2 text-sm text-white placeholder-gray-600 outline-none" />
          </div>
          <div>
            <label class="block text-xs font-medium text-gray-400 mb-1">API token (not your Sweetwater password)</label>
            <input
              v-model="gxToken"
              type="password"
              name="gx-api-token"
              autocomplete="new-password"
              data-1p-ignore
              data-lpignore="true"
              placeholder="••••••••••••••••"
              class="w-full rounded-lg bg-gray-800 border border-gray-700 focus:border-brand-500 px-3 py-2 text-sm text-white placeholder-gray-600 outline-none font-mono"
              @keydown.enter="connectGearExchange"
            />
          </div>
          <p v-if="gxError" class="text-xs text-red-400">{{ gxError }}</p>
        </div>

        <div class="mt-6 flex gap-3 justify-end">
          <button @click="closeConnectModal" class="btn-secondary px-4 py-2 text-sm">Cancel</button>
          <button @click="connectGearExchange" :disabled="connecting" class="btn-primary px-4 py-2 text-sm">
            {{ connecting ? 'Checking…' : 'Connect' }}
          </button>
        </div>
      </div>
    </div>

    <!-- ── Gear Exchange settings modal ──────────────────────────────────── -->
    <div v-if="editingGx" class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div class="card w-full max-w-2xl p-6 max-h-[90vh] overflow-auto">
        <h2 class="text-base font-semibold text-white mb-1">Gear Exchange Listing Defaults</h2>
        <p class="text-xs text-gray-500 mb-4">
          Applied to every Gear Exchange listing unless the listing overrides them. Shipping cost and return
          window are required — Gear Exchange will not publish without them.
        </p>

        <div v-if="gxConfigError" class="rounded-lg bg-red-900/30 border border-red-700/50 px-4 py-3 mb-4 text-xs text-red-300 space-y-2">
          <p class="font-medium text-red-200">Could not load Gear Exchange options</p>
          <p class="break-all font-mono">{{ gxConfigError }}</p>
          <p>Check that the token is valid and has read_listings, then reopen this dialog.</p>
        </div>

        <p class="text-xs font-medium text-gray-400 mb-2">Categories by Shopify product type</p>
        <div class="space-y-2 mb-2">
          <div v-for="(row, i) in gxCategoryRows" :key="i" class="flex items-center gap-2">
            <input v-model="row.productType" placeholder="Shopify product type" class="input w-1/3 text-sm" />
            <span class="text-gray-600">&rarr;</span>
            <select v-model="row.category" class="input flex-1 text-sm">
              <option value="">{{ gxConfigLoading ? 'Loading…' : '— Select category —' }}</option>
              <option v-for="c in gxConfig?.categories || []" :key="c.id" :value="c.id">{{ c.name }}</option>
            </select>
            <button @click="gxCategoryRows.splice(i, 1)" class="text-xs text-red-500 hover:text-red-400">Remove</button>
          </div>
        </div>
        <button @click="gxCategoryRows.push({ productType: '', category: '' })" class="text-xs text-gray-500 hover:text-gray-300 underline underline-offset-2 mb-4">
          + Add mapping
        </button>

        <div class="grid grid-cols-2 gap-3">
          <div class="col-span-2">
            <p class="text-xs font-medium text-gray-400 mb-1">Conditions</p>
            <p class="text-xs text-gray-600 mb-2">
              How gearline's conditions become Gear Exchange grades. Leave a row on Default to keep the built-in
              choice. Gear Exchange's Mint means original packaging and protective film, so you may want items
              Reverb lists as Mint (like Open Box) to go out as Excellent here. A single listing can still
              override this on the product page.
            </p>
            <div class="grid grid-cols-2 gap-x-4 gap-y-1.5">
              <div v-for="row in gxConditionRows" :key="row.condition" class="flex items-center gap-2">
                <span class="w-24 shrink-0 text-xs text-gray-400">{{ row.condition }}</span>
                <select v-model="row.gx" class="input flex-1 py-1 text-xs">
                  <option value="">Default — {{ row.fallback }}</option>
                  <option v-for="c in gxConfig?.conditions || []" :key="c.id" :value="String(c.id)">{{ c.name }}</option>
                </select>
              </div>
            </div>
          </div>
          <div class="col-span-2">
            <label class="block text-xs font-medium text-gray-400 mb-1">Fallback category</label>
            <select v-model="gxForm.gxDefaultCategory" class="input w-full text-sm">
              <option value="">None — unmapped types fail to publish</option>
              <option v-for="c in gxConfig?.categories || []" :key="c.id" :value="c.id">{{ c.name }}</option>
            </select>
          </div>
          <div>
            <label class="block text-xs font-medium text-gray-400 mb-1">Shipping cost (USD) *</label>
            <input v-model="gxForm.gxShippingCost" type="number" step="0.01" min="0" class="input w-full text-sm" />
          </div>
          <div>
            <label class="block text-xs font-medium text-gray-400 mb-1">Return window *</label>
            <select v-if="(gxConfig?.returnPolicies || []).length" v-model="gxForm.gxReturnPolicyDays" class="input w-full text-sm">
              <option value="">— Select —</option>
              <option v-for="r in gxConfig.returnPolicies" :key="r.id" :value="r.id">{{ r.name }}</option>
            </select>
            <input v-else v-model="gxForm.gxReturnPolicyDays" type="number" min="0" placeholder="days" class="input w-full text-sm" />
          </div>
          <div>
            <label class="block text-xs font-medium text-gray-400 mb-1">Payout method</label>
            <select v-model="gxForm.gxPayoutMethod" class="input w-full text-sm">
              <option value="">Gear Exchange default</option>
              <option v-for="o in gxConfig?.payoutOptions || []" :key="o.id" :value="o.id">{{ o.name }}</option>
            </select>
          </div>
          <div>
            <label class="block text-xs font-medium text-gray-400 mb-1">Accept offers</label>
            <select v-model="gxForm.gxAcceptsOffers" class="input w-full text-sm">
              <option value="false">No</option>
              <option value="true">Yes</option>
            </select>
          </div>
          <div>
            <label class="block text-xs font-medium text-gray-400 mb-1">Include in GX sale events</label>
            <select v-model="gxForm.gxOptedInToSales" class="input w-full text-sm">
              <option value="false">No</option>
              <option value="true">Yes</option>
            </select>
          </div>
          <div>
            <label class="block text-xs font-medium text-gray-400 mb-1">Local pickup</label>
            <select v-model="gxForm.gxLocalPickup" class="input w-full text-sm">
              <option value="false">No</option>
              <option value="true">Yes</option>
            </select>
          </div>
          <div>
            <label class="block text-xs font-medium text-gray-400 mb-1">On publish</label>
            <select v-model="gxForm.gxPublishImmediately" class="input w-full text-sm">
              <option value="true">Go live immediately</option>
              <option value="false">Leave as a draft on Gear Exchange</option>
            </select>
          </div>
        </div>

        <p v-if="gxSaveError" class="mt-3 text-xs text-red-400">{{ gxSaveError }}</p>

        <div class="mt-6 flex gap-3 justify-end">
          <button @click="editingGx = null" class="btn-secondary px-4 py-2 text-sm">Cancel</button>
          <button @click="saveGxSettings" :disabled="savingGx" class="btn-primary px-4 py-2 text-sm">
            {{ savingGx ? 'Saving…' : 'Save' }}
          </button>
        </div>
      </div>
    </div>

    <!-- ── Excluded product types modal ──────────────────────────────────── -->
    <div v-if="editingExcludedTypes" class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div class="card w-full max-w-md p-6">
        <h2 class="text-base font-semibold text-white mb-1">Never list these product types</h2>
        <p class="text-xs text-gray-500 mb-4">
          Shopify product types that should never go to {{ editingExcludedTypes.displayName }} — for example
          T-Shirt on Gear Exchange, which does not allow clothing. One per line; matching ignores case.
          Existing review-queue listings of these types are removed the next time the product syncs.
        </p>
        <textarea v-model="excludedTypesText" rows="6" class="input w-full text-sm font-mono" placeholder="T-Shirt"></textarea>
        <div v-if="excludedTypesCatalogue.length" class="mt-2 flex flex-wrap gap-1">
          <span class="text-xs text-gray-600 mr-1">In your catalogue:</span>
          <button
            v-for="t in excludedTypesCatalogue"
            :key="t"
            @click="addExcludedType(t)"
            class="rounded px-1.5 py-0.5 text-xs bg-gray-800 text-gray-400 hover:text-gray-200"
          >+ {{ t }}</button>
        </div>
        <div class="mt-6 flex gap-3 justify-end">
          <button @click="editingExcludedTypes = null" class="btn-secondary px-4 py-2 text-sm">Cancel</button>
          <button @click="saveExcludedTypes" :disabled="savingExcludedTypes" class="btn-primary px-4 py-2 text-sm">
            {{ savingExcludedTypes ? 'Saving…' : 'Save' }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import { useRoute } from 'vue-router'
import api from '@/lib/api'
import { confirmDialog, errorMessage, notify } from '@/lib/feedback'
import { marketplaceName } from '@/lib/display'

const route = useRoute()

// ── Accounts ────────────────────────────────────────────────────────────────
const accounts = ref([])
const loading = ref(true)
const checking = ref({})
const syncing = ref({})
const showConnectModal = ref(null) // 'shopify' | 'reverb' | 'gearExchange' | null

// ── Connect menu ─────────────────────────────────────────────────────────────
const connectMenuOpen = ref(false)
const connectMenuEl = ref(null)
const connectedTypes = computed(() => new Set(accounts.value.map((a) => a.marketplaceType)))
const connectOptions = [
  { key: 'shopify', type: 'SHOPIFY', label: 'Shopify', action: () => { showConnectModal.value = 'shopify' } },
  { key: 'ebay', type: 'EBAY', label: 'eBay', action: () => connectEbay() },
  { key: 'reverb', type: 'REVERB', label: 'Reverb', action: () => { showConnectModal.value = 'reverb' } },
  { key: 'gx', type: 'GEAR_EXCHANGE', label: 'Gear Exchange', action: () => { showConnectModal.value = 'gearExchange' } },
]
function closeConnectMenu(e) {
  if (connectMenuOpen.value && connectMenuEl.value && !connectMenuEl.value.contains(e.target)) connectMenuOpen.value = false
}
onMounted(() => document.addEventListener('mousedown', closeConnectMenu))
onBeforeUnmount(() => document.removeEventListener('mousedown', closeConnectMenu))

// Shopify fields
const shopDomain = ref('')
const domainError = ref('')

// Reverb fields
const reverbDisplayName = ref('')
const reverbToken = ref('')
const reverbError = ref('')

// Gear Exchange fields
const gxDisplayName = ref('')
const gxToken = ref('')
const gxError = ref('')

const connecting = ref(false)

// Surface results from OAuth redirects
const shopifyConnected = ref(route.query.shopify_connected || null)
const ebayConnected = ref(route.query.ebay_connected || null)
const connectionError = ref(route.query.error || null)

// ── Pricing Profiles ─────────────────────────────────────────────────────────
const profiles = ref([])
const profilesLoading = ref(true)
const showProfileForm = ref(false)
const editingProfile = ref(null) // profile being edited, or null for new
const savingProfile = ref(false)
const profileError = ref('')
const profileForm = ref({ name: '', adjustmentPercent: 0, active: true })

// Assign profile
const assigningAccount = ref(null)

// Excluded tags editor
const editingTagsAccount = ref(null)
const tagEditorTags = ref([])
const tagInput = ref('')
const savingTags = ref(false)

// Special-order tags editor
const editingSpecialAccount = ref(null)
const specialEditorTags = ref([])
const specialInput = ref('')
const savingSpecial = ref(false)

// Description suffix editor
const editingSuffixAccount = ref(null)
const suffixEditorText = ref('')
const savingSuffix = ref(false)

const activeProfiles = computed(() => profiles.value.filter(p => p.active))

// ── Load ─────────────────────────────────────────────────────────────────────
async function load() {
  loading.value = true
  try {
    const res = await api.get('/marketplace/accounts')
    accounts.value = res.data
  } catch (e) {
    notify.error(errorMessage(e, 'Could not load marketplace accounts.'))
  } finally { loading.value = false }
}

async function loadProfiles() {
  profilesLoading.value = true
  try {
    const res = await api.get('/pricing-profiles')
    profiles.value = res.data
  } catch (e) {
    notify.error(errorMessage(e, 'Could not load pricing profiles.'))
  } finally { profilesLoading.value = false }
}

// ── Account actions ───────────────────────────────────────────────────────────
async function healthCheck(id) {
  checking.value[id] = true
  try {
    await api.post(`/marketplace/accounts/${id}/health-check`)
    load()
  } finally { checking.value[id] = false }
}

async function toggleActive(account) {
  await api.patch(`/marketplace/accounts/${account.id}/toggle`, null, { params: { active: !account.active } })
  load()
}

// ── Photo push ──────────────────────────────────────────────────────────────
// Brings live listings in line with the photos each product would publish now
// (services/listing-photos.ts). Mainly for Reverb, which never re-reads photos
// on an ordinary update.
const pushingPhotos = ref({})
const photoPushResult = ref({})

async function pushPhotos(account) {
  const type = account.marketplaceType
  const name = marketplaceName(type)
  const ok = await confirmDialog({
    title: `Replace the photos on every live ${name} listing?`,
    message:
      `Each listing gets the photos gearline would publish today. Photos added by hand on ${name} are removed. ` +
      'Listings that already match are left alone.',
    confirmLabel: 'Push photos',
  })
  if (!ok) return
  pushingPhotos.value[type] = true
  try {
    const res = await api.post('/listings/push-photos', { marketplaceType: type })
    photoPushResult.value[type] = `Queued ${res.data.queued}`
    notify.success(`Queued photo updates for ${res.data.queued} ${name} listing${res.data.queued === 1 ? '' : 's'}`)
  } catch (e) {
    photoPushResult.value[type] = 'Push failed'
    notify.error(errorMessage(e, `Photo push to ${name} failed.`))
  } finally {
    pushingPhotos.value[type] = false
    setTimeout(() => { photoPushResult.value[type] = '' }, 6000)
  }
}

async function syncProducts(account) {
  syncing.value[account.id] = true
  try {
    await api.post(`/marketplace/accounts/${account.id}/sync-products`)
    // Sync runs in the background — poll for new products by reloading after a short delay
    setTimeout(() => load(), 3000)
    notify.info('Product sync started — products update in the background.')
  } catch (e) {
    notify.error(errorMessage(e, 'Product sync failed to start.'))
  } finally {
    // Keep the button disabled for a few seconds so the user knows it fired
    setTimeout(() => { syncing.value[account.id] = false }, 5000)
  }
}

function connectShopify() {
  domainError.value = ''
  const raw = shopDomain.value.trim()
  if (!raw) {
    domainError.value = 'Please enter your store name.'
    return
  }
  const domain = raw.endsWith('.myshopify.com') ? raw : raw + '.myshopify.com'
  const domainPattern = /^[a-zA-Z0-9][a-zA-Z0-9\-]*\.myshopify\.com$/
  if (!domainPattern.test(domain)) {
    domainError.value = 'Invalid store name. Use letters, numbers, and hyphens only.'
    return
  }
  connecting.value = true
  const installUrl = `${import.meta.env.VITE_API_BASE_URL || ''}/api/v1/marketplace/shopify/oauth/install?shop=${encodeURIComponent(domain)}`
  window.location.href = installUrl
}

function connectEbay() {
  const installUrl = `${import.meta.env.VITE_API_BASE_URL || ''}/api/v1/marketplace/ebay/oauth/install`
  window.location.href = installUrl
}

async function connectReverb() {
  reverbError.value = ''
  const name = reverbDisplayName.value.trim()
  const token = reverbToken.value.trim()
  if (!name) { reverbError.value = 'Please enter a display name.'; return }
  if (!token) { reverbError.value = 'Please enter your Personal Access Token.'; return }
  connecting.value = true
  try {
    await api.post('/marketplace/accounts', {
      marketplaceType: 'REVERB',
      displayName: name,
      credentials: { access_token: token }
    })
    closeConnectModal()
    load()
  } catch (e) {
    reverbError.value = e.response?.data?.message || 'Failed to save account. Please try again.'
  } finally {
    connecting.value = false
  }
}

/**
 * Creates the account, then runs a health check straight away so a mistyped or
 * under-scoped token shows up here rather than on the first failed publish.
 */
async function connectGearExchange() {
  gxError.value = ''
  const name = gxDisplayName.value.trim() || 'Gear Exchange'
  const token = gxToken.value.trim()
  if (!token) { gxError.value = 'Please paste your Gear Exchange API token.'; return }
  connecting.value = true
  try {
    const res = await api.post('/marketplace/accounts', {
      marketplaceType: 'GEAR_EXCHANGE',
      displayName: name,
      credentials: { access_token: token },
    })
    const health = await api.post(`/marketplace/accounts/${res.data.id}/health-check`)
    if (!health.data?.healthy) {
      gxError.value = `Account saved, but Gear Exchange rejected the token: ${health.data?.message || 'unknown error'}`
      load()
      return
    }
    closeConnectModal()
    load()
  } catch (e) {
    gxError.value = e.response?.data?.message || e.response?.data?.detail || 'Failed to save account. Please try again.'
  } finally {
    connecting.value = false
  }
}

function closeConnectModal() {
  gxDisplayName.value = ''
  gxToken.value = ''
  gxError.value = ''
  showConnectModal.value = null
  shopDomain.value = ''
  domainError.value = ''
  reverbDisplayName.value = ''
  reverbToken.value = ''
  reverbError.value = ''
  connecting.value = false
}

// ── Pricing profile actions ───────────────────────────────────────────────────
function editProfile(profile) {
  editingProfile.value = profile
  profileForm.value = { name: profile.name, adjustmentPercent: profile.adjustmentPercent, active: profile.active }
  showProfileForm.value = true
}

function closeProfileForm() {
  showProfileForm.value = false
  editingProfile.value = null
  profileForm.value = { name: '', adjustmentPercent: 0, active: true }
  profileError.value = ''
}

async function saveProfile() {
  profileError.value = ''
  const { name, adjustmentPercent, active } = profileForm.value
  if (!name.trim()) { profileError.value = 'Name is required.'; return }
  savingProfile.value = true
  try {
    if (editingProfile.value) {
      await api.put(`/pricing-profiles/${editingProfile.value.id}`, { name, adjustmentPercent, active })
    } else {
      await api.post('/pricing-profiles', { name, adjustmentPercent })
    }
    closeProfileForm()
    loadProfiles()
  } catch (e) {
    profileError.value = e.response?.data?.message || 'Failed to save profile.'
  } finally {
    savingProfile.value = false
  }
}

async function deleteProfile(id) {
  if (!(await confirmDialog({
    title: 'Delete this pricing profile?',
    message: 'Any accounts using it will no longer have a pricing adjustment applied.',
    confirmLabel: 'Delete',
    danger: true,
  }))) return
  try {
    await api.delete(`/pricing-profiles/${id}`)
    loadProfiles()
  } catch (e) {
    notify.error(errorMessage(e, 'Could not delete the pricing profile.'))
  }
}

function openAssignProfile(account) {
  assigningAccount.value = account
}

async function assignProfile(profileId) {
  await api.patch(`/marketplace/accounts/${assigningAccount.value.id}/pricing-profile`, { pricingProfileId: profileId })
  assigningAccount.value = null
  load()
}

async function clearProfile(account) {
  await api.patch(`/marketplace/accounts/${account.id}/pricing-profile`, { pricingProfileId: null })
  load()
}

// ── Excluded tags ─────────────────────────────────────────────────────────────
function openTagEditor(account) {
  editingTagsAccount.value = account
  tagEditorTags.value = [...(account.excludedTags || [])]
  tagInput.value = ''
}

function addTag() {
  const tag = tagInput.value.trim().toLowerCase().replace(/,/g, '')
  if (tag && !tagEditorTags.value.includes(tag)) {
    tagEditorTags.value.push(tag)
  }
  tagInput.value = ''
}

function removeTag(tag) {
  tagEditorTags.value = tagEditorTags.value.filter(t => t !== tag)
}

async function saveTags() {
  savingTags.value = true
  try {
    await api.patch(`/marketplace/accounts/${editingTagsAccount.value.id}/settings`, {
      excludedTags: tagEditorTags.value
    })
    editingTagsAccount.value = null
    load()
  } finally {
    savingTags.value = false
  }
}

// ── Special-order tags ────────────────────────────────────────────────────────
function openSpecialEditor(account) {
  editingSpecialAccount.value = account
  specialEditorTags.value = [...(account.specialOrderTags || [])]
  specialInput.value = ''
}

function addSpecialTag() {
  const tag = specialInput.value.trim().toLowerCase().replace(/,/g, '')
  if (tag && !specialEditorTags.value.includes(tag)) {
    specialEditorTags.value.push(tag)
  }
  specialInput.value = ''
}

function removeSpecialTag(tag) {
  specialEditorTags.value = specialEditorTags.value.filter(t => t !== tag)
}

async function saveSpecialTags() {
  savingSpecial.value = true
  try {
    await api.patch(`/marketplace/accounts/${editingSpecialAccount.value.id}/settings`, {
      specialOrderTags: specialEditorTags.value
    })
    editingSpecialAccount.value = null
    load()
  } finally {
    savingSpecial.value = false
  }
}

// ── Description suffix ────────────────────────────────────────────────────────
function openSuffixEditor(account) {
  editingSuffixAccount.value = account
  suffixEditorText.value = account.descriptionSuffix || ''
}

async function saveSuffix() {
  savingSuffix.value = true
  try {
    await api.patch(`/marketplace/accounts/${editingSuffixAccount.value.id}/settings`, {
      descriptionSuffix: suffixEditorText.value
    })
    editingSuffixAccount.value = null
    load()
  } finally {
    savingSuffix.value = false
  }
}

// ── eBay account defaults ─────────────────────────────────────────────────────
const editingEbayDefaults = ref(null)
const savingEbayDefaults = ref(false)
const ebayConfig = ref(null)        // { locations, fulfillmentPolicies, returnPolicies }
const ebayConfigLoading = ref(false)
const ebayConfigError = ref(null)   // string | null — shown in modal if config fetch fails
const ebayDefaultsForm = ref({ merchantLocationKey: '', fulfillmentPolicyId: '', returnPolicyId: '', paymentPolicyId: '' })

// Create-location inline form
const showCreateLocation = ref(false)
const creatingLocation = ref(false)
const createLocationError = ref('')
const createLocationForm = ref({ key: '', name: '', addressLine1: '', city: '', state: '', postalCode: '' })

function openEbayDefaults(account) {
  editingEbayDefaults.value = account
  ebayConfig.value = null
  ebayConfigError.value = null
  showCreateLocation.value = false
  createLocationError.value = ''
  createLocationForm.value = { key: '', name: '', addressLine1: '', city: '', state: '', postalCode: '' }
  ebayDefaultsForm.value = {
    merchantLocationKey: account.ebayMerchantLocationKey || '',
    fulfillmentPolicyId: account.ebayFulfillmentPolicyId || '',
    returnPolicyId:      account.ebayReturnPolicyId || '',
    paymentPolicyId:     account.ebayPaymentPolicyId || '',
  }
  loadEbayConfig()
}

async function loadEbayConfig() {
  if (ebayConfig.value || ebayConfigLoading.value || !editingEbayDefaults.value) return
  ebayConfigLoading.value = true
  ebayConfigError.value = null
  try {
    const res = await api.get(`/marketplace/accounts/${editingEbayDefaults.value.id}/ebay/config`)
    // Backend returns 502 with { error: "..." } when eBay rejects (e.g. missing scope / expired token)
    if (res.data?.error) {
      ebayConfigError.value = res.data.error
    } else {
      ebayConfig.value = res.data
    }
  } catch (e) {
    ebayConfigError.value = e.response?.data?.error || e.message || 'Failed to load eBay config'
  } finally {
    ebayConfigLoading.value = false
  }
}

async function saveEbayDefaults() {
  savingEbayDefaults.value = true
  try {
    await api.patch(`/marketplace/accounts/${editingEbayDefaults.value.id}/settings`, {
      ebayMerchantLocationKey: ebayDefaultsForm.value.merchantLocationKey,
      ebayFulfillmentPolicyId: ebayDefaultsForm.value.fulfillmentPolicyId,
      ebayReturnPolicyId:      ebayDefaultsForm.value.returnPolicyId,
      ebayPaymentPolicyId:     ebayDefaultsForm.value.paymentPolicyId,
    })
    editingEbayDefaults.value = null
    load()
  } finally {
    savingEbayDefaults.value = false
  }
}

// ── Variant listing titles ───────────────────────────────────────────────────

const editingTitleTemplates = ref(null)
const savingTitleTemplates = ref(false)
const titleTemplateRows = ref([])      // [{ productType, template }]
const titleTemplateDefault = ref('')

function openTitleTemplates(account) {
  editingTitleTemplates.value = account
  titleTemplateDefault.value = account.variantTitleTemplate || ''
  titleTemplateRows.value = Object.entries(account.variantTitleTemplates || {})
    .map(([productType, template]) => ({ productType, template }))
}

async function saveTitleTemplates() {
  savingTitleTemplates.value = true
  try {
    const map = {}
    for (const row of titleTemplateRows.value) {
      const type = row.productType.trim()
      const template = (row.template || '').trim()
      if (type && template) map[type] = template
    }

    await api.patch(`/marketplace/accounts/${editingTitleTemplates.value.id}/settings`, {
      variantTitleTemplates: map,
      variantTitleTemplate: titleTemplateDefault.value,
    })
    editingTitleTemplates.value = null
    load()
  } finally {
    savingTitleTemplates.value = false
  }
}

// ── Reverb product type mapping ──────────────────────────────────────────────

const editingReverbCategories = ref(null)
const savingReverbCategories = ref(false)
const reverbConfig = ref(null)          // { categories, productTypes }
const reverbConfigLoading = ref(false)
const reverbConfigError = ref(null)
const reverbCategoryRows = ref([])      // [{ productType, category }]
const reverbDefaultCategory = ref('')

function openReverbCategories(account) {
  editingReverbCategories.value = account
  reverbConfig.value = null
  reverbConfigError.value = null
  reverbDefaultCategory.value = account.reverbDefaultCategory || ''
  reverbCategoryRows.value = Object.entries(account.reverbCategoryMap || {})
    .map(([productType, category]) => ({ productType, category }))
  loadReverbConfig()
}

async function loadReverbConfig() {
  if (!editingReverbCategories.value) return
  reverbConfigLoading.value = true
  reverbConfigError.value = null
  try {
    const res = await api.get(`/marketplace/accounts/${editingReverbCategories.value.id}/reverb/config`)
    if (res.data?.error) {
      reverbConfigError.value = res.data.error
    } else {
      reverbConfig.value = res.data
      seedRowsFromCatalogue()
    }
  } catch (e) {
    reverbConfigError.value = e.response?.data?.error || e.message || 'Failed to load Reverb categories'
  } finally {
    reverbConfigLoading.value = false
  }
}

/**
 * Adds an empty row for every Shopify product type in the catalogue that has no
 * mapping yet, so the operator picks from a list instead of recalling the exact
 * spelling of a string that lives in Shopify.
 */
function seedRowsFromCatalogue() {
  const known = new Set(
    reverbCategoryRows.value.map((r) => r.productType.trim().toLowerCase()),
  )

  for (const productType of reverbConfig.value?.productTypes || []) {
    if (known.has(productType.trim().toLowerCase())) continue
    reverbCategoryRows.value.push({ productType, category: '' })
    known.add(productType.trim().toLowerCase())
  }
}

/**
 * Account default for Reverb offers. Blank removes the setting, so gearline
 * stops sending offers_enabled for listings without their own override. A
 * change reaches live listings on their next update, not immediately.
 */
const savingReverbOffers = ref(null)

async function saveReverbOffers(account, value) {
  savingReverbOffers.value = account.id
  try {
    await api.patch(`/marketplace/accounts/${account.id}/settings`, { reverbOffersEnabled: value })
    account.reverbOffersEnabled = value || undefined
  } catch (e) {
    notify.error(errorMessage(e, 'Could not save the Reverb offers setting'))
    load()
  } finally {
    savingReverbOffers.value = null
  }
}

async function saveReverbCategories() {
  savingReverbCategories.value = true
  try {
    // Rows with no category chosen are dropped rather than saved blank — the
    // backend would strip them anyway, and keeping them would imply a mapping
    // that does not exist.
    const map = {}
    for (const row of reverbCategoryRows.value) {
      const type = row.productType.trim()
      const category = (row.category || '').trim()
      if (type && category) map[type] = category
    }

    await api.patch(`/marketplace/accounts/${editingReverbCategories.value.id}/settings`, {
      reverbCategoryMap: map,
      reverbDefaultCategory: reverbDefaultCategory.value,
    })
    editingReverbCategories.value = null
    load()
  } finally {
    savingReverbCategories.value = false
  }
}

async function createEbayLocation() {
  createLocationError.value = ''
  const { key, name } = createLocationForm.value
  if (!key.trim()) { createLocationError.value = 'Location key is required (e.g. MAIN).'; return }
  if (!name.trim()) { createLocationError.value = 'Display name is required.'; return }
  // Validate key format: alphanumeric, underscore, hyphen only
  if (!/^[A-Za-z0-9_-]{1,36}$/.test(key.trim())) {
    createLocationError.value = 'Key must be 1–36 characters: letters, numbers, _ or - only.'
    return
  }

  creatingLocation.value = true
  try {
    const res = await api.post(
      `/marketplace/accounts/${editingEbayDefaults.value.id}/ebay/location`,
      {
        key: createLocationForm.value.key.trim().toUpperCase(),
        name: createLocationForm.value.name.trim(),
        addressLine1: createLocationForm.value.addressLine1.trim() || null,
        city:         createLocationForm.value.city.trim() || null,
        state:        createLocationForm.value.state.trim().toUpperCase() || null,
        postalCode:   createLocationForm.value.postalCode.trim() || null,
      }
    )

    if (res.data?.error) {
      createLocationError.value = res.data.error
      return
    }

    // Inject new location into cached config and select it automatically
    const newLoc = { key: res.data.key, name: res.data.name, status: 'ENABLED' }
    if (ebayConfig.value) {
      ebayConfig.value.locations = [...(ebayConfig.value.locations || []), newLoc]
    } else {
      ebayConfig.value = { locations: [newLoc], fulfillmentPolicies: [], returnPolicies: [] }
    }
    ebayDefaultsForm.value.merchantLocationKey = newLoc.key
    showCreateLocation.value = false
    createLocationForm.value = { key: '', name: '', addressLine1: '', city: '', state: '', postalCode: '' }
  } catch (e) {
    createLocationError.value = e.response?.data?.error || e.message || 'Failed to create location.'
  } finally {
    creatingLocation.value = false
  }
}

// Returns a human-readable policy name from cached config, or falls back to a truncated UUID
/**
 * A policy's NAME, falling back to a truncated id until the list has loaded.
 *
 * The name matters more than it looks: an account default called "Standard
 * Shipping Large Instruments" quietly applies to every eBay listing, including
 * small parts, and reading "5091234…" gives no hint of that.
 */
function ebayPolicyName(accountId, type, id) {
  if (!id) return '—'
  if (!ebayConfig.value) {
    loadEbayConfigForCard(accountId)
    return id.substring(0, 8) + '…'
  }
  const list =
    type === 'fulfillment' ? ebayConfig.value.fulfillmentPolicies
    : type === 'payment'   ? ebayConfig.value.paymentPolicies
    : ebayConfig.value.returnPolicies
  const match = (list || []).find(p => p.id === id)
  return match ? match.name : id.substring(0, 8) + '…'
}

/**
 * Fetches the policy lists so the account card can show names without the
 * operator opening the defaults dialog first. Fires once per page load.
 */
let cardConfigRequested = false

async function loadEbayConfigForCard(accountId) {
  if (cardConfigRequested || ebayConfig.value || ebayConfigLoading.value) return
  cardConfigRequested = true
  try {
    const res = await api.get(`/marketplace/accounts/${accountId}/ebay/config`)
    if (!res.data?.error) ebayConfig.value = res.data
  } catch (e) {
    // The card falls back to truncated ids; the dialog reports the real error.
    console.error('Failed to load eBay policy names', e)
  }
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function connectionBadge(s) {
  return { CONNECTED: 'badge-green', DISCONNECTED: 'badge-gray', TOKEN_EXPIRED: 'badge-yellow', ERROR: 'badge-red', PENDING_OAUTH: 'badge-yellow' }[s] || 'badge-gray'
}

function formatDate(d) { return d ? new Date(d).toLocaleString() : '—' }

function formatAdjustment(pct) {
  const n = Number(pct)
  if (n === 0) return 'No adjustment (list at product price)'
  return n > 0 ? `+${n}% markup` : `${n}% markdown`
}

onMounted(() => {
  load()
  loadProfiles()
})
// ── Gear Exchange settings ───────────────────────────────────────────────────

const editingGx = ref(null)
const gxConfig = ref(null)            // { categories, conditions, returnPolicies, payoutOptions, productTypes }
const gxConfigLoading = ref(false)
const gxConfigError = ref(null)
const gxCategoryRows = ref([])        // [{ productType, category }]
const gxConditionRows = ref([])       // [{ condition, fallback, gx }]

/** Mirrors CONDITION_NAMES in backend gear-exchange/listing-mapper.ts. */
const GX_DEFAULT_CONDITIONS = {
  MINT: 'Mint', NEW: 'Mint', OPEN_BOX: 'Mint',
  EXCELLENT: 'Excellent', VERY_GOOD: 'Excellent',
  GOOD: 'Good', USED: 'Good',
  FAIR: 'Fair', POOR: 'Poor', FOR_PARTS: 'Poor',
}
const gxForm = ref({})
const savingGx = ref(false)
const gxSaveError = ref('')

function openGxSettings(account) {
  editingGx.value = account
  gxConfig.value = null
  gxConfigError.value = null
  gxSaveError.value = ''
  gxConditionRows.value = Object.entries(GX_DEFAULT_CONDITIONS).map(([condition, fallback]) => ({
    condition,
    fallback,
    gx: (account.gxConditionMap || {})[condition] || '',
  }))
  gxCategoryRows.value = Object.entries(account.gxCategoryMap || {})
    .map(([productType, category]) => ({ productType, category }))
  gxForm.value = {
    gxDefaultCategory: account.gxDefaultCategory || '',
    gxShippingCost: account.gxShippingCost || '',
    gxReturnPolicyDays: account.gxReturnPolicyDays || '',
    gxPayoutMethod: account.gxPayoutMethod || '',
    gxAcceptsOffers: account.gxAcceptsOffers || 'false',
    gxOptedInToSales: account.gxOptedInToSales || 'false',
    gxLocalPickup: account.gxLocalPickup || 'false',
    gxPublishImmediately: account.gxPublishImmediately || 'true',
  }
  loadGxConfig()
}

async function loadGxConfig() {
  if (!editingGx.value) return
  gxConfigLoading.value = true
  try {
    const res = await api.get(`/marketplace/accounts/${editingGx.value.id}/gear-exchange/config`)
    gxConfig.value = res.data
    // One row per catalogue product type not yet mapped, like the Reverb screen.
    const known = new Set(gxCategoryRows.value.map(r => r.productType.trim().toLowerCase()))
    for (const productType of res.data.productTypes || []) {
      if (known.has(productType.trim().toLowerCase())) continue
      gxCategoryRows.value.push({ productType, category: '' })
      known.add(productType.trim().toLowerCase())
    }
  } catch (e) {
    gxConfigError.value = e.response?.data?.error || e.message || 'Failed to load Gear Exchange options'
  } finally {
    gxConfigLoading.value = false
  }
}

async function saveGxSettings() {
  savingGx.value = true
  gxSaveError.value = ''
  try {
    const map = {}
    for (const row of gxCategoryRows.value) {
      const type = row.productType.trim()
      if (type && row.category) map[type] = String(row.category)
    }
    // Blank strings are sent deliberately: the settings endpoint treats a
    // present-but-blank value as "remove this setting".
    await api.patch(`/marketplace/accounts/${editingGx.value.id}/settings`, {
      gxCategoryMap: map,
      // Only rows moved off Default are stored; an empty map clears the setting.
      gxConditionMap: Object.fromEntries(gxConditionRows.value.filter(r => r.gx).map(r => [r.condition, r.gx])),
      ...Object.fromEntries(Object.entries(gxForm.value).map(([k, v]) => [k, v == null ? '' : String(v)])),
    })
    editingGx.value = null
    load()
  } catch (e) {
    gxSaveError.value = e.response?.data?.detail || e.response?.data?.message || 'Failed to save settings.'
  } finally {
    savingGx.value = false
  }
}

// ── Gear Exchange webhooks ───────────────────────────────────────────────────

const gxWebhookBusy = ref({})
const gxWebhookMessage = ref({})
const gxWebhookInfo = ref({})

async function registerGxWebhook(account) {
  gxWebhookBusy.value[account.id] = true
  gxWebhookMessage.value[account.id] = null
  try {
    const res = await api.post(`/marketplace/accounts/${account.id}/gear-exchange/webhook/register`)
    gxWebhookMessage.value[account.id] = { ok: true, text: `Registered — Gear Exchange will notify ${res.data.url}` }
  } catch (e) {
    const reason = e.response?.data?.error || e.message
    gxWebhookMessage.value[account.id] = {
      ok: false,
      text: `Could not register automatically (${reason}). Use "Show URL & token" and paste them into Gear Exchange instead.`,
    }
  } finally {
    gxWebhookBusy.value[account.id] = false
  }
}

async function showGxWebhook(account) {
  if (gxWebhookInfo.value[account.id]) {
    gxWebhookInfo.value[account.id] = null
    return
  }
  try {
    const res = await api.get(`/marketplace/accounts/${account.id}/gear-exchange/webhook`)
    gxWebhookInfo.value[account.id] = res.data
  } catch (e) {
    gxWebhookMessage.value[account.id] = { ok: false, text: e.response?.data?.detail || 'Could not load webhook details.' }
  }
}

// ── Excluded product types (any destination account) ─────────────────────────

const editingExcludedTypes = ref(null)
const excludedTypesText = ref('')
const excludedTypesCatalogue = ref([])
const savingExcludedTypes = ref(false)

async function openExcludedTypes(account) {
  editingExcludedTypes.value = account
  excludedTypesText.value = (account.excludedProductTypes || []).join('\n')
  excludedTypesCatalogue.value = []
  // The catalogue's product types, as clickable suggestions. Best effort — the
  // dialog works without them.
  try {
    const res = await api.get('/products/categories')
    excludedTypesCatalogue.value = Array.isArray(res.data) ? res.data : []
  } catch {
    excludedTypesCatalogue.value = []
  }
}

function addExcludedType(type) {
  const lines = excludedTypesText.value.split('\n').map(l => l.trim()).filter(Boolean)
  if (!lines.some(l => l.toLowerCase() === type.toLowerCase())) lines.push(type)
  excludedTypesText.value = lines.join('\n')
}

async function saveExcludedTypes() {
  savingExcludedTypes.value = true
  try {
    const types = excludedTypesText.value.split('\n').map(l => l.trim()).filter(Boolean)
    await api.patch(`/marketplace/accounts/${editingExcludedTypes.value.id}/settings`, {
      excludedProductTypes: types,
    })
    editingExcludedTypes.value = null
    load()
  } catch (e) {
    notify.error(errorMessage(e, 'Failed to save excluded product types.'))
  } finally {
    savingExcludedTypes.value = false
  }
}

// ── Remove account ───────────────────────────────────────────────────────────

const removing = ref({})

/**
 * The server refuses when the account has live listings or order history and
 * says why; that message is shown as-is. Shopify is not offered — it is the
 * product source, and removing it would strand the whole catalogue.
 */
async function removeAccount(account) {
  const ok = await confirmDialog({
    title: `Remove "${account.displayName}" (${marketplaceName(account.marketplaceType)})?`,
    message: 'Its unpublished listings are deleted with it. Accounts with live listings or order history cannot be removed.',
    confirmLabel: 'Remove account',
    danger: true,
  })
  if (!ok) return

  removing.value[account.id] = true
  try {
    await api.delete(`/marketplace/accounts/${account.id}`)
    notify.success(`Removed ${account.displayName}`)
    load()
  } catch (e) {
    notify.error(errorMessage(e, 'Failed to remove the account.'))
  } finally {
    removing.value[account.id] = false
  }
}
</script>

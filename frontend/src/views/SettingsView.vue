<template>
  <div class="flex flex-col h-full">
    <header class="flex h-16 flex-shrink-0 items-center border-b border-gray-800 px-6">
      <h1 class="text-lg font-semibold text-white">Settings</h1>
    </header>

    <div class="flex-1 overflow-auto p-6 space-y-6">
      <!-- Account -->
      <div class="card">
        <div class="mb-4 flex items-center justify-between">
          <h2 class="text-sm font-semibold uppercase tracking-wider text-gray-500">Account</h2>
          <button @click="authStore.logout()" class="btn-secondary px-3 py-1.5 text-xs">Sign out</button>
        </div>
        <dl class="space-y-3">
          <div class="flex items-center justify-between">
            <dt class="text-sm text-gray-400">Email</dt>
            <dd class="text-sm font-medium text-gray-200">{{ authStore.user?.email }}</dd>
          </div>
          <div class="flex items-center justify-between">
            <dt class="text-sm text-gray-400">Role</dt>
            <dd><span class="badge-blue">{{ humanize(authStore.user?.role) }}</span></dd>
          </div>
        </dl>
      </div>

      <!-- Marketplace integrations -->
      <div class="card">
        <h2 class="mb-4 text-sm font-semibold uppercase tracking-wider text-gray-500">Marketplace Integrations</h2>
        <div class="space-y-3">
          <div
            v-for="m in integrations"
            :key="m.type"
            class="flex items-center justify-between rounded-lg border border-gray-800 p-4"
          >
            <div>
              <p class="flex items-center gap-2 font-medium text-gray-200">
                {{ m.name }}
                <span v-if="accountFor(m.type)" class="badge-green">Connected</span>
                <span v-else-if="!loading" class="badge-gray">Not connected</span>
              </p>
              <p class="text-xs text-gray-500 mt-0.5">{{ m.description }}</p>
              <p v-if="accountFor(m.type)" class="text-xs text-gray-600 mt-0.5">{{ accountFor(m.type).displayName }}</p>
            </div>
            <router-link to="/marketplaces" class="btn-secondary px-3 py-1.5 text-xs">Manage</router-link>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { onMounted, ref } from 'vue'
import api from '@/lib/api'
import { humanize } from '@/lib/display'
import { useAuthStore } from '@/stores/auth'

const authStore = useAuthStore()
const accounts = ref([])
const loading = ref(true)

const integrations = [
  { type: 'SHOPIFY', name: 'Shopify', description: 'Source of truth for products, stock and mirrored orders' },
  { type: 'REVERB', name: 'Reverb', description: 'Listings, stock, photos and order import' },
  { type: 'EBAY', name: 'eBay', description: 'Listings, stock, order import and tracking through the Inventory and Fulfillment APIs' },
  { type: 'GEAR_EXCHANGE', name: 'Gear Exchange', description: "Sweetwater's used marketplace — one unit per listing, relisted after each sale" },
]

function accountFor(type) {
  return accounts.value.find((a) => a.marketplaceType === type && a.active !== false)
}

onMounted(async () => {
  try {
    const res = await api.get('/marketplace/accounts')
    accounts.value = res.data
  } catch {
    // The list still renders; it just cannot say what is connected.
  } finally {
    loading.value = false
  }
})
</script>

<template>
  <div class="flex flex-col h-full">
    <header class="flex h-16 flex-shrink-0 items-center justify-between border-b border-gray-800 px-6">
      <h1 class="text-lg font-semibold text-white">Orders</h1>
      <div class="flex items-center gap-3">
        <select v-model="statusFilter" class="input w-44 py-1.5 text-xs">
          <option value="">All statuses</option>
          <option v-for="s in statuses" :key="s" :value="s">{{ humanize(s) }}</option>
        </select>
        <button
          class="btn-secondary px-3 py-1.5 text-xs disabled:opacity-50"
          :disabled="refreshingStatuses"
          title="Re-read open Reverb and eBay orders and update shipped, delivered, cancelled and refunded ones"
          @click="refreshStatuses"
        >
          {{ refreshingStatuses ? 'Refreshing…' : 'Refresh statuses' }}
        </button>
      </div>
    </header>

    <div class="flex-1 overflow-auto p-6">
      <div v-if="loading" class="flex justify-center py-16">
        <div class="h-8 w-8 animate-spin rounded-full border-2 border-brand-500 border-t-transparent"></div>
      </div>

      <div v-else class="overflow-hidden rounded-xl border border-gray-800">
        <table class="w-full text-sm">
          <thead>
            <tr class="border-b border-gray-800 bg-gray-900">
              <th class="px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-gray-500">Order</th>
              <th class="px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-gray-500">Items</th>
              <th class="px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-gray-500">Buyer</th>
              <th class="px-4 py-3 text-right text-xs font-medium uppercase tracking-wider text-gray-500">Total</th>
              <th class="px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-gray-500">Status</th>
              <th class="px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-gray-500">Tracking</th>
              <th class="px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-gray-500">Imported</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="o in orders" :key="o.id" class="table-row">
              <td class="px-4 py-3 whitespace-nowrap">
                <div class="flex items-center gap-2">
                  <span class="badge-blue">{{ marketplaceName(o.marketplaceType) }}</span>
                  <a
                    v-if="o.marketplaceOrderUrl"
                    :href="o.marketplaceOrderUrl"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="font-mono text-xs text-gray-300 hover:text-brand-400"
                    :title="`Open on ${marketplaceName(o.marketplaceType)}`"
                  >{{ o.externalOrderId }} ↗</a>
                  <span v-else class="font-mono text-xs text-gray-400">{{ o.externalOrderId }}</span>
                </div>
                <a
                  v-if="o.shopifyOrderUrl"
                  :href="o.shopifyOrderUrl"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="mt-1 inline-block text-xs text-gray-500 hover:text-brand-400"
                >Shopify order ↗</a>
              </td>
              <td class="px-4 py-3 text-xs text-gray-300 max-w-xs">
                <template v-if="(o.lineItems || []).length">
                  <template v-for="(li, i) in o.lineItems.slice(0, 2)" :key="i">
                    <router-link
                      v-if="li.productId"
                      :to="`/products/${li.productId}`"
                      class="block truncate hover:text-brand-400"
                      :title="li.title"
                    >{{ li.quantity > 1 ? `${li.quantity} × ` : '' }}{{ li.title || li.sku }}</router-link>
                    <span v-else class="block truncate" :title="li.title">{{ li.quantity > 1 ? `${li.quantity} × ` : '' }}{{ li.title || li.sku }}</span>
                  </template>
                  <span v-if="o.lineItems.length > 2" class="text-gray-500">+{{ o.lineItems.length - 2 }} more</span>
                </template>
                <span v-else class="text-gray-600">—</span>
              </td>
              <td class="px-4 py-3 text-gray-300">{{ buyerName(o) }}</td>
              <td class="px-4 py-3 text-right font-medium text-gray-200 whitespace-nowrap">{{ money(o.totalAmount, o.currency) }}</td>
              <td class="px-4 py-3"><span :class="orderBadge(o.orderStatus)">{{ humanize(o.orderStatus) }}</span></td>
              <td class="px-4 py-3 text-xs">
                <div v-if="o.trackingNumber" class="font-mono text-gray-400">
                  {{ o.trackingCarrier ? `${o.trackingCarrier} ` : '' }}{{ o.trackingNumber }}
                </div>
                <span v-else class="text-gray-600">—</span>
                <!-- Tracking saved but not shipped = the marketplace call failed. -->
                <button
                  v-if="needsResend(o)"
                  class="mt-1 text-xs font-medium text-blue-400 hover:text-blue-300 disabled:opacity-50"
                  :disabled="resending[o.id]"
                  @click="resend(o)"
                >
                  {{ resending[o.id] ? 'Sending…' : `Resend to ${marketplaceName(o.marketplaceType)}` }}
                </button>
                <div v-if="resendErrors[o.id]" class="mt-1 max-w-xs text-red-400">{{ resendErrors[o.id] }}</div>
              </td>
              <td class="px-4 py-3 text-xs text-gray-500 whitespace-nowrap">{{ formatDate(o.importedAt) }}</td>
            </tr>
            <tr v-if="orders.length === 0">
              <td colspan="7" class="px-4 py-12 text-center text-sm text-gray-500">
                {{ statusFilter ? 'No orders with this status' : 'No orders imported yet' }}
              </td>
            </tr>
          </tbody>
        </table>

        <div v-if="totalPages > 1" class="flex items-center justify-between border-t border-gray-800 px-4 py-3">
          <span class="text-xs text-gray-500">{{ totalElements }} orders</span>
          <div class="flex gap-2">
            <button @click="page--" :disabled="page === 0" class="btn-secondary px-3 py-1 text-xs">←</button>
            <span class="px-3 py-1 text-xs text-gray-400">{{ page + 1 }} / {{ totalPages }}</span>
            <button @click="page++" :disabled="page >= totalPages - 1" class="btn-secondary px-3 py-1 text-xs">→</button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, watch, onMounted } from 'vue'
import api from '@/lib/api'
import { humanize, marketplaceName } from '@/lib/display'
import { errorMessage, notify } from '@/lib/feedback'

const orders = ref([])
const loading = ref(true)
const statusFilter = ref('')
const page = ref(0)
const totalPages = ref(1)
const totalElements = ref(0)
const statuses = ['IMPORTED','ACKNOWLEDGED','PROCESSING','SHIPPED','DELIVERED','CANCELLED','REFUNDED','DISPUTED']
const resending = ref({})
const resendErrors = ref({})
const refreshingStatuses = ref(false)

const UNSHIPPED = ['IMPORTED', 'ACKNOWLEDGED', 'PROCESSING']

function needsResend(o) {
  return o.trackingNumber && o.marketplaceType !== 'SHOPIFY' && UNSHIPPED.includes(o.orderStatus)
}

function buyerName(o) {
  const b = o.buyerInfo || {}
  const full = [b.firstName, b.lastName].filter(Boolean).join(' ')
  return b.username || full || '—'
}

function money(amount, currency) {
  if (amount == null || amount === '') return '—'
  const n = Number(amount)
  if (!Number.isFinite(n)) return amount
  return n.toLocaleString(undefined, { style: 'currency', currency: currency || 'USD' })
}

async function resend(o) {
  resending.value[o.id] = true
  resendErrors.value[o.id] = null
  try {
    const res = await api.post(`/orders/${o.id}/resend-shipment`)
    const i = orders.value.findIndex((x) => x.id === o.id)
    if (i !== -1) orders.value[i] = { ...orders.value[i], ...res.data.order }
    if (res.data.outcome !== 'SHIPPED') resendErrors.value[o.id] = res.data.message || res.data.outcome
    else notify.success(`Tracking sent to ${marketplaceName(o.marketplaceType)}`)
  } catch (e) {
    resendErrors.value[o.id] = errorMessage(e, e.message)
  } finally {
    resending.value[o.id] = false
  }
}

async function refreshStatuses() {
  refreshingStatuses.value = true
  try {
    const res = await api.post('/orders/refresh-statuses')
    notify.info(`Checking ${res.data.checking} open orders with Reverb and eBay — statuses update over the next few minutes.`)
  } catch (e) {
    notify.error(errorMessage(e, 'Could not start the status refresh.'))
  } finally {
    // The work runs in the background; keep the button off briefly so it is not fired twice.
    setTimeout(() => { refreshingStatuses.value = false; load() }, 15000)
  }
}

async function load() {
  loading.value = true
  try {
    const res = await api.get('/orders', { params: { page: page.value, size: 50, status: statusFilter.value || undefined } })
    orders.value = res.data.content
    totalPages.value = res.data.totalPages || 1
    totalElements.value = res.data.totalElements || 0
  } catch (e) {
    notify.error(errorMessage(e, 'Could not load orders.'))
  } finally { loading.value = false }
}

function orderBadge(s) {
  return { IMPORTED: 'badge-yellow', SHIPPED: 'badge-blue', DELIVERED: 'badge-green', CANCELLED: 'badge-red', REFUNDED: 'badge-gray' }[s] || 'badge-gray'
}

function formatDate(d) { return d ? new Date(d).toLocaleString() : '—' }

watch(statusFilter, () => { if (page.value !== 0) page.value = 0; else load() })
watch(page, load)
onMounted(load)
</script>

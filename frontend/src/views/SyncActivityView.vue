<template>
  <div class="flex flex-col h-full">
    <header class="flex h-16 flex-shrink-0 items-center justify-between border-b border-gray-800 px-6">
      <h1 class="text-lg font-semibold text-white">Sync Activity</h1>
      <div class="flex items-center gap-3">
        <select v-model="statusFilter" class="input w-44 py-1.5 text-xs">
          <option value="">All statuses</option>
          <option v-for="s in statuses" :key="s" :value="s">{{ humanize(s) }}</option>
        </select>
        <button
          v-if="hasQueuedJobs"
          @click="cancelAllQueued"
          :disabled="cancelling"
          class="btn-secondary px-3 py-1.5 text-xs text-red-400 border-red-800 hover:border-red-600 disabled:opacity-50"
        >
          {{ cancelling ? 'Cancelling…' : 'Cancel all queued' }}
        </button>
        <button @click="load" class="btn-secondary px-3 py-1.5 text-xs">Refresh</button>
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
              <th class="px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-gray-500">Job</th>
              <th class="px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-gray-500">Product</th>
              <th class="px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-gray-500">Marketplace</th>
              <th class="px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-gray-500">Status</th>
              <th class="px-4 py-3 text-center text-xs font-medium uppercase tracking-wider text-gray-500">Retries</th>
              <th class="px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-gray-500">Created</th>
              <th class="px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-gray-500">Failure</th>
              <th class="px-4 py-3"></th>
            </tr>
          </thead>
          <tbody>
            <template v-for="job in jobs" :key="job.id">
              <tr class="table-row">
                <td class="px-4 py-3 text-xs text-gray-300">{{ humanize(job.jobType) }}</td>
                <td class="px-4 py-3 text-xs max-w-xs">
                  <router-link
                    v-if="job.productId && job.productTitle"
                    :to="`/products/${job.productId}`"
                    class="block truncate text-gray-200 hover:text-brand-400"
                    :title="productName(job.productTitle, job.productParentTitle)"
                  >
                    {{ productName(job.productTitle, job.productParentTitle) }}
                  </router-link>
                  <span v-else-if="job.payload?.externalOrderId" class="text-gray-400">Order {{ job.payload.externalOrderId }}</span>
                  <span v-else class="text-gray-600">—</span>
                </td>
                <td class="px-4 py-3">
                  <span v-if="job.marketplaceType" class="badge-blue">{{ marketplaceName(job.marketplaceType) }}</span>
                  <span v-else class="text-gray-600">—</span>
                </td>
                <td class="px-4 py-3">
                  <span :class="job.resolved ? 'badge-gray' : statusBadge(job.status)">{{ humanize(job.status) }}</span>
                </td>
                <td class="px-4 py-3 text-center text-xs text-gray-400">{{ job.retryCount }}/{{ job.maxRetries }}</td>
                <td class="px-4 py-3 text-xs text-gray-500 whitespace-nowrap">{{ formatDate(job.createdAt) }}</td>
                <td class="px-4 py-3 max-w-xs">
                  <button
                    v-if="job.failureReason"
                    type="button"
                    @click="toggle(job.id)"
                    :class="job.resolved ? 'text-gray-500' : 'text-red-400'"
                    class="block w-full truncate text-left text-xs hover:underline"
                    :title="expanded[job.id] ? 'Hide full error' : 'Show full error'"
                  >
                    {{ expanded[job.id] ? 'Hide error' : job.failureReason }}
                  </button>
                  <span v-if="job.resolved" class="text-xs text-green-500">Resolved — a later run succeeded</span>
                </td>
                <td class="px-4 py-3 text-right whitespace-nowrap">
                  <button
                    v-if="['FAILED','DEAD_LETTERED'].includes(job.status) && !job.resolved"
                    @click="replayJob(job.id)"
                    class="text-xs text-brand-400 hover:text-brand-300"
                  >
                    Replay
                  </button>
                  <button
                    v-if="job.status === 'QUEUED'"
                    @click="cancelJob(job.id)"
                    class="text-xs text-red-400 hover:text-red-300 ml-2"
                  >
                    Cancel
                  </button>
                </td>
              </tr>
              <tr v-if="expanded[job.id]" class="border-b border-gray-800 bg-gray-950/60">
                <td colspan="8" class="px-4 py-3">
                  <pre class="whitespace-pre-wrap break-words font-mono text-xs text-red-300">{{ prettyError(job.failureReason) }}</pre>
                </td>
              </tr>
            </template>
            <tr v-if="jobs.length === 0">
              <td colspan="8" class="px-4 py-12 text-center text-sm text-gray-500">No sync jobs found</td>
            </tr>
          </tbody>
        </table>

        <div v-if="totalPages > 1" class="flex items-center justify-between border-t border-gray-800 px-4 py-3">
          <span class="text-xs text-gray-500">{{ totalElements }} jobs</span>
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
import { ref, computed, watch, onMounted } from 'vue'
import { useRoute } from 'vue-router'
import api from '@/lib/api'
import { humanize, marketplaceName, productName } from '@/lib/display'
import { confirmDialog, errorMessage, notify } from '@/lib/feedback'

const route = useRoute()

const jobs = ref([])
const loading = ref(true)
const cancelling = ref(false)
const page = ref(0)
const totalPages = ref(1)
const totalElements = ref(0)
const statusFilter = ref(typeof route.query.status === 'string' ? route.query.status : '')
const expanded = ref({})
const statuses = ['QUEUED','IN_PROGRESS','COMPLETED','FAILED','DEAD_LETTERED','CANCELLED']

// True whenever the current page contains at least one QUEUED job — used to show
// the "Cancel all queued" button. We check totalElements too to catch the case
// where the user filtered to QUEUED status and there are multiple pages.
const hasQueuedJobs = computed(() =>
  jobs.value.some(j => j.status === 'QUEUED') ||
  (statusFilter.value === 'QUEUED' && totalElements.value > 0)
)

async function load() {
  loading.value = true
  try {
    const res = await api.get('/sync/jobs', { params: { page: page.value, size: 50, status: statusFilter.value || undefined } })
    jobs.value = res.data.content
    totalPages.value = res.data.totalPages
    totalElements.value = res.data.totalElements
  } catch (e) {
    notify.error(errorMessage(e, 'Could not load sync activity.'))
  } finally { loading.value = false }
}

function toggle(id) {
  expanded.value = { ...expanded.value, [id]: !expanded.value[id] }
}

/** Marketplace errors embed JSON; indent it so it can be read. */
function prettyError(text) {
  if (!text) return ''
  const start = text.indexOf('{')
  if (start === -1) return text
  try {
    return text.slice(0, start) + '\n' + JSON.stringify(JSON.parse(text.slice(start)), null, 2)
  } catch {
    return text
  }
}

async function replayJob(id) {
  try {
    await api.post(`/sync/jobs/${id}/replay`)
    notify.success('Job queued again')
    load()
  } catch (e) {
    notify.error(errorMessage(e, 'Failed to replay the job.'))
  }
}

async function cancelJob(id) {
  try {
    await api.post(`/sync/jobs/${id}/cancel`)
    load()
  } catch (e) {
    notify.error(errorMessage(e, 'Failed to cancel the job.'))
  }
}

async function cancelAllQueued() {
  if (!(await confirmDialog({
    title: 'Cancel all queued sync jobs?',
    message: 'This cannot be undone.',
    confirmLabel: 'Cancel all queued',
    cancelLabel: 'Keep them',
    danger: true,
  }))) return
  cancelling.value = true
  try {
    const res = await api.post('/sync/jobs/cancel-queued')
    const n = res.data?.cancelled ?? 0
    notify.success(`Cancelled ${n} queued job${n === 1 ? '' : 's'}`)
    load()
  } catch (e) {
    notify.error(errorMessage(e, 'Failed to cancel queued jobs. Check that you have the ADMIN role.'))
  } finally {
    cancelling.value = false
  }
}

function statusBadge(s) {
  return { COMPLETED: 'badge-green', FAILED: 'badge-red', IN_PROGRESS: 'badge-blue', QUEUED: 'badge-yellow', DEAD_LETTERED: 'badge-red', CANCELLED: 'badge-gray' }[s] || 'badge-gray'
}

function formatDate(d) { return d ? new Date(d).toLocaleString() : '—' }

watch([page, statusFilter], load)
onMounted(load)
</script>

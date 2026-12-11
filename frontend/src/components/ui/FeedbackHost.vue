<template>
  <!-- Toasts -->
  <div class="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-96 max-w-[calc(100vw-2rem)] flex-col gap-2" aria-live="polite">
    <TransitionGroup name="toast">
      <div
        v-for="t in feedback.toasts"
        :key="t.id"
        class="pointer-events-auto flex items-start gap-3 rounded-lg border px-4 py-3 text-sm shadow-lg"
        :class="toastClass(t.type)"
        :role="t.type === 'error' ? 'alert' : 'status'"
      >
        <span class="mt-0.5 flex-shrink-0" aria-hidden="true">{{ icon(t.type) }}</span>
        <p class="flex-1 whitespace-pre-line break-words">{{ t.message }}</p>
        <button class="flex-shrink-0 text-gray-400 hover:text-gray-200" title="Dismiss" @click="dismissToast(t.id)">✕</button>
      </div>
    </TransitionGroup>
  </div>

  <!-- Confirm dialog -->
  <Transition name="fade">
    <div
      v-if="feedback.dialog"
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      @mousedown.self="feedback.dialog.resolve(false)"
    >
      <div
        class="w-full max-w-md rounded-xl border border-gray-700 bg-gray-900 p-6 shadow-2xl"
        role="alertdialog"
        aria-modal="true"
        :aria-label="feedback.dialog.title"
      >
        <h2 class="text-base font-semibold text-white">{{ feedback.dialog.title }}</h2>
        <p v-if="feedback.dialog.message" class="mt-2 whitespace-pre-line text-sm text-gray-400">{{ feedback.dialog.message }}</p>
        <div class="mt-6 flex justify-end gap-3">
          <button class="btn-secondary" @click="feedback.dialog.resolve(false)">{{ feedback.dialog.cancelLabel }}</button>
          <button
            ref="confirmButton"
            :class="feedback.dialog.danger ? 'btn-danger' : 'btn-primary'"
            @click="feedback.dialog.resolve(true)"
          >
            {{ feedback.dialog.confirmLabel }}
          </button>
        </div>
      </div>
    </div>
  </Transition>
</template>

<script setup>
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { dismissToast, feedback } from '@/lib/feedback'

const confirmButton = ref(null)

// Focus the confirm button so Enter confirms and Escape cancels.
watch(
  () => feedback.dialog,
  async (dialog) => {
    if (dialog) {
      await nextTick()
      confirmButton.value?.focus()
    }
  },
)

function onKey(e) {
  if (e.key === 'Escape' && feedback.dialog) feedback.dialog.resolve(false)
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))

function toastClass(type) {
  return {
    success: 'border-green-500/30 bg-gray-900 text-green-200',
    error: 'border-red-500/40 bg-gray-900 text-red-200',
    info: 'border-gray-700 bg-gray-900 text-gray-200',
  }[type]
}

function icon(type) {
  return { success: '✓', error: '!', info: 'ℹ' }[type]
}
</script>

<style scoped>
.toast-enter-active,
.toast-leave-active,
.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.15s ease, transform 0.15s ease;
}
.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translateY(8px);
}
.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}
</style>

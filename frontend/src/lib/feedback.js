import { reactive } from 'vue'

/**
 * In-app feedback: toasts and a confirm dialog, rendered by FeedbackHost.vue.
 *
 * Replaces window.alert/confirm, which looked foreign in the app, blocked the
 * whole page, and could not be styled as destructive. Failures that used to go
 * only to console.error are surfaced through notify.error so they are seen.
 */

export const feedback = reactive({
  toasts: [],
  dialog: null,
})

let nextId = 1

function toast(message, type, timeout) {
  const id = nextId++
  feedback.toasts.push({ id, message, type })
  if (timeout > 0) setTimeout(() => dismissToast(id), timeout)
  return id
}

export function dismissToast(id) {
  const i = feedback.toasts.findIndex((t) => t.id === id)
  if (i !== -1) feedback.toasts.splice(i, 1)
}

export const notify = {
  success: (message) => toast(message, 'success', 4000),
  info: (message) => toast(message, 'info', 5000),
  // Errors stay longer: they are the ones that need reading.
  error: (message) => toast(message, 'error', 9000),
}

/** The most useful message an API error carries, or the fallback. */
export function errorMessage(err, fallback) {
  const d = err?.response?.data
  return d?.detail || d?.message || d?.error || fallback
}

/**
 * Asks the operator to confirm. Resolves true on confirm, false on cancel,
 * Escape, or a click outside.
 *
 *   if (!(await confirmDialog({ title: 'Archive?', message: '…', confirmLabel: 'Archive', danger: true }))) return
 */
export function confirmDialog({ title, message = '', confirmLabel = 'Confirm', cancelLabel = 'Cancel', danger = false }) {
  // A second dialog while one is open cancels the first rather than stacking.
  if (feedback.dialog) feedback.dialog.resolve(false)
  return new Promise((resolve) => {
    feedback.dialog = {
      title,
      message,
      confirmLabel,
      cancelLabel,
      danger,
      resolve: (value) => {
        feedback.dialog = null
        resolve(value)
      },
    }
  })
}

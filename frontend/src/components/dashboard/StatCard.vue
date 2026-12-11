<template>
  <component
    :is="to ? RouterLink : 'div'"
    :to="to || undefined"
    class="stat-card block"
    :class="to ? 'cursor-pointer transition-colors hover:border-gray-600 hover:bg-gray-800/60 focus:outline-none focus:ring-2 focus:ring-brand-500' : ''"
  >
    <p class="text-xs font-medium uppercase tracking-wider" :class="labelColor">{{ label }}</p>
    <p class="mt-2 text-3xl font-bold text-white">
      <span v-if="loading" class="inline-block h-8 w-16 animate-pulse rounded bg-gray-800"></span>
      <span v-else>{{ (value ?? 0).toLocaleString() }}</span>
    </p>
  </component>
</template>

<script setup>
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
const props = defineProps({ label: String, value: Number, color: String, loading: Boolean, to: String })
const labelColor = computed(() => ({
  green: 'text-green-400',
  red: 'text-red-400',
  yellow: 'text-yellow-400',
  amber: 'text-amber-400',
  blue: 'text-blue-400',
  gray: 'text-gray-400'
}[props.color] || 'text-gray-400'))
</script>

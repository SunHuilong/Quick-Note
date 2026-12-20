<script setup>
defineProps({ name: { type: String, required: true } })
const paths = {
  plus: 'M12 5v14M5 12h14',
  close: 'm6 6 12 12M6 18 18 6',
  pin: 'm16 3 5 5-4 1-4 4-1 4-5-5 4-1 4-4 1-4ZM7 17l-4 4',
  board: 'M4 4h16v16H4zM9 4v16m6-16v16',
  timeline: 'M6 5v14M10 7h9M10 12h9M10 17h6',
  collapse: 'M12 4v16M3 12h6M6 9l3 3-3 3M21 12h-6M18 9l-3 3 3 3',
  expand: 'M12 4v16M9 12H3M6 9l-3 3 3 3M15 12h6M18 9l3 3-3 3',
  note: 'M5 3h14v14l-4 4H5V3Zm9 18v-6h5M8 7h8M8 11h5',
  settings: 'M4 7h9m4 0h3M4 17h3m4 0h9M13 4v6M7 14v6',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  check: 'm5 12 4 4L19 6',
  'theme-system': 'M5 4h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM8 20h8M12 16v4',
  'theme-light': 'M12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8ZM12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41',
  'theme-dark': 'M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79Z',
}
</script>

<template>
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" :stroke-width="name === 'more' ? 3.5 : 1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path :d="paths[name]" />
  </svg>
</template>

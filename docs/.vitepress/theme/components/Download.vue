<script setup lang="ts">
// Markdown links to files in public/ don't get the site's base path, so add it here.
import { withBase } from 'vitepress'

defineProps<{ file: string }>()
</script>

<template>
  <a :href="withBase(`/${file}`)" :download="file" target="_self">Download {{ file }}</a>
</template>

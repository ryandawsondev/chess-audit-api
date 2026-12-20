<script setup lang="ts">
import DefaultTheme from 'vitepress/theme-without-fonts'
</script>

<template>
  <DefaultTheme.Layout>
    <!-- The built-in footer is hidden on pages with a sidebar, and the notice must appear everywhere. -->
    <template #doc-after>
      <p class="disclaimer">Not affiliated with or endorsed by Chess.com or Lichess.</p>
    </template>
  </DefaultTheme.Layout>
</template>

<script setup lang="ts">
import { withBase } from 'vitepress'
import { endpoints, groups } from '../../data/endpoints'

const sections = groups.map((g) => ({ ...g, items: endpoints.filter((e) => e.group === g.id) }))
</script>

<template>
  <section v-for="s in sections" :key="s.id" class="group" :aria-labelledby="`group-${s.id}`">
    <h3 :id="`group-${s.id}`">{{ s.title }}</h3>
    <ul>
      <li v-for="e in s.items" :key="e.id">
        <a :href="withBase(`/reference/${e.id}`)">
          <span class="title">{{ e.title }}</span>
          <code><span class="method" :class="{ changes: e.method !== 'GET' }">{{ e.method }}</span> {{ e.path }}</code>
          <span class="summary">{{ e.summary }}</span>
        </a>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.group h3 {
  margin: 32px 0 8px;
  font-size: 16px;
}
.group ul {
  margin: 0;
  padding: 0;
  list-style: none;
  border-top: 1px solid var(--vp-c-divider);
}
.group li {
  margin: 0;
  border-bottom: 1px solid var(--vp-c-divider);
}
.group a {
  display: grid;
  grid-template-columns: 13rem minmax(0, 1fr) 15rem;
  gap: 4px 16px;
  align-items: baseline;
  padding: 9px 8px;
  color: var(--vp-c-text-1);
  font-weight: 400;
  text-decoration: none;
}
.group a:hover {
  background: var(--vp-c-bg-soft);
}
.group a:focus-visible {
  outline: 2px solid var(--vp-c-brand-1);
  outline-offset: -2px;
}
.title {
  font-weight: 500;
  color: var(--vp-c-brand-1);
}
.group code {
  padding: 0;
  background: none;
  color: var(--vp-c-text-1);
  font-size: 13px;
  overflow-wrap: anywhere;
}
.method {
  color: var(--vp-c-text-2);
}
.method.changes {
  color: var(--vp-c-warning-1);
}
.summary {
  font-size: 13px;
  color: var(--vp-c-text-2);
}
@media (max-width: 767px) {
  .group a {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>

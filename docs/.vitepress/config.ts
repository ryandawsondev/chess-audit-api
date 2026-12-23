import { defineConfig } from 'vitepress'
import { endpoints, getEndpoint, groups } from './data/endpoints'

const ENDPOINT_TAG = /<Endpoint id="([^"]+)"\s*\/>/g

export default defineConfig({
  title: 'chess-audit-api',
  titleTemplate: ':title | chess-audit-api',
  description: 'Chess.com and Lichess games, Stockfish analysis and Lichess data over one API.',
  lang: 'en-GB',
  cleanUrls: true,
  head: [
    ['link', { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' }],
    ['meta', { name: 'theme-color', content: '#8a2a5b' }]
  ],
  themeConfig: {
    logo: { src: '/favicon.svg', alt: '' },
    nav: [
      { text: 'Get started', link: '/guide/', activeMatch: '^/guide/(quickstart)?$' },
      { text: 'Using the API', link: '/guide/requests', activeMatch: '^/guide/(requests|keys|jobs|evaluations|maia|lichess-data|client)' },
      { text: 'API reference', link: '/reference/', activeMatch: '^/reference/(?!types)' }
    ],
    sidebar: [
      {
        text: 'Get started',
        items: [
          { text: 'Introduction', link: '/guide/' },
          { text: 'Quickstart', link: '/guide/quickstart' }
        ]
      },
      {
        text: 'Using the API',
        items: [
          { text: 'Requests and errors', link: '/guide/requests' },
          { text: 'Keys and limits', link: '/guide/keys' },
          { text: 'Jobs', link: '/guide/jobs' },
          { text: 'Evaluations', link: '/guide/evaluations' },
          { text: 'Maia-2', link: '/guide/maia' },
          { text: 'Lichess data', link: '/guide/lichess-data' }
        ]
      },
      {
        text: 'Tools',
        items: [
          { text: 'Example client', link: '/guide/client' },
          { text: 'TypeScript types', link: '/reference/types' },
          { text: 'OpenAPI', link: '/reference/jobs/openapi' }
        ]
      },
      { text: 'API reference', items: [{ text: 'Overview', link: '/reference/' }] },
      ...groups.map((g) => ({
        text: g.title,
        collapsed: false,
        items: endpoints.filter((e) => e.group === g.id).map((e) => ({ text: e.title, link: `/reference/${e.id}` }))
      })),
      { text: 'About', items: [{ text: 'Sources and licences', link: '/sources' }] }
    ],
    outline: { level: [2, 3] },
    search: {
      provider: 'local',
      options: {
        // <Endpoint> is a Vue component, so its path would be missing from the index.
        _render(src, env, md) {
          const withPaths = src.replace(ENDPOINT_TAG, (_, id: string) => `\`${getEndpoint(id).method} ${getEndpoint(id).path}\``)
          return md.render(withPaths, env)
        }
      }
    },
    footer: { message: 'Not affiliated with Chess.com or Lichess.' }
  }
})

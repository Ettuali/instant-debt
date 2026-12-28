import { StrictMode } from 'react'
import { createRoot, hydrateRoot } from 'react-dom/client'
import { matchRoutes } from 'react-router-dom'
import './index.css'
import App from './App.jsx'
import { routes } from './routes/routes.jsx'
import { createAppRouter } from './routes/router.jsx'

/** Removes the static homepage SEO block (<!-- SEO:HOMEPAGE:START --> ... <!-- SEO:HOMEPAGE:END -->) from <head>. */
function removeStaticSeoBlock() {
  const isMarker = (n, which) => n.nodeType === Node.COMMENT_NODE && n.data.trim().startsWith(`SEO:HOMEPAGE:${which}`)
  const nodes = [...document.head.childNodes]
  const start = nodes.findIndex((n) => isMarker(n, 'START'))
  const end = nodes.findIndex((n) => isMarker(n, 'END'))
  if (start === -1 || end < start) return
  nodes.slice(start, end + 1).forEach((n) => n.remove())
}

/**
 * Production pages are prerendered (scripts/prerender.mjs), so the app hydrates the existing markup.
 * Lazy route modules for the current URL must be loaded first, otherwise the router would render its
 * fallback on the first pass and no longer match the server HTML.
 */
async function loadLazyMatches() {
  const lazy = (matchRoutes(routes, window.location) || []).filter((m) => m.route.lazy)
  await Promise.all(
    lazy.map(async (m) => {
      const mod = await m.route.lazy()
      Object.assign(m.route, { ...mod, lazy: undefined })
    }),
  )
}

async function start() {
  await loadLazyMatches()
  const container = document.getElementById('root')
  const app = (
    <StrictMode>
      <App router={createAppRouter()} />
    </StrictMode>
  )
  if (container.hasChildNodes()) {
    hydrateRoot(container, app)
  } else {
    // `vite dev` serves the bare index.html (nothing prerendered): drop its static homepage SEO block so the
    // route's own <Seo> tags are the only ones (no duplicates), then render normally.
    removeStaticSeoBlock()
    createRoot(container).render(app)
  }
}

start()

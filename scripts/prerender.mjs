/**
 * Build-time prerender (runs after `vite build` and `vite build --ssr`). Output is plain static files in dist/:
 *   /                -> index.html            /credit-card-settlement -> credit-card-settlement.html   (no trailing slash,
 *   /blogs/<slug>    -> blogs/<slug>.html      matching the canonical URLs; Cloudflare Pages serves these "pretty URLs")
 *   404.html         -> served by Pages with a real 404 status for unknown URLs
 *   sitemap.xml, robots.txt
 * No Node.js runtime is needed after deployment.
 */
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { loadEnv } from 'vite'

const root = process.cwd()
const dist = path.join(root, 'dist')
const env = loadEnv('production', root, 'VITE_')
const siteUrl = (process.env.VITE_SITE_URL || env.VITE_SITE_URL || '').replace(/\/$/, '')
if (!siteUrl) throw new Error('VITE_SITE_URL is not set. It is required for canonical URLs, sitemap.xml and robots.txt.')

const { render, staticPaths, blogPaths } = await import(pathToFileURL(path.join(root, 'dist-ssr', 'entry-server.js')).href)
const rawTemplate = fs.readFileSync(path.join(dist, 'index.html'), 'utf8')

/**
 * index.html carries the approved HOMEPAGE metadata between <!-- SEO:HOMEPAGE:START --> / <!-- SEO:HOMEPAGE:END --> so it is present
 * in the raw root HTML. Every route (including the homepage, 404 and thank-you) gets its own tags from <Seo>, so the block must be
 * removed from the template first: otherwise homepage tags would leak into other pages and duplicate the page's own.
 */
const SEO_BLOCK = /[ \t]*<!-- SEO:HOMEPAGE:START[\s\S]*?<!-- SEO:HOMEPAGE:END -->[ \t]*\r?\n?/g
const staticBlocks = rawTemplate.match(SEO_BLOCK) || []
if (staticBlocks.length !== 1) throw new Error(`index.html must contain exactly one SEO:HOMEPAGE block (found ${staticBlocks.length})`)
const staticSeo = staticBlocks[0]
const template = rawTemplate.replace(SEO_BLOCK, '')
if (/<title>|<meta (?:name="(?:description|robots)"|property="og:)|rel="canonical"/.test(template)) {
  throw new Error('Template still has SEO tags outside the SEO:HOMEPAGE block; they would duplicate every page\'s own tags')
}

/** Tag list as comparable "key => value" entries (title, meta name/property, canonical), entities decoded. */
const decode = (v) => v.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'")
function seoEntries(html) {
  const out = new Map()
  const add = (k, v) => {
    if (out.has(k)) throw new Error(`Duplicate SEO tag in homepage metadata: ${k}`)
    out.set(k, decode(v))
  }
  for (const m of html.matchAll(/<title>([\s\S]*?)<\/title>/g)) add('title', m[1])
  for (const m of html.matchAll(/<meta\s+(name|property)="([^"]+)"\s+content="([^"]*)"\s*\/?>/g)) add(`${m[1]}:${m[2]}`, m[3])
  for (const m of html.matchAll(/<link\s+rel="canonical"\s+href="([^"]*)"\s*\/?>/g)) add('canonical', m[1])
  return out
}
/** Fails the build if the static homepage block in index.html drifts from what <Seo> / seo.js generate for "/". */
function assertHomeSeoInSync(generatedHead) {
  const want = seoEntries(generatedHead)
  const got = seoEntries(staticSeo)
  const problems = []
  for (const [k, v] of want) if (!got.has(k)) problems.push(`missing in index.html: ${k}`)
  else if (got.get(k) !== v) problems.push(`differs: ${k}\n    index.html: ${got.get(k)}\n    seo config: ${v}`)
  for (const k of got.keys()) if (!want.has(k)) problems.push(`extra in index.html: ${k}`)
  if (problems.length) throw new Error(`Static homepage SEO in index.html is out of sync with src/config/seo.js + Seo.jsx:\n  - ${problems.join('\n  - ')}`)
  console.log(`homepage SEO block in index.html matches the SEO config (${got.size} tags)`)
}

/** React hoists <title>/<meta>/<link> to the very start of the rendered string; split them off into the document head. */
function splitHead(markup) {
  const head = []
  let rest = markup
  const hoisted = /^(?:<title>[\s\S]*?<\/title>|<(?:meta|link)\b[^>]*>)/
  for (let m = rest.match(hoisted); m; m = rest.match(hoisted)) {
    head.push(m[0])
    rest = rest.slice(m[0].length)
  }
  return { head: head.join(''), body: rest }
}

function buildDocument(markup) {
  const { head, body } = splitHead(markup)
  if (!/<title>/.test(head)) throw new Error('Rendered page has no <title>')
  const html = template
    .replace('</head>', `${head}</head>`)
    .replace('<div id="root"></div>', `<div id="root">${body}</div>`)
  if (!html.includes(body.slice(0, 40))) throw new Error('Could not inject rendered body into the template')
  return { html, head }
}

const fileFor = (urlPath) => (urlPath === '/' ? 'index.html' : `${urlPath.slice(1)}.html`)
const write = (rel, content) => {
  const file = path.join(dist, rel)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content)
}
const escapeXml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const paths = [...staticPaths, ...blogPaths()]
const indexable = []
for (const p of paths) {
  const { html, head } = buildDocument(await render(p))
  if (p === '/') assertHomeSeoInSync(head)
  write(fileFor(p), html)
  // Only URLs that are indexable and declare themselves canonical belong in the sitemap.
  const noindex = /<meta name="robots" content="[^"]*noindex/.test(head)
  const canonical = head.match(/<link rel="canonical" href="([^"]+)"/)?.[1]
  if (!noindex && canonical === `${siteUrl}${p === '/' ? '/' : p}`) indexable.push(canonical)
  console.log(`prerendered ${p.padEnd(32)} ${noindex ? 'noindex' : 'indexable'}`)
}

// 404.html: rendered from a URL no route claims, so the catch-all NotFound page is used.
write('404.html', buildDocument(await render('/__not-found__')).html)

write(
  'sitemap.xml',
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${indexable
    .map((u) => `  <url><loc>${escapeXml(u)}</loc></url>`)
    .join('\n')}\n</urlset>\n`,
)
// Nothing is disallowed: noindex pages must stay crawlable so search engines can read their noindex directive.
write('robots.txt', `User-agent: *\nAllow: /\n\nSitemap: ${siteUrl}/sitemap.xml\n`)
console.log(`sitemap.xml: ${indexable.length} URL(s); robots.txt written; 404.html written`)

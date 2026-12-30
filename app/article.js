// A whole Wikipedia article as simple blocks, with the links to other articles kept:
//   { type: 'h2' or 'h3', text }
//   { type: 'p' or 'li' or 'quote', parts: ['words', ['linked words', 'Article title'], ...] }
//   { type: 'photo', src, alt, parts }
import { wikiOf, beside, articleLink } from './wiki.js'
export { articleLink }

const KEEP = 'strambo-stories' // articles for your own flight, to read without wifi
const FORM = '2' // raise when the blocks change, so that kept ones are fetched again

// Lists of sources and links, which are no use for reading
const SKIP = /^(references?|notes?|footnotes|citations?|sources?|bibliography|works cited|further reading|external links|see also|general references|notes and references|references and notes|gallery|explanatory notes|literature)$/i
const NOISE = 'style, script, link, meta, table, sup.reference, .mw-ref, .mw-references-wrap, .reflist, .navbox, .infobox, .hatnote, .ambox, .metadata, .noprint, .shortdescription, .IPA, .ext-phonos, .rt-commentedText .IPA, .sidebar, .gallery, .toc, .mw-editsection, .portalbox, .sistersitebox, .error, .mw-kartographer-maplink, #coordinates, .geo-nondefault, .geo-multi-punct, [style*="display:none"], [style*="display: none"]'

const read = new Map()
/** { title, blocks }. With `keep` it stays on the device. */
export function article(title, { keep = false } = {}) {
  if (!read.has(title)) {
    const loading = load(title, keep)
    read.set(title, loading)
    loading.catch(() => read.delete(title))
  }
  return read.get(title)
}

async function load(title, keep) {
  const cache = 'caches' in window ? await caches.open(KEEP).catch(() => null) : null
  const key = keyFor(title)
  const kept = await cache?.match(key)
  if (kept) return kept.json()
  const { host, name } = wikiOf(title)
  const response = await ask(`${host}/api/rest_v1/page/html/${encodeURIComponent(name.replaceAll(' ', '_'))}`)
  const page = new DOMParser().parseFromString(await response.text(), 'text/html')
  const lead = pictureOf([...page.querySelectorAll('.infobox img')].find((image) => image.getAttribute('width') >= 180 && PHOTO.test(image.getAttribute('src'))))
  const result = { title: beside(title, page.title.replace(/<[^>]+>/g, '') || name), lead, blocks: blocksOf(page) }
  // Links lead on in the same language
  if (beside(title, '')) for (const { parts = [] } of result.blocks) for (const part of parts) if (Array.isArray(part)) part[1] = beside(title, part[1])
  if (!result.blocks.some((block) => block.type === 'p')) throw new Error('The article is empty')
  if (keep) await cache?.put(key, new Response(JSON.stringify(result))).catch(() => {})
  return result
}

const keyFor = (title) => `${location.origin}/stories/${FORM}/${encodeURIComponent(title)}`

/** Keeps the articles of these places on the device, and drops the rest. Calls onEach after each one. */
export async function keepArticles(titles, onEach = () => {}) {
  if ('caches' in window) {
    const cache = await caches.open(KEEP)
    const wanted = new Set(titles.map(keyFor))
    for (const request of await cache.keys()) if (!wanted.has(request.url)) await cache.delete(request)
  }
  const waiting = [...titles]
  const missing = []
  const next = async () => {
    for (let title; (title = waiting.shift());) {
      try {
        const page = await article(title, { keep: true })
        onEach(title, page)
      } catch (error) {
        console.warn(`${title}: ${error.message}`)
        missing.push(title)
        onEach(title, null)
      }
    }
  }
  await Promise.all([next(), next(), next()])
  return missing
}

// Wikipedia asks fast readers to slow down, and says for how long
async function ask(url, tries = 4) {
  let response
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(20000) })
  } catch (error) { // some refusals look like a lost connection from here
    if (!navigator.onLine || tries <= 2) throw error
  }
  if (response?.ok) return response
  if (response && (response.status !== 429 || tries <= 1)) throw new Error(`Wikipedia answered ${response.status}`)
  const seconds = Math.min(20, Number(response?.headers.get('retry-after')) || 4)
  await new Promise((resolve) => setTimeout(resolve, seconds * 1000))
  return ask(url, tries - 1)
}

const PHOTO = /\.(jpe?g|webp)/i
/** { src, width, height } of a picture, in a size that is sharp in the panel */
function pictureOf(image) {
  if (!image) return null
  const [width, height, full] = ['width', 'height', 'data-file-width'].map((name) => Number(image.getAttribute(name)))
  const src = new URL(image.getAttribute('src'), 'https://en.wikipedia.org').href
  // Up to 960 wide the photo itself is sharper than the small one in the page
  const itself = full && full <= 960 && /\/thumb\/.*\.jpe?g$/i.test(src)
  const sharp = itself ? src.replace('/thumb/', '/').replace(/\/[^/]+$/, '') : full > 960 ? src.replace(/\/\d+px-/, '/960px-') : src
  const shown = Math.min(full || width, 960)
  return { src: sharp, width: shown, height: Math.round((height / width) * shown) }
}

export function blocksOf(page) {
  for (const element of page.querySelectorAll(NOISE)) element.remove()
  const blocks = []
  let skipping = false
  const walk = (parent) => {
    for (const element of parent.children) {
      const tag = element.localName
      if (tag === 'h2' || tag === 'h3' || tag === 'h4') {
        const text = element.textContent.trim()
        if (tag === 'h2' || !skipping) skipping = SKIP.test(text)
        if (!skipping && text) blocks.push({ type: tag === 'h2' ? 'h2' : 'h3', text })
      } else if (skipping && tag !== 'section' && tag !== 'div') continue
      else if (tag === 'p') add('p', element)
      else if (tag === 'blockquote') add('quote', element)
      else if (tag === 'ul' || tag === 'ol' || tag === 'dl') {
        for (const item of element.children) add('li', item)
      } else if (tag === 'figure') photo(element)
      else if (tag === 'section' || tag === 'div') walk(element)
    }
  }
  const add = (type, element) => {
    const parts = partsOf(element)
    if (parts.length) blocks.push({ type, parts })
  }
  const photo = (element) => {
    const image = element.querySelector('img')
    const width = Number(image?.getAttribute('width'))
    if (skipping || !image || width < 120 || !PHOTO.test(image.getAttribute('src'))) return
    const caption = element.querySelector('figcaption')
    blocks.push({ type: 'photo', ...pictureOf(image), parts: caption ? partsOf(caption) : [] })
  }
  walk(page.body)
  // A heading with nothing under it goes too
  return blocks.filter((block, i) => {
    if (!/^h/.test(block.type)) return true
    const next = blocks.slice(i + 1).find((other) => block.type === 'h3' || other.type !== 'h3')
    return next && !/^h/.test(next.type) || (block.type === 'h2' && blocks[i + 1] && blocks[i + 1].type !== 'h2')
  })
}

/** The words of an element. Links to other articles stay links, everything else becomes plain text. */
function partsOf(element) {
  const parts = []
  const walk = (node) => {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) parts.push(child.data)
      else if (child.nodeType !== 1) continue
      else if (child.localName === 'br') parts.push(' ')
      else {
        const to = child.localName === 'a' ? titleOf(child.getAttribute('href')) : null
        if (to && child.textContent.trim()) parts.push([child.textContent.replace(/\s+/g, ' '), to])
        else walk(child)
      }
    }
  }
  walk(element)
  const joined = []
  for (const part of parts) {
    if (typeof part === 'string' && typeof joined.at(-1) === 'string') joined[joined.length - 1] += part
    else joined.push(part)
  }
  const tidy = joined.map((part) => (typeof part === 'string' ? part.replace(/\s+/g, ' ')
    .replace(/\(\s*[;,\s]*\)/g, '').replace(/\(\s*[;,]\s*/g, '(').replace(/\s*[;,]\s*\)/g, ')').replace(/ {2,}/g, ' ').replace(/ ([,.;:)])/g, '$1') : part)).filter((part) => part !== '')
  if (typeof tidy[0] === 'string') tidy[0] = tidy[0].trimStart()
  if (typeof tidy.at(-1) === 'string') tidy[tidy.length - 1] = tidy.at(-1).trimEnd()
  const words = tidy.map((part) => (typeof part === 'string' ? part : part[0])).join('')
  return /[\p{L}\d]/u.test(words) ? tidy.filter((part) => part !== '') : []
}

function titleOf(address) {
  if (!address?.startsWith('./')) return null
  const [path, query] = address.slice(2).split('#')[0].split('?')
  if (!path || /redlink=1/.test(query ?? '')) return null
  const title = decodeURIComponent(path).replaceAll('_', ' ')
  return /^(File|Image|Help|Wikipedia|Category|Template|Portal|Special|Talk|User|Draft|Module|MediaWiki):/i.test(title) ? null : title
}

/** The first blocks of an article, up to about this many words, ending after a whole block */
export function shorten(blocks, limit) {
  let words = 0
  const out = []
  for (const block of blocks) {
    if (words >= limit) break
    out.push(block)
    if (block.parts) words += block.parts.map((part) => (typeof part === 'string' ? part : part[0])).join('').split(/\s+/).length
  }
  while (/^h/.test(out.at(-1)?.type)) out.pop()
  return out
}

const lettersIn = (blocks) => blocks.reduce((sum, { parts = [] }) => sum + wordsOf(parts).length, 0)
export const wordsOf = (parts) => parts.map((part) => (typeof part === 'string' ? part : part[0])).join('')

/**
 * The part of an article to read after its summary, or null when that would only say the same again.
 * An article opens with a summary of its own, so reading goes on at the first section. An article that is
 * little more than its opening goes on after the first paragraph, unless the opening was shown in full.
 */
export function restOf({ blocks }, { openingShown = false } = {}) {
  const first = blocks.findIndex(({ type }) => type === 'h2')
  const sections = first < 0 ? [] : blocks.slice(first)
  if (lettersIn(sections) >= 400) return sections
  const paragraph = blocks.findIndex(({ type }) => type === 'p')
  const rest = openingShown ? sections : blocks.slice(paragraph + 1)
  return lettersIn(rest) >= 200 ? rest : null
}

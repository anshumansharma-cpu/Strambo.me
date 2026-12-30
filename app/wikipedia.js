// The words and the photo for each place, from Wikipedia
import { factIn } from './facts.js'
import { haversineKm } from './geo.js'
import { wikiOf, beside } from './wiki.js'

const BATCH = 20 // the most the API gives at a time

/** Adds text to every place that has none yet. Returns how many still go without. */
export async function addStories(places) {
  const waiting = places.filter((place) => !place.long)
  const languages = [...new Set(waiting.map((place) => wikiOf(place.title).lang))]
  const batches = languages.flatMap((lang) => {
    const same = waiting.filter((place) => wikiOf(place.title).lang === lang)
    return Array.from({ length: Math.ceil(same.length / BATCH) }, (_, i) => same.slice(i * BATCH, (i + 1) * BATCH))
  })
  const next = async () => {
    for (let batch; (batch = batches.shift());) await addTo(batch)
  }
  await Promise.all([next(), next(), next()])
  return places.filter((place) => !place.long).length
}

async function addTo(batch) {
  try {
    const pages = await fetchPages(batch.map((place) => place.title))
    for (const place of batch) {
      const page = pages.get(place.title)
      if (!page?.extract) continue
      const english = wikiOf(place.title).lang === 'en'
      place.about = english ? capitalise(page.description ?? '') : capitalise(place.says ?? '')
      place.long = longFrom(page.extract)
      // What is odd about it comes first. Only without that, how the article opens.
      if (!english) place.teaser = place.about // in English, until the summary is there
      else place.teaser = place.fact || factIn(place.long.split(/\n+/), place.name) || teaserFrom(page.extract, page.description)
      place.photo = page.thumbnail?.source ?? null
      place.coord = finest(place.coord, page.coordinates?.[0])
    }
  } catch (error) {
    console.warn('Wikipedia did not answer:', error.message)
  }
}

// Some of our points are rounded to a whole minute, which is up to a kilometre off. Then the point
// in the article is better, if it is finer than that.
const minuteOnly = (coord) => coord.every((degrees) => Math.abs(degrees * 60 - Math.round(degrees * 60)) < 0.0035)
export function finest(coord, page) {
  if (!coord || !page || !minuteOnly(coord)) return coord
  const other = [page.lon, page.lat]
  return minuteOnly(other) || haversineKm(coord, other) > 5 ? coord : other
}

const MOST_PHOTOS = 30 // for one place
const NOT_A_VIEW = /map|mapa|karte|locat|flag|coat|logo|portrait|plan/i

/** All the photos in the article of each place, as `photos`: [{ src, small, caption }], the main one first. */
export async function addPhotos(places) {
  const waiting = places.filter((place) => place.long && place.photos === undefined)
  const next = async () => {
    for (let place; (place = waiting.shift());) {
      try {
        const { host, name } = wikiOf(place.title)
        const response = await fetch(`${host}/api/rest_v1/page/media-list/${encodeURIComponent(name.replaceAll(' ', '_'))}`, { signal: AbortSignal.timeout(12000) })
        if (response.status === 429) return // enough for now, the rest can wait for another visit
        if (!response.ok) continue
        const { items = [] } = await response.json()
        place.photos = photosFrom(items, place.photo)
      } catch { return }
    }
  }
  await Promise.all([next(), next(), next()])
}

export function photosFrom(items, main) {
  const photos = new Map(main ? [[fileOf(main), { src: main, small: main, caption: '' }]] : [])
  for (const { type, title, srcset, caption, showInGallery } of items) {
    if (type !== 'image' || !srcset?.length || showInGallery === false) continue
    const src = new URL(srcset.at(-1).src, 'https://en.wikipedia.org').href
    const file = fileOf(src)
    const words = (caption?.text ?? '').replace(/\s+/g, ' ').trim()
    const known = photos.get(file)
    if (known) known.caption ||= words
    else if (photos.size < MOST_PHOTOS && /\.jpe?g$/i.test(title) && !NOT_A_VIEW.test(title)) {
      photos.set(file, { src, small: smaller(new URL(srcset[0].src, 'https://en.wikipedia.org').href), caption: words })
    }
  }
  return [...photos.values()]
}

// 330 pixels is one of the sizes that Wikimedia keeps ready
const smaller = (address) => address.replace(/\/(\d+)px-/, (size, width) => (width > 330 ? '/330px-' : size))

/** The name of a photo's file, which is the same in every size, such as The_Temple.jpg */
export function fileOf(address) {
  const name = address.match(/\/(?:thumb\/)?\w\/\w\w\/([^/?]+)/)?.[1] ?? address
  try { return decodeURIComponent(name) } catch { return name }
}

const summaries = new Map()
/** The start of an article in a few sentences: { title, about, text, photo }, or null when it has no text */
export function summary(title) {
  if (!summaries.has(title)) {
    const loading = fetchPages([title]).then((pages) => {
      const page = pages.get(title)
      const text = teaserFrom(page?.extract, page?.description, 300)
      return text ? { title: beside(title, page.title), about: capitalise(page.description ?? ''), text, photo: page.thumbnail ? smaller(page.thumbnail.source) : null } : null
    })
    summaries.set(title, loading)
    loading.catch(() => summaries.delete(title))
  }
  return summaries.get(title)
}

/** Map of title -> page. All of the titles are in the same Wikipedia. */
async function fetchPages(titles) {
  const { host } = wikiOf(titles[0])
  const query = new URLSearchParams({
    action: 'query', format: 'json', formatversion: '2', redirects: '1', origin: '*',
    prop: 'extracts|pageimages|description|coordinates', colimit: '50', exintro: '1', explaintext: '1', exlimit: '20',
    pilimit: '20', pithumbsize: '960', titles: titles.map((title) => wikiOf(title).name).join('|'),
  })
  const ask = () => fetch(`${host}/w/api.php?${query}`, { signal: AbortSignal.timeout(12000) })
  let response = await ask()
  if (response.status === 429) { // too many readers on this connection, so wait a moment
    await new Promise((resolve) => setTimeout(resolve, 2500))
    response = await ask()
  }
  if (!response.ok) throw new Error(`status ${response.status}`)
  const { query: result = {} } = await response.json()
  const pages = new Map((result.pages ?? []).map((page) => [page.title, page]))
  // Follow each title through its spelling fixes and redirects to the page it ended on
  const next = new Map([...(result.normalized ?? []), ...(result.redirects ?? [])].map(({ from, to }) => [from, to]))
  return new Map(titles.map((title) => {
    let end = wikiOf(title).name
    for (let hops = 0; next.has(end) && hops < 5; hops++) end = next.get(end)
    return [title, pages.get(end)]
  }))
}

/** First sentences up to ~maxChars, without cutting mid-sentence where possible. */
export function teaserFrom(extract, description = '', maxChars = 220) {
  const text = cleanExtract(extract)
  if (!text) return description ? capitalise(description) + '.' : ''
  const sentences = []
  let rest = text
  while (rest) {
    const e = sentenceEnd(rest)
    sentences.push(rest.slice(0, e))
    rest = rest.slice(e)
  }
  let out = ''
  for (const s of sentences) {
    if ((out + s).length > maxChars && out) break
    out += s
  }
  if (out.length > maxChars + 60) out = out.slice(0, maxChars).replace(/\s+\S*$/, '') + '…'
  return out.trim()
}

export function longFrom(extract, maxChars = 2400) {
  const text = cleanExtract(extract)
  if (text.length <= maxChars) return text
  const cut = text.slice(0, maxChars)
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('.\n'))
  return (end > maxChars * 0.6 ? cut.slice(0, end + 1) : cut + '…').trim()
}

function cleanExtract(s) {
  let text = String(s ?? '').replace(/\r/g, '')
  // Lead sentences are full of "(French: …; IPA …)" asides. Drop every
  // bracketed group in the first sentence, and anywhere else drop the ones
  // that are pronunciations or other-language names.
  const firstEnd = sentenceEnd(text)
  text = stripGroups(text.slice(0, firstEnd), () => true) + stripGroups(text.slice(firstEnd), (g) => ASIDE.test(g))
  return text
    .replace(/\s+([,.;:])/g, '$1')
    .replace(/ {2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

const ASIDE = /[ˈˌəʁɛɔʊʃʒθðŋ]|\blisten\b|\bpronounced\b|\bIPA\b|^\W*(?:[A-Z][a-z]+(?: [A-Z][a-z]+)?|US|UK|lit\.)\s*:/

// Remove balanced (...) and [...] groups for which keep() is true.
function stripGroups(text, drop) {
  let out = ''
  let i = 0
  while (i < text.length) {
    const c = text[i]
    if (c === '(' || c === '[') {
      let depth = 0, j = i
      for (; j < text.length; j++) {
        if (text[j] === '(' || text[j] === '[') depth++
        else if (text[j] === ')' || text[j] === ']') { depth--; if (depth === 0) break }
      }
      if (j < text.length) {
        const inner = text.slice(i + 1, j)
        if (drop(inner)) { out = out.replace(/\s+$/, ''); i = j + 1; continue }
      }
    }
    out += c
    i++
  }
  return out
}

// Index just past the first sentence, ignoring full stops inside brackets and
// common abbreviations (St., Mt., O.S.).
function sentenceEnd(text) {
  let depth = 0
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '(' || c === '[') depth++
    else if ((c === ')' || c === ']') && depth > 0) depth--
    else if (c === '.' && depth === 0 && /\s/.test(text[i + 1] ?? ' ')) {
      const word = text.slice(Math.max(0, i - 4), i)
      if (/\b(St|Mt|Dr|Mr|Mrs|ca|c|O\.S|N\.S)$/.test(word)) continue
      return i + 1
    }
  }
  return text.length
}

const capitalise = (s) => s.charAt(0).toUpperCase() + s.slice(1)

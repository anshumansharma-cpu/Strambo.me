// Finds the places along a route, off the main thread so the page stays smooth.
// In:  { from: [lon, lat], to: [lon, lat], path: [[lon, lat], ...] or null, likes: ['castles', ...], wish (see wish.js), seed }
// The places of the whole world are in small tiles (data/places/), and only those along the route are loaded.
// A second set of tiles (data/places/quiet/) has places with little to read. They load when someone asks for something
// or when a long stretch would stay empty.
// Out: { count } once the places are loaded, then { places, km, nearby }, or { error }
import { tripLine, cumulativeKm, samplePoints, locateOnLine, simplify } from './geo.js'
import { selectPlaces, defaultLimit } from './score.js'
import { stampFor, kindOf } from './likes.js'
import { oddness } from './facts.js'
import { finder, searchAlong } from './wish.js'
import { fillIn } from './sources.js'

const CORRIDOR_KM = 15 // either side of the route
const WIDE_KM = 30 // in a long gap a place may be this far away
const GAP_KM = 250 // a stretch this long without a place is a gap
const TOLD = 1 // how odd a fact must be to count as a surprise

const FOLDER = new URL('../data/places/', import.meta.url)
async function get(name) {
  const response = await fetch(new URL(name, FOLDER))
  if (!response.ok) throw new Error('The list of places did not load')
  return response
}

const wrap = (lon) => ((((lon + 180) % 360) + 360) % 360) - 180

const FINE = 4 // cells to a degree, small so that only the tiles right along the route load
const cellAt = (lon, lat) => Math.floor(lon * FINE) + ',' + Math.floor(lat * FINE)

/** The cells within reach of the route, as cellAt names them. With `spans`, only of these stretches: [[from km, to km], ...] */
function cellsAlong(line, reach, spans = [[0, Infinity]]) {
  const cells = new Set()
  const add = (lon, lat) => {
    const dLat = reach / 111
    const dLon = Math.min(180, reach / (111 * Math.max(0.02, Math.cos((lat * Math.PI) / 180))))
    for (let x = Math.floor((lon - dLon) * FINE); x <= Math.floor((lon + dLon) * FINE); x++) {
      for (let y = Math.floor((lat - dLat) * FINE); y <= Math.floor((lat + dLat) * FINE); y++) cells.add(cellAt(wrap(x / FINE), y / FINE))
    }
  }
  for (const { km, coord } of samplePoints(line, reach / 2)) if (spans.some(([from, to]) => km >= from && km <= to)) add(...coord)
  return cells
}

/** Whether a tile (its corner and its size, in degrees) has one of the cells */
function touches([x, y, size], cells) {
  for (let i = Math.floor(x * FINE); i < (x + size) * FINE; i++) {
    for (let j = Math.floor(y * FINE); j < (y + size) * FINE; j++) if (cells.has(i + ',' + j)) return true
  }
  return false
}

export function tilesFor(line, index, spans) {
  const cells = cellsAlong(line, WIDE_KM, spans)
  return index.tiles.flatMap((tile, i) => (touches(tile, cells) ? [i] : []))
}

async function loadPlaces(line, folder = '', spans) {
  const index = await (await get(`${folder}index.json`)).json()
  const tiles = await Promise.all(tilesFor(line, index, spans).map(async (i) => {
    const response = await get(`${folder}${i}.json.gz`)
    return JSON.parse(await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).text())
  }))
  return { rows: tiles.flat(), subjects: index.subjects }
}

/** The stretches of the route that have no place for longer than a gap may be */
export function emptyIn({ km, places }) {
  const stops = [0, ...places.map((place) => place.at), km]
  return stops.slice(1).map((end, i) => [stops[i], end]).filter(([start, end]) => end - start > GAP_KM)
}

export function choose({ from, to, path, likes, wish, seed = 0 }, { rows, quiet = [], subjects: names, hits = new Map() }) {
  const says = finder(wish?.words ?? [])
  const line = tripLine({ from, to, path })
  const routeKm = cumulativeKm(line).at(-1)
  const thin = simplify(line, 0.5)
  const thinCum = cumulativeKm(thin)
  const cells = cellsAlong(line, WIDE_KM)

  const near = []
  const spare = [] // for the gaps
  const add = ([q, lon, lat, sitelinks, name, title, about, heritage, told, kilobytes, more], hushed) => {
    if (!cells.has(cellAt(lon, lat))) return
    const { distanceKm, alongKm, side } = locateOnLine(thin, [lon, lat], thinCum)
    if (distanceKm > WIDE_KM) return
    const odd = told ? oddness(told) : 0
    if (odd <= -4) return // too grim for a plane
    const fact = told && odd >= TOLD ? told : undefined
    const subjects = about.map((i) => names[i])
    // How well it fits what was typed: its name or subject says so, or its article is about it
    const { s: source, t: words, a, p: file, u: page, l: lang } = more ?? {}
    const rank = source ? undefined : hits.get(title || name)
    const fits = !wish ? 0 : says(name) ? 4 : [fact, a, words].some((text) => text && says(text)) || subjects.some((subject) => wish.subjects.includes(subject)) ? 3 : rank < 10 ? 2 : rank >= 10 ? 1 : 0
    const wished = hushed && fits > 1 ? fits - 1 : fits // the ones with more to read come first
    const id = typeof q === 'string' ? q : 'Q' + q
    const place = { qid: id, name, title: source ? id : (lang ? `${lang}:` : '') + (title || name), source, words, says: a, file, page, quiet: hushed, coord: [lon, lat], sitelinks, subjects, heritage: Boolean(heritage), fact, kilobytes,
      liked: subjects.some((subject) => likes.includes(subject)), wished, distanceKm, alongKm, side }
    if (distanceKm <= CORRIDOR_KM && !hushed) near.push(place)
    spare.push(place)
  }
  for (const row of rows) add(row, false)
  for (const row of quiet) add(row, true)

  const limit = defaultLimit(routeKm)
  const most = Math.max(limit, Math.min(70, Math.round(routeKm / 160)))
  const places = selectPlaces(near, spare, { routeKm, limit, most, gapKm: GAP_KM, seed })
  return {
    km: Math.round(routeKm),
    nearby: near.length,
    missed: Boolean(hits.missed),
    places: places.map((p) => fillIn({
      id: p.qid, name: p.name, title: p.source ? undefined : p.title, source: p.source, words: p.words, says: p.says, file: p.file, page: p.page, coord: p.coord,
      at: Math.round(p.alongKm), off: Math.round(p.distanceKm), side: p.side,
      fact: p.fact, liked: p.liked, wished: p.wished > 0, heritage: p.heritage, kind: kindOf(p.subjects), stamp: stampFor(p.qid, p.subjects),
    })),
  }
}

if (typeof self !== 'undefined') self.onmessage = async ({ data }) => {
  try {
    const line = tripLine(data)
    const loaded = await loadPlaces(line)
    self.postMessage({ count: loaded.rows.length })
    const quiet = (spans) => loadPlaces(line, 'quiet/', spans).then((more) => { loaded.quiet = more.rows }).catch((error) => console.warn(error.message))
    if (data.wish) [loaded.hits] = await Promise.all([searchAlong(line, data.wish.words, WIDE_KM), quiet()])
    let chosen = choose(data, loaded)
    const empty = emptyIn(chosen)
    if (!data.wish && empty.length) {
      await quiet(empty)
      chosen = choose(data, loaded)
    }
    self.postMessage(chosen)
  } catch (error) {
    self.postMessage({ error: String(error?.message ?? error) })
  }
}

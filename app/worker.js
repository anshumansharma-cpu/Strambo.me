// Finds the places along a route, off the main thread so the page stays smooth.
// In:  { from: [lon, lat], to: [lon, lat], path: [[lon, lat], ...] or null, likes: ['castles', ...], wish (see wish.js), seed }
// The places of the whole world are in small tiles (data/places/), and only those along the route are loaded.
// Out: { count } once the places are loaded, then { places, km, nearby }, or { error }
import { tripLine, cumulativeKm, samplePoints, locateOnLine, simplify } from './geo.js'
import { selectPlaces, defaultLimit } from './score.js'
import { stampFor, kindOf } from './likes.js'
import { oddness } from './facts.js'
import { finder, searchAlong } from './wish.js'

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

/** The one-degree cells within reach of the route, as 'lon,lat' */
function cellsAlong(line, reach) {
  const cells = new Set()
  const add = (lon, lat) => {
    const dLat = reach / 111
    const dLon = Math.min(180, reach / (111 * Math.max(0.02, Math.cos((lat * Math.PI) / 180))))
    for (let x = Math.floor(lon - dLon); x <= Math.floor(lon + dLon); x++) {
      for (let y = Math.floor(lat - dLat); y <= Math.floor(lat + dLat); y++) cells.add(wrap(x) + ',' + y)
    }
  }
  for (const { coord } of samplePoints(line, reach / 2)) add(...coord)
  return cells
}

/** Whether a tile (its corner and its size, in degrees) has one of the cells */
function touches([x, y, size], cells) {
  for (let lon = Math.floor(x); lon < x + size; lon++) {
    for (let lat = Math.floor(y); lat < y + size; lat++) if (cells.has(lon + ',' + lat)) return true
  }
  return false
}

export function tilesFor(line, index) {
  const cells = cellsAlong(line, WIDE_KM)
  return index.tiles.flatMap((tile, i) => (touches(tile, cells) ? [i] : []))
}

async function loadPlaces(line) {
  const index = await (await get('index.json')).json()
  const tiles = await Promise.all(tilesFor(line, index).map(async (i) => {
    const response = await get(`${i}.json.gz`)
    return JSON.parse(await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).text())
  }))
  return { rows: tiles.flat(), subjects: index.subjects }
}

export function choose({ from, to, path, likes, wish, seed = 0 }, { rows, subjects: names, hits = new Map() }) {
  const says = finder(wish?.words ?? [])
  const line = tripLine({ from, to, path })
  const routeKm = cumulativeKm(line).at(-1)
  const thin = simplify(line, 0.5)
  const thinCum = cumulativeKm(thin)
  const cells = cellsAlong(line, WIDE_KM)

  const near = []
  const spare = [] // for the gaps
  for (const [q, lon, lat, sitelinks, name, title, about, heritage, told, kilobytes] of rows) {
    if (!cells.has(Math.floor(lon) + ',' + Math.floor(lat))) continue
    const { distanceKm, alongKm, side } = locateOnLine(thin, [lon, lat], thinCum)
    if (distanceKm > WIDE_KM) continue
    const odd = told ? oddness(told) : 0
    if (odd <= -4) continue // too grim for a plane
    const fact = told && odd >= TOLD ? told : undefined
    const subjects = about.map((i) => names[i])
    // How well it fits what was typed: its name or subject says so, or its article is about it
    const rank = hits.get(title || name)
    const wished = !wish ? 0 : says(name) ? 4 : (fact && says(fact)) || subjects.some((subject) => wish.subjects.includes(subject)) ? 3 : rank < 10 ? 2 : rank >= 10 ? 1 : 0
    const place = { qid: 'Q' + q, name, title: title || name, coord: [lon, lat], sitelinks, subjects, heritage: Boolean(heritage), fact, kilobytes,
      liked: subjects.some((subject) => likes.includes(subject)), wished, distanceKm, alongKm, side }
    if (distanceKm <= CORRIDOR_KM) near.push(place)
    spare.push(place)
  }

  const limit = defaultLimit(routeKm)
  const most = Math.max(limit, Math.min(70, Math.round(routeKm / 160)))
  const places = selectPlaces(near, spare, { routeKm, limit, most, gapKm: GAP_KM, seed })
  return {
    km: Math.round(routeKm),
    nearby: near.length,
    missed: Boolean(hits.missed),
    places: places.map((p) => ({
      id: p.qid, name: p.name, title: p.title, coord: p.coord,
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
    if (data.wish) loaded.hits = await searchAlong(line, data.wish.words, WIDE_KM)
    self.postMessage(choose(data, loaded))
  } catch (error) {
    self.postMessage({ error: String(error?.message ?? error) })
  }
}

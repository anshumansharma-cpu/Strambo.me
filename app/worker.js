// Finds the places along a route, off the main thread so the page stays smooth.
// In:  { from: [lon, lat], to: [lon, lat], path: [[lon, lat], ...] or null, likes: ['castles', ...] }
// Out: { count } once the places are loaded, then { places, km }, or { error }
import { tripLine, cumulativeKm, samplePoints, haversineKm, locateOnLine, simplify } from './geo.js'
import { scorePlace, selectPlaces, defaultLimit } from './score.js'
import { LIKES, stampFor, kindOf } from './likes.js'

const CORRIDOR_KM = 30 // either side of the route
const LIKED = 0.45 // added to the score of something you picked
const PLAIN_TOWN = 0.12 // taken off, so that towns do not crowd out the odd and the old

let loading
// The file holds every place in the world with a well-covered Wikipedia article
function loadPlaces() {
  loading ??= (async () => {
    const response = await fetch(new URL('../data/places.json.gz', import.meta.url))
    if (!response.ok) throw new Error('The list of places did not load')
    const text = await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).text()
    const { items } = JSON.parse(text)
    const grid = new Map() // one-degree cells
    for (const row of items) {
      const key = Math.floor(row[1]) + ',' + Math.floor(row[2])
      if (!grid.has(key)) grid.set(key, [])
      grid.get(key).push(row)
    }
    return { grid, count: items.length }
  })()
  loading.catch(() => { loading = null }) // so that a later search tries again
  return loading
}

function near(line, grid) {
  const reach = CORRIDOR_KM * 1.5
  const found = new Map()
  for (const { coord: [lon, lat] } of samplePoints(line, CORRIDOR_KM)) {
    const dLat = reach / 111
    const dLon = reach / (111 * Math.max(0.05, Math.cos((lat * Math.PI) / 180)))
    for (let x = Math.floor(lon - dLon); x <= Math.floor(lon + dLon); x++) {
      for (let y = Math.floor(lat - dLat); y <= Math.floor(lat + dLat); y++) {
        const wrapped = ((((x + 180) % 360) + 360) % 360) - 180
        for (const row of grid.get(wrapped + ',' + y) ?? []) {
          if (!found.has(row[0]) && haversineKm([lon, lat], [row[1], row[2]]) <= reach) found.set(row[0], row)
        }
      }
    }
  }
  return [...found.values()]
}

export function choose({ from, to, path, likes }, grid) {
  const line = tripLine({ from, to, path })
  const cum = cumulativeKm(line)
  const routeKm = cum.at(-1)
  const thin = simplify(line, 0.5)
  const thinCum = cumulativeKm(thin)
  const liked = new Set(likes.flatMap((like) => LIKES[like]?.classes ?? []))

  const scored = []
  for (const [q, lon, lat, sitelinks, name, title, classes, heritage] of near(line, grid)) {
    if (!classes.length && sitelinks > 250) continue // continents and countries
    if (/^\p{Ll}/u.test(name)) continue // events without a proper name
    const at = locateOnLine(thin, [lon, lat], thinCum)
    if (at.distanceKm > CORRIDOR_KM) continue
    const place = {
      qid: 'Q' + q, name, title: title || name, coord: [lon, lat], sitelinks,
      instances: classes.map((id) => 'Q' + id), heritage: heritage ? ['Q9259'] : [],
      distanceKm: at.distanceKm, alongKm: at.alongKm, side: at.side,
    }
    const result = scorePlace(place, { radiusKm: CORRIDOR_KM, routeKm })
    if (!result) continue
    const plain = ['Town', 'Place'].includes(kindOf(place.instances)) && !heritage
    const match = classes.some((id) => liked.has(id))
    scored.push({ ...place, ...result, liked: match, score: result.score + (match ? LIKED : 0) - (plain ? PLAIN_TOWN : 0) })
  }

  const places = selectPlaces(scored, { limit: defaultLimit(routeKm), routeKm })
  return {
    km: Math.round(routeKm),
    nearby: scored.length,
    places: places.map((p) => ({
      id: p.qid, name: p.name, title: p.title, coord: p.coord,
      at: Math.round(p.alongKm), off: Math.round(p.distanceKm), side: p.side,
      liked: p.liked, heritage: p.worldHeritage, kind: kindOf(p.instances), stamp: stampFor(p.qid, p.instances),
    })),
  }
}

self.onmessage = async ({ data }) => {
  try {
    const { grid, count } = await loadPlaces()
    self.postMessage({ count })
    self.postMessage(choose(data, grid))
  } catch (error) {
    self.postMessage({ error: String(error?.message ?? error) })
  }
}

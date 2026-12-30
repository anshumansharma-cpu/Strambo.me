// Finds the places along a route, off the main thread so the page stays smooth.
// In:  { from: [lon, lat], to: [lon, lat], path: [[lon, lat], ...] or null, likes: ['castles', ...] }
// Three lists: the well-known places, places Wikipedia's editors once told a surprising fact about,
// and little-known places in the empty parts of the world. The last ones only fill long gaps.
// Out: { count } once the places are loaded, then { places, km }, or { error }
import { tripLine, cumulativeKm, samplePoints, haversineKm, locateOnLine, simplify } from './geo.js'
import { scorePlace, selectPlaces, defaultLimit } from './score.js'
import { LIKES, stampFor, kindOf } from './likes.js'
import { oddness } from './facts.js'

const CORRIDOR_KM = 30 // either side of the route
const LIKED = 0.45 // added to the score of something you picked
const FACT_KM = 50 // a place with a surprising fact may be a little further away
const FACT = 0.35 // added for a surprising fact, and up to ODD more for how odd it is
const ODD = 0.6
const SMALL = 0.15 // added when few people would look it up
const PLAIN_TOWN = 0.35 // taken off, so that cities do not crowd out the odd and the old

const WIDE_KM = 80 // in a long gap a place may be this far away. From a plane you see much further than that
const GAP_KM = 250 // a stretch this long without a place is a gap
const LONG_KM = 3000 // on flights longer than this, no region gets more than two places in 150 km
const REMOTE_AT = 10 // where the mark for the third list goes in a row
const NOT_REMOTE = new Set([7944, 8070, 11828004, 182531, 204894, 9430, 3887, 11086064, 5681048, 5691927]) // earthquakes, eclipses, whole provinces and oceans
const PLAIN_WATER = new Set([23397, 4022, 39594, 131681, 47521, 37901]) // lakes, rivers and bays: there are thousands, most without a story

const FACT_AT = 9 // where the fact goes in a row
// Things with an address that are not something to see: companies, clubs, contests, elections, crashes
const NOT_SPOTS = new Set([4830453, 891723, 6881511, 43229, 476028, 163740, 46970, 11032, 14350, 1616075, 5398426, 744913, 3002150, 18608583, 27020041, 40231, 110288240, 276, 3199915, 132821, 473853, 21480300, 2223653, 5, 15238777, 847017, 12973014, 17156793, 4498974])

const SHOWS = /\b(Contest|Championships?|Olympics|Games|Awards?|Cup|Grand Prix|season|election)\b/

async function list(name) {
  const response = await fetch(new URL(`../data/${name}.json.gz`, import.meta.url))
  if (!response.ok) throw new Error('The list of places did not load')
  return JSON.parse(await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).text())
}

// Small towns, villages, unincorporated areas, ghost towns and islands
const HAMLETS = new Set([486972, 532, 3957, 17343829, 74047, 498162, 5084, 15078955, 1115575, 484170, 747074, 262166, 15284, 23442, 1093829, 15127012, 5398059, 350895, 22674925, 3327873, 17198545, 7930989])

let loading
// The file holds every place in the world with a well-covered Wikipedia article
function loadPlaces() {
  loading ??= (async () => {
    const none = () => ({ items: [] })
    const [{ items }, facts, remote] = await Promise.all([list('places'), list('facts').catch(none), list('remote').catch(none)])
    const told = new Map(facts.items.map((row) => [row[0], row]))
    for (const row of items) {
      row[FACT_AT] = told.get(row[0])?.[7]
      told.delete(row[0])
    }
    for (const [q, lon, lat, sitelinks, classes, heritage, title, fact] of told.values()) {
      if (classes.some((id) => NOT_SPOTS.has(id))) continue
      const row = [q, lon, lat, sitelinks, title.replace(/\s*\([^)]*\)$/, ''), title, classes, heritage]
      row[FACT_AT] = fact
      items.push(row)
    }
    const have = new Set(items.map((row) => row[0]))
    for (const row of remote.items) {
      if (have.has(row[0])) continue
      row[REMOTE_AT] = true
      items.push(row)
    }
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
  const reach = WIDE_KM * 1.2
  const found = new Map()
  for (const { coord: [lon, lat] } of samplePoints(line, WIDE_KM / 2)) {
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
  const spare = [] // for the gaps
  for (const row of near(line, grid)) {
    const [q, lon, lat, sitelinks, name, title, classes, heritage] = row
    const odd = row[FACT_AT] ? oddness(row[FACT_AT]) : 0
    const fact = odd > -1 ? row[FACT_AT] : undefined // some are too dull, or too grim for a plane
    const remote = Boolean(row[REMOTE_AT])
    if (!fact && !remote && sitelinks < 20) continue
    if (!classes.length && sitelinks > 250) continue // continents and countries
    if (/^\p{Ll}/u.test(name) || SHOWS.test(title || name)) continue // events without a proper name, and contests
    const at = locateOnLine(thin, [lon, lat], thinCum)
    if (at.distanceKm > WIDE_KM) continue
    const main = !remote && at.distanceKm <= (fact ? FACT_KM : CORRIDOR_KM)
    const place = {
      qid: 'Q' + q, name, title: title || name, coord: [lon, lat], sitelinks,
      instances: classes.map((id) => 'Q' + id), heritage: heritage ? ['Q9259'] : [],
      distanceKm: at.distanceKm, alongKm: at.alongKm, side: at.side,
    }
    const result = scorePlace(place, { radiusKm: !main ? WIDE_KM : fact ? FACT_KM : CORRIDOR_KM, routeKm, always: Boolean(fact) || remote })
    if (!result) continue
    const plain = ['Town', 'Place'].includes(kindOf(place.instances)) && !heritage
    const match = classes.some((id) => liked.has(id))
    const found = { ...place, ...result, liked: match, score: result.score + (match ? LIKED : 0)
      + (fact ? FACT + ODD * Math.min(1, Math.max(0, odd) / 6) + (sitelinks < 20 && classes.some((id) => HAMLETS.has(id)) ? SMALL : 0) : plain ? -PLAIN_TOWN : 0), fact }
    if (main) scored.push(found)
    // Out there few articles have many translations, so what it is counts more. Any town is welcome.
    const water = !fact && classes.some((id) => PLAIN_WATER.has(id))
    if (/^\d{4} /.test(name) || (plain && sitelinks > 80) || classes.some((id) => NOT_REMOTE.has(id))) continue
    spare.push({ ...found, score: found.score + (remote ? 0.4 * result.classWeight : 0) + (plain && !fact ? PLAIN_TOWN : 0) - (water ? 0.4 : remote && classes.includes(23442) ? 0.2 : 0) - 0.1 * (at.distanceKm / WIDE_KM) })
  }

  const places = selectPlaces(scored, { limit: defaultLimit(routeKm), routeKm, spare, gapKm: GAP_KM, most: Math.max(defaultLimit(routeKm), Math.min(70, Math.round(routeKm / 160))), ...(routeKm > LONG_KM && { perBucket: 2, again: 1 }) })
  return {
    km: Math.round(routeKm),
    nearby: scored.length,
    places: places.map((p) => ({
      id: p.qid, name: p.name, title: p.title, coord: p.coord,
      at: Math.round(p.alongKm), off: Math.round(p.distanceKm), side: p.side,
      fact: p.fact, liked: p.liked, heritage: p.worldHeritage, kind: kindOf(p.instances), stamp: stampFor(p.qid, p.instances),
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

// Scoring, dedupe and selection: turn a few hundred corridor candidates into
// the 15-25 places worth a card. Pure functions, no network, unit-tested.
import { classify, DEFAULT, WORLD_HERITAGE } from './classes.js'
import { haversineKm } from './geo.js'

export const DEFAULT_WEIGHTS = {
  heritage: 0.35, // UNESCO World Heritage
  visible: 0.15, // OSM says it is a big visible feature (peak, glacier, lake, island...)
  interest: 0.2, // per matching user interest tag, max 2
  distance: 0.3, // penalty at the corridor edge
  endpoint: 0.15, // penalty for places hugging the departure/arrival city
}

/**
 * @param {object} p - candidate with sitelinks, instances, heritage, distanceKm, alongKm
 * @param {{ radiusKm, routeKm, interests?: string[], weights? }} ctx
 * @returns {{ score, tags, classWeight } | null} null when the class is excluded
 */
export function scorePlace(p, { radiusKm, routeKm, interests = [], always = false, weights = DEFAULT_WEIGHTS }) {
  const cls = classify(p.instances ?? []) ?? (always ? { ...DEFAULT, w: 0.6 } : null)
  if (!cls) return null
  const tags = new Set(cls.tags)
  if (p.osm) tags.add('landscape')
  const isWhs = (p.heritage ?? []).includes(WORLD_HERITAGE)
  if (isWhs) tags.add('heritage')

  // Notability: sitelink count on a log scale. ~12 links -> 0.44, 50 -> 0.69, 300+ -> 1.
  const notability = Math.min(1.1, Math.log(Math.max(2, p.sitelinks)) / Math.log(300))
  let score = notability * cls.w
  if (isWhs) score += weights.heritage
  if (p.osm) score += weights.visible
  const matches = [...tags].filter((t) => interests.includes(t)).length
  score += Math.min(2, matches) * weights.interest
  score -= weights.distance * Math.pow(Math.min(1, p.distanceKm / radiusKm), 1.5)
  // The first and last ~40 km are climb/approach (or the home city you already know).
  const edge = Math.min(p.alongKm, routeKm - p.alongKm)
  if (edge < 40) score -= weights.endpoint * (1 - edge / 40)
  return { score: Math.round(score * 1000) / 1000, tags: [...tags], classWeight: cls.w, worldHeritage: isWhs }
}

// "Verdun, Meuse" and "Metz (city)" compare equal to "Verdun" and "Metz".
const norm = (s) => s.replace(/\s*[,(].*$/, '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()

/**
 * Pick a spread-out shortlist.
 *  - Dedupe: same Wikipedia title, or the same base name within 15 km.
 *  - Cluster: a weaker place within `clusterKm` of a pick becomes an "also here" note on it.
 *  - Spread: first pass allows at most `perBucket` picks per `bucketKm` of route,
 *    second pass fills the rest by score up to `again` times that. The first and last
 *    `endpointKm` together get at most `endpointCap`. Ocean crossings simply
 *    end up with fewer places rather than a list of suburbs.
 *  - Gaps: a stretch longer than `gapKm` without a pick takes one from `spare`.
 */
export function selectPlaces(scored, { limit = 20, routeKm, clusterKm = 8, bucketKm = 150, perBucket = 3, again = 2, endpointKm = 60, endpointCap = 3, minScore = 0.35, spare = [], gapKm = Infinity, most = limit } = {}) {
  const pool = scored.filter((p) => p.score >= minScore).sort((a, b) => b.score - a.score)
  const picks = []
  const seenTitles = new Set()

  const absorb = (p) => {
    if (seenTitles.has(p.title)) return true
    for (const q of picks) {
      const d = haversineKm(p.coord, q.coord)
      const a = norm(p.name), b = norm(q.name)
      if (d < 15 && a === b) { seenTitles.add(p.title); return true }
      if (d < clusterKm) {
        q.nearby ??= []
        if (q.nearby.length < 4) q.nearby.push({ qid: p.qid, name: p.name, title: p.title })
        seenTitles.add(p.title)
        return true
      }
    }
    return false
  }

  // Buckets along the route; the first and last `endpointKm` share one small
  // bucket so a busy departure city can't eat the list on an ocean crossing.
  const bucketOf = (p) => (routeKm && Math.min(p.alongKm, routeKm - p.alongKm) < endpointKm ? 'ends' : Math.floor(p.alongKm / bucketKm))
  const capOf = (b, pass) => (b === 'ends' ? endpointCap : pass === 1 ? perBucket : perBucket * again)
  const counts = new Map()
  const deferred = []
  const take = (p) => {
    const b = bucketOf(p)
    counts.set(b, (counts.get(b) ?? 0) + 1)
    picks.push({ ...p })
    seenTitles.add(p.title)
  }
  for (const p of pool) {
    if (picks.length >= limit) break
    if (absorb(p)) continue
    if ((counts.get(bucketOf(p)) ?? 0) >= capOf(bucketOf(p), 1)) { deferred.push(p); continue }
    take(p)
  }
  for (const p of deferred) {
    if (picks.length >= limit) break
    if ((counts.get(bucketOf(p)) ?? 0) >= capOf(bucketOf(p), 2)) continue
    if (absorb(p)) continue
    take(p)
  }
  fillGaps(picks, spare, { routeKm, gapKm, most, absorb })
  return picks.sort((a, b) => a.alongKm - b.alongKm)
}

/** Long stretches without a pick get one from `spare`, the widest first, as far as there is something. */
function fillGaps(picks, spare, { routeKm, gapKm, most, absorb }) {
  const empty = new Set() // stretches where nothing is left to pick
  while (picks.length < most) {
    const stops = [0, ...picks.map((p) => p.alongKm).sort((a, b) => a - b), routeKm]
    const gaps = stops.slice(1).map((end, i) => ({ start: stops[i], end, km: end - stops[i] }))
      .filter((gap) => gap.km > gapKm && !empty.has(gap.start + ' ' + gap.end)).sort((a, b) => b.km - a.km)
    if (!gaps.length) return
    const { start, end, km } = gaps[0]
    const middle = (start + end) / 2
    const worth = (p) => p.score - 0.5 * (Math.abs(p.alongKm - middle) / (km / 2)) ** 2 // near the middle is better
    const inside = spare.filter((p) => p.alongKm > start + gapKm * 0.25 && p.alongKm < end - gapKm * 0.25).sort((a, b) => worth(b) - worth(a))
    const pick = inside.find((p) => !absorb(p))
    if (!pick) { empty.add(start + ' ' + end); continue }
    picks.push({ ...pick })
  }
}

/** ~1 place per 100 km, clamped. */
export function defaultLimit(routeKm) {
  return Math.max(12, Math.min(30, Math.round(routeKm / 100)))
}

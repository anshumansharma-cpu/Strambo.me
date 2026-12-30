// Picks the places for one flight out of the thousands near its route. Nothing here says that one place is better than
// another, because that differs from person to person. What you love comes first, and the rest is a fair mix: spread
// along the route, a new subject each time, and tiny places as often as famous ones. What does count is the story: a
// town gives way to the fort, the school or the mine beside it that something happened in.
import { haversineKm } from './geo.js'

const KNOWN = 20 // a place with articles in this many languages is well known
const TURNS = ['fact', 'little', 'fact', 'known'] // who goes first in each stretch
const APART_KM = 8 // two picks are never closer than this
const STORY = 5 // kilobytes of article from which there is a story to tell
const BESIDE_KM = 15 // a town gives way to a place with a story this close
const SETTLEMENTS = new Set(['villages', 'towns'])
const SCENERY = new Set(['mountains', 'lakes', 'islands', 'rivers', 'parks', 'other']) // something to look at, but no story of a town
const ALWAYS = new Set(['Q5472191']) // asked for by name, so shown on every route that passes them: Fort Totten State Historic Site
const WISHED = 0.8 // of the list, at most, for what someone typed
const FOREIGN = 1 / 3 // of the list, at most, for places with an article in another language only
const EDGE_KM = 40 // the first and last part of a flight is a climb over the city you already know
const EDGE_MOST = 3

const readable = (place) => Boolean(place.fact || place.words) || place.kilobytes >= STORY // there is a story to read
const isForeign = (place) => /^[a-z]{2,3}:/.test(place.title)

/** ~1 place per 100 km, clamped. */
export function defaultLimit(routeKm) {
  return Math.max(12, Math.min(30, Math.round(routeKm / 100)))
}

// "Verdun, Meuse" and "Metz (city)" compare equal to "Verdun" and "Metz".
const norm = (s) => s.replace(/\s*[,(].*$/, '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\d]+/gu, ' ').trim()

/** A number between 0 and 1 for a place that is the same for the same seed, so every place has the same chance */
function draw(qid, seed) {
  let hash = seed | 0
  for (const char of qid) hash = Math.imul(hash ^ char.charCodeAt(0), 0x5bd1e995) ^ (hash >>> 13)
  hash = Math.imul(hash ^ (hash >>> 15), 0x2c1b3c6d)
  hash = Math.imul(hash ^ (hash >>> 12), 0x297a2d39)
  return ((hash ^ (hash >>> 15)) >>> 0) / 2 ** 32
}

/**
 * @param near - the places beside the route: { qid, name, title, coord, alongKm, subjects, sitelinks, fact?, liked, kilobytes }
 * @param spare - more of them, further away. They only fill stretches longer than `gapKm` with nothing in them
 * @param {{ routeKm, limit?, most?, gapKm?, seed? }} options - `most` is the most places with the filled stretches
 */
export function selectPlaces(near, spare, { routeKm, limit = defaultLimit(routeKm), most = limit, gapKm = Infinity, seed = 0 }) {
  const picks = []
  const titles = new Set()
  const used = new Map() // how often each subject was picked
  let turn = 0
  const chance = new Map([...near, ...spare].map((place) => [place, draw(place.qid, seed)]))
  const subjectOf = (place) => place.subjects[0] ?? 'other'
  const atEdge = (place) => Math.min(place.alongKm, routeKm - place.alongKm) < EDGE_KM

  const free = (place) => !titles.has(place.title) && !picks.some((pick) => {
    const km = haversineKm(place.coord, pick.coord)
    return km < APART_KM || (km < 60 && norm(place.name) === norm(pick.name))
  }) && !(atEdge(place) && picks.filter(atEdge).length >= EDGE_MOST) && !(isForeign(place) && !place.wished && picks.filter(isForeign).length >= limit * FOREIGN)
  const fits = {
    fact: (place) => Boolean(place.fact),
    little: (place) => !place.fact && place.sitelinks < KNOWN,
    known: (place) => place.sitelinks >= KNOWN,
  }

  const close = new Set(near)
  const isSettlement = (place) => !place.fact && SETTLEMENTS.has(subjectOf(place))
  const named = (place, town) => norm(place.name).startsWith(norm(town.name))
  /** The place beside a town that has more of a story than the town, or the town itself */
  function story(town, chosen) {
    if (!isSettlement(town)) return town
    const beside = (close.has(town) ? near : spare).filter((place) => !place.quiet && !isSettlement(place) && readable(place)
      && (named(place, town) || (!chosen && !SCENERY.has(subjectOf(place))))
      && haversineKm(place.coord, town.coord) <= BESIDE_KM && free(place))
    return beside.sort((a, b) => named(b, town) - named(a, town) || Boolean(b.fact) - Boolean(a.fact) || b.kilobytes - a.kilobytes)[0] ?? town
  }

  /** Takes one of these places, or none when all are taken */
  function take(places) {
    let left = places.filter(free)
    if (!left.length) return false
    const only = (test) => { const some = left.filter(test); if (some.length) left = some }
    only((place) => !place.quiet)
    only((place) => place.liked)
    only(fits[TURNS[turn++ % TURNS.length]])
    only(readable)
    const least = Math.min(...left.map((place) => used.get(subjectOf(place)) ?? 0))
    only((place) => (used.get(subjectOf(place)) ?? 0) === least)
    // Subjects take turns, so that a hundred villages do not outvote one lighthouse
    const bySubject = Map.groupBy ? Map.groupBy(left, subjectOf) : left.reduce((map, p) => map.set(subjectOf(p), [...(map.get(subjectOf(p)) ?? []), p]), new Map())
    left = [...bySubject].sort(([a], [b]) => draw(a, seed + turn) - draw(b, seed + turn))[0][1]
    // Of the same subject, the half with the most to read
    const middle = left.map((place) => place.kilobytes).sort((a, b) => a - b)[left.length >> 1]
    only((place) => place.words || place.kilobytes >= middle)
    const drawn = left.sort((a, b) => chance.get(a) - chance.get(b))[0]
    const pick = story(drawn, drawn.liked) // someone who loves villages gets the village, unless the story has its name
    picks.push(pick)
    titles.add(pick.title)
    used.set(subjectOf(pick), (used.get(subjectOf(pick)) ?? 0) + 1)
    return true
  }

  for (const place of spare) { // also the ones further out
    if (!ALWAYS.has(place.qid) || !free(place) || picks.length >= limit) continue
    picks.push(place)
    titles.add(place.title)
    used.set(subjectOf(place), (used.get(subjectOf(place)) ?? 0) + 1)
  }

  const split = (places) => {
    const stretches = Array.from({ length: limit }, () => [])
    for (const place of places) stretches[Math.min(limit - 1, Math.floor((place.alongKm / routeKm) * limit))].push(place)
    return stretches
  }

  // What was typed comes first: the best match of every stretch, then the next best, and it leaves some room for a mix
  const wanted = split(spare.filter((place) => place.wished)).map((places) => places.sort((a, b) => b.wished - a.wished || readable(b) - readable(a) || chance.get(a) - chance.get(b)))
  for (let round = 0; round < 3 && picks.length < limit * WISHED; round++) {
    const best = wanted.map((places) => { while (places.length && !free(places[0])) places.shift(); return places.shift() }).filter(Boolean)
    if (!best.length) break
    for (const place of best.sort((a, b) => b.wished - a.wished)) {
      if (picks.length >= limit * WISHED || !free(place)) continue
      picks.push(place)
      titles.add(place.title)
      used.set(subjectOf(place), (used.get(subjectOf(place)) ?? 0) + 1)
    }
  }

  // Then one place at a time, always for the stretch that is furthest from the places picked so far
  const open = split(near).map((places, i) => ({ places, middle: ((i + 0.5) / limit) * routeKm })).filter(({ places }) => places.length)
  const alone = ({ middle }) => Math.min(...picks.map((pick) => Math.abs(pick.alongKm - middle)))
  while (open.length && picks.length < limit) {
    const next = open.reduce((best, stretch) => (alone(stretch) > alone(best) ? stretch : best))
    if (!take(next.places)) open.splice(open.indexOf(next), 1)
  }

  // Then the long empty stretches, the widest first
  const empty = new Set()
  while (picks.length < most) {
    const stops = [0, ...picks.map((pick) => pick.alongKm).sort((a, b) => a - b), routeKm]
    const gap = stops.slice(1).map((end, i) => ({ start: stops[i], end, km: end - stops[i] }))
      .filter(({ start, end, km }) => km > gapKm && !empty.has(start + ' ' + end)).sort((a, b) => b.km - a.km)[0]
    if (!gap) break
    const inside = (share) => spare.filter((place) => place.alongKm > gap.start + gap.km * share && place.alongKm < gap.end - gap.km * share)
    const margin = (gapKm * 0.25) / gap.km
    if (!take(inside(0.35)) && !take(inside(margin))) empty.add(gap.start + ' ' + gap.end)
  }
  return picks.sort((a, b) => a.alongKm - b.alongKm)
}

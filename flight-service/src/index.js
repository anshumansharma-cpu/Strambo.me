// Strambo's flight service. It keeps the FlightAware key out of the website and answers one question:
//   GET /?flight=ME213          the path that flight flew last
//   GET /?flight=AI111&from=DEL&to=LHR   the same, for one leg of a flight that makes several
//   GET /?options=1&from=VIDP&to=KSFO    the flights between two airports, nonstop and with one stop (ICAO codes)
//   GET /?current=1             a few long flights that are in the air now
// It also sums up places, see summary.js, and reads what someone wants to see, see wish.js.
// A path is { flight, from, to, date, off, aircraft, source: 'flown' | 'filed', minutes, path: [[lon, lat], ...] }
import { summaryOf } from './summary.js'
import { readWish } from './wish.js'

const API = 'https://aeroapi.flightaware.com/aeroapi'
const COST = { flight: 0.005, pair: 0.05, departures: 0.005, track: 0.012, route: 0.01 } // dollars a call, from FlightAware's price list
const OPTIONS = 12 // the longest list worth reading
const SHORTEST_CHANGE = 45 // minutes
const KEEP_SECONDS = 12 * 3600
const DAY = 86400e3
// The flights on the first screen (data/featured.json). Everyone asks for them, so they are kept longer, for all visitors together.
const FEATURED = ['AI183', 'EK201', 'SQ322', 'ME213', 'CM816', 'LA533', 'BA59', 'LA8084', 'FI451', 'TK1980', 'SQ12', 'EK413']
const FEATURED_SECONDS = 10 * 86400
const WINDOW = 3 * 3600e3 // the list of current flights is looked up again this often
// Busy airports where long flights leave from, by the time of day (UTC) they do
const HUBS = ['EGLL', 'OMDB', 'VIDP', 'WSSS', 'EDDF', 'EGLL', 'LFPG', 'KJFK']
const STEP_KM = 8 // plenty for a map, and small enough to keep on a phone

class Problem extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get('Origin')
    const allowed = (env.SITES ?? '').split(',').map((site) => site.trim())
    const headers = { 'Access-Control-Allow-Origin': allowed.includes(origin) ? origin : allowed[0], Vary: 'Origin' }
    const answer = (body, status = 200) => Response.json(body, { status, headers })
    if (request.method !== 'GET') return answer({ error: 'Only GET works here' }, 405)
    if (!allowed.includes(origin)) return answer({ error: 'This service only answers strambo.me' }, 403)
    const params = new URL(request.url).searchParams
    const place = params.get('summary')
    if (place !== null || params.has('wish')) {
      try {
        return answer(place !== null ? await summaryOf(place, env, Problem) : await readWish(params.get('wish'), env, Problem))
      } catch (error) {
        if (error instanceof Problem) return answer({ error: error.message }, error.status)
        console.error(error)
        return answer({ error: 'The model did not answer' }, 502)
      }
    }
    if (!env.AEROAPI_KEY) return answer({ error: 'The FlightAware key is missing' }, 500)

    try {
      if (new URL(request.url).searchParams.has('current')) return answer(await currentFlights(env, ctx))
      const query = readQuery(new URL(request.url).searchParams)
      // The same question again within half a day costs nothing
      const cacheKey = new Request(`https://cache.strambo/3/${[query.options && 'options', query.flight, query.from, query.to].filter(Boolean).join('-')}`)
      const kept = await caches.default.match(cacheKey)
      if (kept) return answer(await kept.json())
      const shared = !query.options && !query.from && FEATURED.includes(query.flight) && `path-3-${query.flight}`
      const known = shared && await env.BUDGET.get(shared, 'json')
      if (known) return answer(known)
      const found = await lookUp(query, env)
      if (shared) ctx.waitUntil(env.BUDGET.put(shared, JSON.stringify(found), { expirationTtl: FEATURED_SECONDS }))
      ctx.waitUntil(caches.default.put(cacheKey, Response.json(found, { headers: { 'Cache-Control': `max-age=${KEEP_SECONDS}` } })))
      return answer(found)
    } catch (error) {
      if (error instanceof Problem) return answer({ error: error.message }, error.status)
      console.error(error)
      return answer({ error: 'The flight lookup failed' }, 502)
    }
  },
}

function readQuery(params) {
  const flight = params.get('flight')?.toUpperCase().replace(/\s/g, '')
  const from = params.get('from')?.toUpperCase()
  const to = params.get('to')?.toUpperCase()
  if (params.has('options')) {
    if (!/^[A-Z0-9]{4}$/.test(from) || !/^[A-Z0-9]{4}$/.test(to) || from === to) throw new Problem(400, 'Ask for two different airports')
    return { options: true, from, to }
  }
  if (!/^[A-Z0-9]{2,3}\d{1,4}[A-Z]?$/.test(flight ?? '')) throw new Problem(400, 'That is not a flight number')
  if (!from || !to) return { flight }
  if (!/^[A-Z0-9]{3}$/.test(from) || !/^[A-Z0-9]{3}$/.test(to)) throw new Problem(400, 'Those are not airports')
  return { flight, from, to }
}

/** The flights between two airports. Each is a list of one or two segments, the quickest first and nonstop before that. */
async function findOptions({ from, to }, env) {
  const { flights = [] } = await callApi(`/airports/${from}/flights/to/${to}?type=Airline&max_pages=1`, COST.pair, env)
  const minutes = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 60000)
  const best = new Map()
  for (const { segments = [] } of flights) {
    if (!segments.length || segments.length > 2) continue
    if (segments.some((s) => s.cancelled || s.diverted || !s.scheduled_out || !s.scheduled_in || !s.origin?.code_iata || !s.destination?.code_iata)) continue
    const wait = segments[1] ? minutes(segments[0].scheduled_in, segments[1].scheduled_out) : null
    if (wait !== null && wait < SHORTEST_CHANGE) continue
    const option = {
      minutes: minutes(segments[0].scheduled_out, segments.at(-1).scheduled_in),
      wait,
      segments: segments.map((s) => ({
        flight: s.ident_iata ?? s.ident,
        airline: s.operator_iata ?? s.operator,
        from: s.origin.code_iata,
        to: s.destination.code_iata,
        out: s.scheduled_out,
        in: s.scheduled_in,
        zones: [s.origin.timezone, s.destination.timezone],
        minutes: minutes(s.scheduled_out, s.scheduled_in),
      })),
    }
    // The same flight on several days, or with several flights to change to, is listed once
    const key = option.segments[0].flight + (wait === null ? '' : option.segments[0].to)
    const other = best.get(key)
    if (!other || (wait === null ? option.segments[0].out > other.segments[0].out : option.minutes < other.minutes)) best.set(key, option)
  }
  const options = [...best.values()].sort((a, b) => a.segments.length - b.segments.length || a.minutes - b.minutes).slice(0, OPTIONS)
  if (!options.length) throw new Problem(404, 'No flights found')
  return { options }
}

async function currentFlights(env, ctx) {
  const part = Math.floor(Date.now() / WINDOW)
  const cacheKey = new Request(`https://cache.strambo/current-${part}`)
  const kept = await caches.default.match(cacheKey)
  let flights = kept && (await kept.json()).flights
  if (!flights) {
    const { departures = [] } = await callApi(`/airports/${HUBS[part % HUBS.length]}/flights/departures?type=Airline`, COST.departures, env)
    const seen = new Set()
    flights = departures
      .map((f) => ({ flight: f.ident_iata, from: f.origin?.code_iata, to: f.destination?.code_iata, off: f.actual_off, on: f.estimated_on ?? f.scheduled_on, cancelled: f.cancelled }))
      // Long enough to still be flying when the next person looks, and each destination once
      .filter((f) => f.flight && f.from && f.to && f.off && !f.cancelled && Date.parse(f.on) - Date.parse(f.off) > 4 * 3600e3 && !seen.has(f.to) && seen.add(f.to))
      .slice(0, 6)
    ctx.waitUntil(caches.default.put(cacheKey, Response.json({ flights }, { headers: { 'Cache-Control': `max-age=${WINDOW / 1000}` } })))
  }
  return { flights: flights.filter((f) => Date.parse(f.on) > Date.now()) }
}

async function lookUp(query, env) {
  if (query.options) return findOptions(query, env)
  const ask = (path, kind) => callApi(path, COST[kind], env)
  const now = Date.now()
  const at = (time) => new Date(time).toISOString().slice(0, 19) + 'Z'

  const range = `start=${at(now - 9 * DAY)}&end=${at(now + DAY)}`
  let { flights = [] } = await ask(`/flights/${query.flight}?ident_type=designator&${range}`, 'flight')
  if (query.from) flights = flights.filter((f) => f.origin?.code_iata === query.from && f.destination?.code_iata === query.to)
  flights = flights.filter((f) => !f.cancelled && !f.diverted && f.fa_flight_id && f.origin && f.destination)
  if (!flights.length) throw new Problem(404, 'No recent flight found')

  const landed = flights.filter((f) => f.actual_on).sort((a, b) => b.actual_on.localeCompare(a.actual_on))
  for (const flight of landed.slice(0, 1)) {
    const { positions = [] } = await ask(`/flights/${encodeURIComponent(flight.fa_flight_id)}/track`, 'track')
    if (positions.length >= 10) return describe(flight, 'flown', positions)
  }
  // Not flown lately, or not tracked: the route in the flight plan
  const planned = landed[0] ?? flights[0]
  const { fixes = [] } = await ask(`/flights/${encodeURIComponent(planned.fa_flight_id)}/route`, 'route')
  const points = fixes.filter((fix) => fix.latitude != null && fix.longitude != null)
  if (points.length < 3) throw new Problem(404, 'No path is known for this flight')
  return describe(planned, 'filed', points)
}

function describe(flight, source, points) {
  const off = flight.actual_off ?? flight.scheduled_off ?? flight.scheduled_out
  const on = flight.actual_on ?? flight.scheduled_on ?? flight.scheduled_in
  const minutes = Math.round((Date.parse(on) - Date.parse(off)) / 60000)
  return {
    flight: flight.ident_iata ?? flight.ident,
    from: flight.origin.code_iata,
    to: flight.destination.code_iata,
    date: off?.slice(0, 10) ?? null,
    off: off ?? null,
    aircraft: flight.aircraft_type ?? null, // such as B77W
    source,
    minutes: minutes > 0 ? minutes : null,
    path: thin(points.map((p) => [p.longitude, p.latitude])),
  }
}

export function thin(points) {
  const out = [points[0]]
  for (const point of points) if (km(out.at(-1), point) >= STEP_KM) out.push(point)
  if (out.at(-1) !== points.at(-1)) out.push(points.at(-1))
  return out.map(([lon, lat]) => [Math.round(lon * 1e3) / 1e3, Math.round(lat * 1e3) / 1e3])
}

function km([lon1, lat1], [lon2, lat2]) {
  const rad = Math.PI / 180
  const a = Math.sin(((lat2 - lat1) * rad) / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lon2 - lon1) * rad) / 2) ** 2
  return 12742 * Math.asin(Math.sqrt(a))
}

// Counts what this month has cost and stops before the budget runs out
async function callApi(path, cost, env) {
  const month = `spent-${new Date().toISOString().slice(0, 7)}`
  const spent = Number(await env.BUDGET.get(month)) || 0
  if (spent + cost > Number(env.MONTHLY_BUDGET_USD)) throw new Problem(429, 'The flight lookups for this month are used up')
  await env.BUDGET.put(month, String(Math.round((spent + cost) * 1e4) / 1e4), { expirationTtl: 40 * 86400 })
    .catch(() => {}) // two lookups in the same second: the next one counts again
  let response
  // The personal plan allows ten lookups a minute, so wait for a turn when they are used up
  for (const wait of [0, 8, 14, 20]) {
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait * 1000))
    response = await fetch(API + path, { headers: { 'x-apikey': env.AEROAPI_KEY } })
    if (response.status !== 429) break
  }
  if (response.status === 404 || response.status === 400) throw new Problem(404, 'No recent flight found')
  if (response.status === 401 || response.status === 403) throw new Problem(502, 'FlightAware did not accept the key')
  if (response.status === 429) throw new Problem(429, 'Too many lookups at once, try again in a minute')
  if (!response.ok) throw new Error(`FlightAware answered ${response.status}`)
  return response.json()
}

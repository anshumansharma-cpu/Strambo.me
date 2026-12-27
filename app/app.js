// The Strambo web app: pick a flight, see what lies below it, read each story as you pass over
import { airport, airportPicker } from './airports.js'
import { RouteMap } from './map.js'
import { addStories, addSecondPhotos } from './wikipedia.js'
import { tripLine, cumulativeKm, haversineKm, locateOnLine } from './geo.js'
import { SERVICE, realPath, currentFlights, flightOptions, airlineName } from './flights.js'
import { LIKES } from './likes.js'

const OPENS_KM = 20 // a story opens this far ahead of the place
const NOTICE_KM = 60 // and a quiet notice says it is coming up this far ahead
const PATH_DAYS = 30 // FlightAware's data may be kept this long
const OFF_ROUTE_KM = 250 // farther than this from the route, the location is not from this flight
const PREVIEW_SECONDS = 40

const $ = (id) => document.getElementById(id)
const store = {
  get(key, fallback) { try { return JSON.parse(localStorage.getItem(`strambo.${key}`)) ?? fallback } catch { return fallback } },
  set(key, value) { try { localStorage.setItem(`strambo.${key}`, JSON.stringify(value)) } catch { /* private browsing or full */ } },
}

let trip = null
let km = 0
let minute = 0 // of the trip
let mode = 'still' // 'still', 'preview' or 'flying'
let saved = store.get('saved', [])
let shown = null // the place in the panel
let view = 'start' // what the panel shows
let search = 0
let fromShelf = false // whether the place was opened from the bookmarks
let browsing = [] // the flights on the first list

const form = $('finder')
const from = airportPicker($('from'))
const to = airportPicker($('to'))
const map = new RouteMap($('map'), { onPlace: (place) => { fromShelf = false; openPlace(place) }, onFlight: (flight) => flight.open() })

/* Small helpers */
const make = (tag, props = {}, ...children) => {
  const element = Object.assign(document.createElement(tag), props)
  element.append(...children)
  return element
}
function stamp(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use')
  use.setAttribute('href', `data/doodles.svg#${name}`)
  svg.setAttribute('viewBox', '0 0 48 48')
  svg.setAttribute('aria-hidden', 'true')
  svg.append(use)
  return svg
}
const flightMinutes = (distance) => Math.round(distance / 14 + 30) // about 840 km/h, plus climb and descent

// How the kilometres and the minutes of a trip go together: [km, minute] pairs. A change of planes is
// two pairs with the same kilometre.
const times = () => trip.times ?? [[0, 0], [trip.km, trip.minutes ?? flightMinutes(trip.km)]]
const airMinutes = () => times().at(-1)[1] - (trip.stop?.wait ?? 0)
function between(pairs, value, x, y) {
  const i = Math.max(1, pairs.findIndex((pair, n) => n && pair[x] >= value))
  const [a, b] = [pairs[i - 1], pairs[i]]
  return a[y] + ((b[y] - a[y]) * (Math.min(value, b[x]) - a[x])) / (b[x] - a[x] || 1)
}
const minuteAt = (position) => between(times(), position, 0, 1)
const kmAt = (time) => (time >= times().at(-1)[1] ? trip.km : between(times(), time, 1, 0))
const minutesUntil = (position) => Math.round(minuteAt(position) - minute)
function duration(minutes) {
  if (minutes < 60) return `${Math.max(1, minutes)}\u00A0min`
  const rest = minutes % 60
  return `${Math.floor(minutes / 60)}\u00A0h${rest ? `\u00A0${rest}\u00A0min` : ''}`
}
const opened = (place) => trip.reached >= place.at - OPENS_KM
const where = (place) => (place.off < 3 ? 'right below you' : `${place.off} km to the ${place.side}`)
const kept = (place) => saved.some((s) => s.id === place.id)

/* Finding the places */
for (const [key, { label }] of Object.entries(LIKES)) {
  const box = make('input', { type: 'checkbox', name: 'like', value: key, checked: store.get('likes', []).includes(key) })
  $('likes').append(make('label', {}, box, make('span', { textContent: label })))
}

const by = () => new FormData(form).get('by')
$('by').hidden = !SERVICE
function showBy() {
  $('by-route').hidden = by() !== 'route'
  $('by-number').hidden = by() !== 'number'
}
showBy() // some browsers bring back the last choice
$('by').addEventListener('change', () => {
  say('')
  showBy()
})
$('number').addEventListener('input', () => $('number').setCustomValidity(''))

form.addEventListener('submit', (event) => {
  event.preventDefault()
  if (by() === 'number') {
    const number = $('number').value.toUpperCase().replace(/\s/g, '')
    if (/^[A-Z0-9]{2,3}\d{1,4}[A-Z]?$/.test(number)) return findNumber(number)
    $('number').setCustomValidity('Type the airline and the number, such as ME213')
    $('number').reportValidity()
    return
  }
  for (const picker of [from, to]) {
    if (!picker.value) {
      picker.input.setCustomValidity('Pick an airport from the list')
      picker.input.reportValidity()
      return
    }
  }
  if (from.value.code === to.value.code) {
    to.input.setCustomValidity('Pick somewhere else to land')
    to.input.reportValidity()
    return
  }
  pickFlight(from.value, to.value)
})

$('swap').addEventListener('click', () => {
  const [a, b] = [from.value, to.value]
  from.set(b)
  to.set(a)
})

/* Browsing: flights in the air right now when the flight service is on, otherwise a few to try */
const ROUTES = ['BEY-GVA', 'LHR-IST', 'LAX-JFK', 'DEL-SFO', 'CAI-FCO', 'LIM-GRU']

function listFlights(flights) {
  $('flights').replaceChildren(...flights.map((flight, i) => {
    const button = make('button', { type: 'button' },
      make('strong', { textContent: `${flight.from.city} to ${flight.to.city}` }), make('em', { textContent: flight.note }))
    button.addEventListener('click', flight.open)
    button.addEventListener('pointerenter', () => map.highlight(i))
    button.addEventListener('focus', () => map.highlight(i))
    button.addEventListener('pointerleave', () => map.highlight(-1))
    button.addEventListener('blur', () => map.highlight(-1))
    return make('li', {}, button)
  }))
  browsing = flights
  if (view === 'start') map.browse(flights)
}

async function browse() {
  const examples = await Promise.all(ROUTES.map(async (route) => {
    const [a, b] = await Promise.all(route.split('-').map(airport))
    const distance = Math.round(haversineKm(a.coord, b.coord))
    return {
      from: a, to: b, note: `${distance.toLocaleString('en')} km, about ${duration(flightMinutes(distance))}`,
      open: () => { from.set(a); to.set(b); pickFlight(a, b) },
    }
  }))
  if (!browsing.length) listFlights(examples)
  const now = await currentFlights().catch(() => [])
  const flights = (await Promise.all(now.map(async (f) => {
    const [a, b] = await Promise.all([airport(f.from), airport(f.to)])
    return a && b && {
      from: a, to: b, note: `${f.flight}, lands in ${duration(Math.round((Date.parse(f.on) - Date.now()) / 60000))}`,
      open: () => findNumber(f.flight, (Date.now() - Date.parse(f.off)) / (Date.parse(f.on) - Date.parse(f.off))),
    }
  }))).filter(Boolean)
  if (flights.length < 3) return
  $('browse-title').textContent = 'Browse current flights'
  listFlights(flights)
}

/* What you love: a step of its own that you can skip. The paths load behind it. */
const likes = () => new FormData($('taste')).getAll('like')
let answer = () => {}
let asked = null // the flight on the map meanwhile
function askLikes(flight) {
  asked = { open: () => {}, ...flight }
  countLikes()
  stage('likes')
  $('likes-title').focus({ preventScroll: true })
  return new Promise((resolve) => { answer = resolve })
}
function countLikes() {
  const count = likes().length
  $('likes-done').textContent = count ? `Show my places (${count} picked)` : 'Surprise me'
}
$('likes').addEventListener('change', countLikes)
function doneLiking() {
  store.set('likes', likes())
  answer(likes())
}
$('taste').addEventListener('submit', (event) => {
  event.preventDefault()
  doneLiking()
})
$('skip').addEventListener('click', () => {
  $('taste').reset()
  for (const box of $('likes').querySelectorAll('input')) box.checked = false
  doneLiking()
})
$('likes-back').addEventListener('click', () => {
  search++ // whatever is loading is no longer wanted
  stage(choices.length ? 'options' : 'form')
})


$('run-example').addEventListener('click', async () => {
  scrollTo({ top: 0 })
  const [a, b] = await Promise.all(['LHR', 'IST'].map(airport))
  const flight = await realPath({ flight: 'TK1980', from: 'LHR', to: 'IST' }).catch(() => null)
  if (await find(a, b, [], flight)) $('play').click()
})

let worker
function choose(request, onCount) {
  worker?.terminate()
  worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })
  return new Promise((resolve, reject) => {
    worker.onmessage = ({ data }) => {
      if (data.error) reject(new Error(data.error))
      else if (data.count) onCount(data.count)
      else resolve(data)
    }
    worker.onerror = () => reject(new Error('The search did not start'))
    worker.postMessage(request)
  })
}

const say = (text) => { $('problem').textContent = text; $('problem').hidden = !text }

/** Starts from a flight number: the path comes first, and it says which airports */
async function findNumber(number, progress) {
  const turn = ++search
  stop()
  say('')
  stage('searching')
  $('progress').textContent = `Looking up ${number}…`
  let flight = null
  let a = null
  let b = null
  try {
    flight = await realPath({ flight: number })
    if (flight) [a, b] = await Promise.all([airport(flight.from), airport(flight.to)])
  } catch (error) { console.warn(error.message) }
  if (turn !== search) return
  if (!a || !b) {
    stage('form')
    say(navigator.onLine ? `We could not find a recent ${number}. Try the route instead.` : 'You are offline. Look up your flight before you board.')
    return
  }
  from.set(a)
  to.set(b)
  choices = []
  const liked = await askLikes({ from: a, to: b })
  if (turn !== search) return
  if (!(await find(a, b, liked, flight)) || progress === undefined) return
  // This one is in the air now, so join it where it is
  trip.told = []
  correct(trip.km * Math.min(1, Math.max(0, progress)))
  fly({ aboard: false })
}

/** Finds the places for a flight and shows them. True when it worked. */
async function find(a, b, likes, flight = null) {
  const turn = ++search
  stop()
  say('')
  stage('searching')
  scrollTo({ top: 0 }) // on a phone the map is above the panel
  $('progress').textContent = 'Loading the places…'
  try {
    const path = flight?.path ?? null
    const wait = new Promise((resolve) => setTimeout(resolve, 1600)) // long enough to read
    const result = await choose({ from: a.coord, to: b.coord, path, likes }, (count) => {
      $('progress').textContent = `Sorting through ${count.toLocaleString('en')} places…`
    })
    await wait
    if (turn !== search) return
    $('progress').textContent = `Fetching ${result.places.length} stories…`
    await addStories(result.places)
    if (turn !== search) return
    trip = { from: a, to: b, likes, ...result, path, minutes: flight?.minutes ?? null, number: flight?.flight, flown: flight?.date, source: flight?.source, foundAt: Date.now(), reached: 0 }
    if (flight?.legs) planStop(flight)
    km = 0
    store.set('trip', trip)
    history.replaceState(null, '', `?from=${a.code}&to=${b.code}`)
    showTrip()
    morePhotos(trip)
    $('trip-title').focus({ preventScroll: true })
    return true
  } catch (error) {
    if (turn !== search) return
    console.error(error)
    stage('form')
    say(navigator.onLine ? 'That did not work. Please try again.' : 'You are offline. A new flight needs a connection, so look it up before you board.')
  }
}

/* Two airports: list the flights between them, and look up the path of the one you pick */
const clockTime = (time, zone) => new Date(time).toLocaleTimeString('en', { hour: 'numeric', minute: '2-digit', timeZone: zone ?? 'UTC' })
const dayIn = (time, zone) => Date.parse(new Date(time).toLocaleDateString('en-CA', { timeZone: zone ?? 'UTC' })) / 86400e3

let choices = [] // the flights on the list
async function pickFlight(a, b) {
  const turn = ++search
  stop()
  say('')
  scrollTo({ top: 0 })
  stage('searching')
  $('progress').textContent = 'Finding the flights…'
  const found = await flightOptions(a, b).catch((error) => { console.warn(error.message); return [] })
  const options = await Promise.all(found.map(async (option) => ({
    ...option, from: a, to: b,
    via: option.segments[1] && await airport(option.segments[0].to),
    names: await Promise.all(option.segments.map((s) => airlineName(s.airline))),
  })))
  if (turn !== search) return
  choices = options.filter((option) => option.segments.length === 1 || option.via)
  // Without a list the shortest path has to do
  if (!choices.length) return shortest(a, b)

  for (const option of choices) option.open = () => follow(option)
  $('options-title').textContent = `${a.city} to ${b.city}`
  $('options').replaceChildren(...choices.map((option, i) => {
    const [first, last] = [option.segments[0], option.segments.at(-1)]
    const days = dayIn(last.in, last.zones[1]) - dayIn(first.out, first.zones[0])
    const button = make('button', { type: 'button' },
      make('strong', { textContent: [...new Set(option.names)].join(' and ') }),
      make('span', { className: 'when', textContent: duration(option.minutes) }),
      make('em', { textContent: `${clockTime(first.out, first.zones[0])} to ${clockTime(last.in, last.zones[1])}${days ? ` (${days > 0 ? '+' : ''}${days} day${days > 1 ? 's' : ''})` : ''}` }),
      make('em', { textContent: `${option.segments.map((s) => s.flight).join(', ')} · ${option.via ? `${duration(option.wait)} in ${option.via.city}` : 'Nonstop'}` }))
    button.addEventListener('click', option.open)
    for (const type of ['pointerenter', 'focus']) button.addEventListener(type, () => map.highlight(i))
    for (const type of ['pointerleave', 'blur']) button.addEventListener(type, () => map.highlight(-1))
    return make('li', {}, button)
  }))
  history.replaceState(null, '', `?from=${a.code}&to=${b.code}`)
  stage('options')
  $('options-title').focus({ preventScroll: true })
}

async function shortest(a, b) {
  const turn = ++search
  const liked = await askLikes({ from: a, to: b })
  if (turn === search) find(a, b, liked)
}
$('shortest').addEventListener('click', () => shortest(choices[0].from, choices[0].to))

/** Puts the paths of an option's flights together into one trip */
async function follow(option) {
  const turn = ++search
  const loading = Promise.all(option.segments.map((s) => realPath({ flight: s.flight, from: s.from, to: s.to }).catch((error) => console.warn(error.message))))
  const liked = await askLikes(option)
  if (turn !== search) return
  stage('searching')
  $('progress').textContent = option.via ? 'Finding the paths these planes fly…' : 'Finding the path this plane flies…'
  const paths = await loading
  if (turn !== search) return
  const number = option.segments.map((s, i) => `${option.names[i]} ${s.flight}`).join(', then ')
  if (!option.via) return find(option.from, option.to, liked, { ...(paths[0] ?? { minutes: option.minutes }), flight: number })
  const stops = [option.from, option.via, option.to]
  const lines = paths.map((path, i) => tripLine({ from: stops[i].coord, to: stops[i + 1].coord, path: path?.path }))
  return find(option.from, option.to, liked, {
    flight: number,
    path: lines.flat(),
    legs: option.segments.map((s, i) => ({ number: s.flight, known: Boolean(paths[i]), minutes: paths[i]?.minutes ?? s.minutes, km: cumulativeKm(lines[i]).at(-1) })),
    stop: { airport: option.via, wait: option.wait },
  })
}

function planStop({ legs, stop }) {
  const at = legs[0].km
  trip.legs = legs
  trip.stop = { ...stop, at }
  trip.times = [[0, 0], [at, legs[0].minutes], [at, legs[0].minutes + stop.wait], [trip.km, legs[0].minutes + stop.wait + legs[1].minutes]]
}

/** What the panel shows: 'start', 'searching', 'options', 'likes', 'trip', 'place' or 'shelf' */
const scrolled = {}
function stage(name) {
  scrolled[view] = $('panel').scrollTop
  const before = view
  view = name === 'form' ? 'start' : name
  for (const part of document.querySelectorAll('[data-view]')) part.hidden = part.dataset.view !== view
  const onFlight = Boolean(trip) && !['start', 'searching', 'options', 'likes'].includes(view)
  document.querySelector('.fly-bar').hidden = !onFlight
  document.querySelector('.zoom').hidden = !onFlight
  $('app').dataset.showing = view
  // Going back to the list keeps your place in it
  $('panel').scrollTop = view === 'trip' && before === 'place' ? scrolled.trip : 0
  if (view === 'start') map.browse(browsing)
  if (view === 'options') map.browse(choices)
  if (view === 'likes') map.browse([asked])
  fitMap()
}

// The controls lie over the foot of the map on wide screens, so the route keeps clear of them
function fitMap() {
  const bar = document.querySelector('.fly-bar')
  $('map').dataset.foot = !bar.hidden && getComputedStyle(bar).position === 'absolute' ? bar.offsetHeight + 24 : 0
}
addEventListener('resize', fitMap)

// From a flight you picked, back goes to the others on the list
const others = () => choices.some((option) => option.from.code === trip?.from.code && option.to.code === trip?.to.code)
$('new-flight').addEventListener('click', () => {
  const list = others()
  stop()
  trip = null
  store.set('trip', null)
  if (list) return stage('options')
  history.replaceState(null, '', location.pathname)
  stage('form')
})

$('options-back').addEventListener('click', () => {
  choices = []
  history.replaceState(null, '', location.pathname)
  stage('form')
})

$('zoom-in').addEventListener('click', () => map.zoom(1.8))
$('zoom-out').addEventListener('click', () => map.zoom(1 / 1.8))

/* The flight */
function showTrip() {
  stage('trip')
  $('new-flight-text').textContent = others() ? 'Other flights' : 'New flight'
  $('trip-title').textContent = `${trip.from.city} to ${trip.to.city}`
  $('trip-flight').textContent = trip.number ? trip.number + '.' : ''
  $('trip-flight').hidden = !trip.number
  $('trip-facts').textContent = `${trip.km.toLocaleString('en')} km, about ${duration(airMinutes())} in the air. ` +
    `${trip.places.length} places picked from ${trip.nearby.toLocaleString('en')} near your route.`
  $('path-note').textContent = pathNote()
  $('ocean').hidden = longestGap() < 1500
  $('position').max = trip.km
  $('stops').replaceChildren(...trip.places.map((place, i) => {
    const button = make('button', { type: 'button' }, stamp(place.stamp),
      make('strong', { textContent: place.name }), make('em', { textContent: place.teaser || place.about || place.kind }),
      make('span', { className: 'when' }))
    button.addEventListener('click', () => { fromShelf = false; openPlace(place) })
    return make('li', { value: i + 1 }, button)
  }))
  if (trip.stop) {
    const after = trip.places.findIndex((place) => place.at > trip.stop.at)
    $('stops').insertBefore(make('li', { className: 'change', textContent: `Change planes in ${trip.stop.airport.city}, ${duration(trip.stop.wait)}` }), $('stops').children[after] ?? null)
  }
  storiesMissing()
  map.show(trip)
  moveTo(km)
}

function pathNote() {
  if (!trip.path) return 'The line is the shortest path. Real flights bend around weather and traffic.'
  if (trip.legs) {
    const [known, unknown] = [true, false].map((is) => trip.legs.filter((leg) => leg.known === is).map((leg) => leg.number).join(' and '))
    return [
      known && `The line follows the paths planes really take, from recent flights of ${known}. Yours may differ a little. Flight data from FlightAware.`,
      unknown && `We have no path for ${unknown}, so that part is the shortest way.`,
    ].filter(Boolean).join(' ')
  }
  const day = new Date(trip.flown + 'T12:00:00Z').toLocaleDateString('en', { day: 'numeric', month: 'long', timeZone: 'UTC' })
  // Far from land nothing tracks the plane, which leaves a long gap
  const gap = trip.path.slice(1).some((point, i) => haversineKm(trip.path[i], point) > 400)
  return trip.source === 'flown'
    ? `The line is the path ${trip.number} really flew on ${day}. ${gap ? 'The longest straight stretch is an estimate, because nothing tracked the plane there. ' : ''}Today’s may differ a little. Flight data from FlightAware.`
    : `The line is the route planned for ${trip.number} on ${day}. Flight data from FlightAware.`
}

function longestGap() {
  const stops = [0, ...trip.places.map((p) => p.at), trip.km]
  return Math.max(...stops.slice(1).map((at, i) => at - stops[i]))
}

function storiesMissing() {
  const missing = trip.places.filter((place) => !place.long).length
  $('missing').hidden = !missing
  $('missing-count').textContent = missing === 1 ? 'One story has not downloaded yet.' : `${missing} stories have not downloaded yet.`
}

$('download').addEventListener('click', async () => {
  $('download').disabled = true
  const current = trip
  await addStories(current.places)
  $('download').disabled = false
  if (trip !== current) return
  store.set('trip', trip)
  showTrip()
  morePhotos(trip)
})

function moveTo(next, time) {
  km = Math.max(0, Math.min(trip.km, next))
  minute = time ?? minuteAt(km)
  trip.reached = Math.max(trip.reached, km)
  map.move(km, trip.reached + OPENS_KM)
  $('position').value = km
  $('position').setAttribute('aria-valuetext', `${Math.round(km)} of ${trip.km} km`)
  const ahead = trip.places.find((place) => place.at > km)
  const left = ahead && minutesUntil(ahead.at)
  $('next').textContent = ahead ? `Next: ${ahead.name}, ${where(ahead)}, in ${duration(left)}` : `Next: ${trip.to.city}`
  ;[...$('stops').querySelectorAll('li:not(.change)')].forEach((item, i) => {
    const place = trip.places[i]
    const open = opened(place)
    item.classList.toggle('open', open)
    item.classList.toggle('next', place === ahead)
    const when = open ? 'Read' : duration(minutesUntil(place.at - OPENS_KM))
    const label = item.querySelector('.when')
    if (label.textContent !== when) label.textContent = when
  })
  if (view === 'place' && $('panel').dataset.open !== String(isOpen(shown))) fillPlace(shown)
  else if (view === 'place' && !isOpen(shown)) lockTime(shown)
}

$('position').addEventListener('input', (event) => {
  if (mode === 'preview') stop()
  moveTo(Number(event.target.value))
  if (mode === 'flying') correct(km)
})
$('position').addEventListener('change', () => store.set('trip', trip))

/* Playing the flight at a desk */
let frame
$('play').addEventListener('click', () => {
  if (mode === 'preview') return stop()
  stop()
  mode = 'preview'
  buttons()
  if (km >= trip.km) moveTo(0)
  let last = performance.now()
  const step = (now) => {
    moveTo(km + ((now - last) / 1000) * (trip.km / PREVIEW_SECONDS))
    last = now
    if (km >= trip.km) return stop()
    frame = requestAnimationFrame(step)
  }
  frame = requestAnimationFrame(step)
})

/* On the plane: the clock carries the position, and GPS corrects it whenever it gets through */
let clock
let watch
$('fly').addEventListener('click', () => {
  if (mode === 'flying') {
    stop()
    trip.flight = null
    store.set('trip', trip)
    return
  }
  stop()
  trip.reached = 0
  trip.told = []
  correct(0)
  fly()
})

function correct(position) {
  trip.flight = { ...trip.flight, km: position, time: Date.now() }
  store.set('trip', trip)
}

function fly({ aboard = true } = {}) {
  mode = 'flying'
  trip.flight.aboard = aboard
  buttons()
  $('gps').textContent = aboard ? 'Going by the clock. If we are off, drag the slider to where you are.' : `About where ${trip.number} is right now.`
  const tick = () => {
    const time = minuteAt(trip.flight.km) + (Date.now() - trip.flight.time) / 60000
    moveTo(kmAt(time), time)
    tell()
  }
  tick()
  clock = setInterval(tick, 5000)

  if (!aboard) return // someone else’s flight, so your own location says nothing

  const line = tripLine({ from: trip.from.coord, to: trip.to.coord, path: trip.path })
  const cum = cumulativeKm(line)
  watch = navigator.geolocation?.watchPosition(({ coords, timestamp }) => {
    if (Date.now() - timestamp > 120000) return
    const at = locateOnLine(line, [coords.longitude, coords.latitude], cum)
    if (at.distanceKm > OFF_ROUTE_KM) {
      $('gps').textContent = 'Your location is far from this route, so we are going by the clock.'
      return
    }
    $('gps').textContent = 'Following your location.'
    // While you change planes the clock keeps count of the wait
    if (trip.stop && km === trip.stop.at && Math.abs(at.alongKm - km) < 15) return
    correct(at.alongKm)
    tick()
  }, () => {}, { enableHighAccuracy: true, maximumAge: 30000 })
}

function stop() {
  cancelAnimationFrame(frame)
  clearInterval(clock)
  if (watch !== undefined) navigator.geolocation.clearWatch(watch)
  watch = undefined
  mode = 'still'
  if (trip) store.set('trip', trip)
  buttons()
}

function buttons() {
  $('play').textContent = mode === 'preview' ? 'Pause' : 'Play the flight'
  $('fly').textContent = mode !== 'flying' ? 'We just took off' : trip.flight?.aboard === false ? 'Stop following' : 'We have landed'
  $('play').hidden = mode === 'flying'
  $('gps').hidden = mode !== 'flying'
  fitMap()
}

/* A notice without sound, only while the page is open */
let hush
function tell() {
  if (document.hidden) return
  const place = trip.places.find((p) => p.at > km && p.at - km <= NOTICE_KM && !trip.told?.includes(p.id))
  if (!place) return
  trip.told = [...(trip.told ?? []), place.id]
  store.set('trip', trip)
  const notice = $('notice')
  $('notice-text').textContent = `${place.name} is coming up, ${where(place)}.`
  notice.onclick = () => { notice.hidePopover?.(); fromShelf = false; openPlace(place) }
  notice.showPopover?.()
  clearTimeout(hush)
  hush = setTimeout(() => notice.matches(':popover-open') && notice.hidePopover(), 8000)
}

/* Reading */
const inTrip = (place) => trip?.places.some((p) => p.id === place.id)
// What you bookmarked stays readable after the flight is gone
const isOpen = (place) => (inTrip(place) ? opened(place) : true)

function openPlace(place) {
  if (mode === 'preview') stop()
  const again = view === 'place'
  fillPlace(place)
  stage('place')
  if (inTrip(place)) map.focus(place)
  // The browser's back button leads back to the list
  history[again ? 'replaceState' : 'pushState']({ place: place.id }, '')
  toPanel()
  $('place-name').focus({ preventScroll: true })
}

// On a phone the panel is under the map
function toPanel() {
  const top = $('panel').getBoundingClientRect().top
  if (innerWidth <= 900) scrollTo({ top: scrollY + top - document.querySelector('.side').offsetHeight })
}

function leavePlace() {
  if (view !== 'place') return
  const back = fromShelf || !trip
  shown = null
  if (trip) map.focus(null)
  if (back) showShelf()
  else {
    stage('trip')
    toPanel()
  }
}
$('place-back').addEventListener('click', () => (history.state?.place ? history.back() : leavePlace()))
addEventListener('popstate', leavePlace)

function fillPlace(place) {
  shown = place
  const open = isOpen(place)
  $('panel').dataset.open = String(open)
  $('place-back-text').textContent = fromShelf ? 'Bookmarks' : 'All places'
  $('place-name').textContent = place.name
  $('place-about').textContent = [place.about || place.kind, inTrip(place) && where(place)].filter(Boolean).join(' · ')
  const photo = $('place-photo')
  photo.hidden = !place.photo
  if (place.photo) photo.src = place.photo
  else photo.removeAttribute('src')
  photo.alt = place.photo ? place.name : ''

  const words = open ? place.long : place.teaser
  const paragraphs = (words || 'This story has not downloaded yet. Go back to your flight and download it while you are online.').split(/\n+/)
  // A small picture sits in the corner of the text: a second photo, or the stamp until there is one
  const corner = make('div', { className: 'corner' }, stamp(place.stamp))
  if (place.photo2) {
    const small = make('img', { src: place.photo2, alt: '' })
    small.addEventListener('error', () => small.replaceWith(stamp(place.stamp)))
    corner.replaceChildren(small)
  }
  $('place-text').replaceChildren(corner, ...paragraphs.map((p) => make('p', { textContent: p })))
  $('lock').hidden = open
  if (!open) lockTime(place)
  $('source').hidden = !place.long
  $('source-link').href = `https://en.wikipedia.org/wiki/${encodeURIComponent(place.title.replaceAll(' ', '_'))}`

  const list = fromShelf ? saved : trip?.places ?? saved
  const index = list.findIndex((p) => p.id === place.id)
  $('previous').disabled = index <= 0
  $('following').disabled = index < 0 || index >= list.length - 1
  $('previous').onclick = () => openPlace(list[index - 1])
  $('following').onclick = () => openPlace(list[index + 1])
  showKept()
}

function lockTime(place) {
  $('lock-time').textContent = `The full story opens in ${duration(minutesUntil(place.at - OPENS_KM))}`
}

$('place-photo').addEventListener('error', () => { $('place-photo').hidden = true })

/* Bookmarks */
function showKept() {
  const on = kept(shown)
  $('bookmark').setAttribute('aria-pressed', String(on))
  $('bookmark-text').textContent = on ? 'Bookmarked' : 'Bookmark'
}

$('bookmark').addEventListener('click', () => {
  saved = kept(shown) ? saved.filter((s) => s.id !== shown.id) : [...saved, shown]
  store.set('saved', saved)
  showKept()
  countSaved()
})

function countSaved() {
  for (const count of document.querySelectorAll('.saved-count')) count.textContent = saved.length || ''
}

function showShelf() {
  $('shelf-empty').hidden = saved.length > 0
  $('shelf-list').replaceChildren(...saved.map((place) => {
    const button = make('button', { type: 'button' }, stamp(place.stamp),
      make('strong', { textContent: place.name }), make('em', { textContent: place.teaser || place.about || place.kind }))
    button.addEventListener('click', () => { fromShelf = true; openPlace(place) })
    return make('li', {}, button)
  }))
  shown = null
  if (trip) map.focus(null)
  stage('shelf')
}

document.querySelector('.open-shelf').addEventListener('click', () => {
  if (view === 'searching') return
  scrollTo({ top: 0 })
  showShelf()
  $('shelf-title').focus({ preventScroll: true })
})
$('shelf-back').addEventListener('click', () => {
  fromShelf = false
  stage(trip ? 'trip' : 'form')
})

/* Ready for the flight without wifi */
async function morePhotos(current) {
  keepPhotos()
  await addSecondPhotos(current.places)
  if (trip !== current) return
  store.set('trip', trip)
  if (view === 'place' && shown?.photo2) fillPlace(shown)
  keepPhotos()
}

async function keepPhotos() {
  if (!('caches' in window) || !trip) return
  try {
    const cache = await caches.open('strambo-photos')
    const wanted = new Set([...trip.places, ...saved].flatMap((p) => [p.photo, p.photo2]).filter(Boolean))
    for (const request of await cache.keys()) if (!wanted.has(request.url)) await cache.delete(request)
    for (const url of wanted) if (!(await cache.match(url))) await keepPhoto(cache, url).catch(() => {})
  } catch { /* the stories still work without photos */ }
}

async function keepPhoto(cache, url) {
  const response = await fetch(url, { mode: 'cors' }).catch(() => fetch(url, { mode: 'no-cors' }))
  if (response.ok || response.type === 'opaque') await cache.put(url, response)
}

if ('serviceWorker' in navigator) {
  // A new version of the site took over: start again with all of its files
  if (navigator.serviceWorker.controller) navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true })
  navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready).then(async () => {
    // The fonts load before the service worker does, so hand them over once
    const fonts = performance.getEntriesByType('resource').map((r) => r.name).filter((url) => /fonts\.g(oogleapis|static)\.com/.test(url))
    const cache = await caches.open('strambo-fonts')
    for (const url of new Set(fonts)) if (!(await cache.match(url))) await cache.add(new Request(url, { mode: 'cors' })).catch(() => {})
  }).catch((error) => console.warn('No offline copy:', error.message))
}

/* Pick up where you left off */
countSaved()
buttons()
browse().catch((error) => console.warn('No flights to browse:', error.message))
let last = store.get('trip', null)
if (last?.path && Date.now() - last.foundAt > PATH_DAYS * 86400e3) {
  last = null
  store.set('trip', null)
}
const link = new URLSearchParams(location.search)
if (last?.places && (!link.has('from') || (link.get('from') === last.from.code && link.get('to') === last.to.code))) {
  trip = last
  km = trip.flight ? 0 : Math.min(trip.reached, trip.km)
  from.set(trip.from)
  to.set(trip.to)
  showTrip()
  if (trip.flight) fly({ aboard: trip.flight.aboard ?? true })
} else if (link.has('from')) {
  Promise.all([airport(link.get('from')), airport(link.get('to'))]).then(([a, b]) => {
    if (!a || !b || a.code === b.code) return
    from.set(a)
    to.set(b)
    pickFlight(a, b)
  }).catch(() => {})
}

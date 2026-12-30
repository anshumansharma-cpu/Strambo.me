// The Strambo web app: say where you are flying, see what lies below, and read about it
import { airport } from './airports.js'
import { askWhere } from './ask.js'
import { startMaps } from './start.js'
import { RouteMap } from './map.js'
import { TripMap } from './tripmap.js'
import { ground } from './basemap.js'
import { addStories, addPhotos } from './wikipedia.js'
import { cardPhotos, fillCard, Viewer } from './photos.js'
import { article, articleLink, keepArticles } from './article.js'
import { factInArticle } from './facts.js'
import { articleView } from './reader.js'
import { tripLine, cumulativeKm, haversineKm, locateOnLine, gapsIn } from './geo.js'
import { realPath, flightOptions, airlineName } from './flights.js'
import { LIKES } from './likes.js'

const NOTICE_KM = 60 // a quiet notice says a place is coming up this far ahead
const PATH_DAYS = 30 // FlightAware's data may be kept this long
const OFF_ROUTE_KM = 250 // farther than this from the route, the location is not from this flight
const PREVIEW_SECONDS = 40
const PICKS = 4 // raise this when the way the places are picked changes, so that kept flights get new ones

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
let origin = 'trip' // where the open place was opened from: 'trip', 'shelf' or 'start'
let closeup = null // the large map on the first screen

// Two maps for your flight: the drawing works without a connection, and the other goes down to the streets
const drawing = new RouteMap($('map'), { onPlace: (place) => openPlace(place, 'trip'), onFlight: (flight) => flight.open() })
const streets = new TripMap($('trip-map'), {
  onPlace: (place) => openPlace(place, 'trip'),
  onState: (up) => { $('app').dataset.streets = up ? 'yes' : 'no' },
  foot: () => Number($('map').dataset.foot ?? 0),
})
const map = {
  browse(flights) { streets.hide(); drawing.browse(flights) },
  highlight: (index) => drawing.highlight(index),
  show(trip) { drawing.show(trip); streets.show(trip) },
  focus(place) { drawing.focus(place); streets.focus(place) },
  move(km) { drawing.move(km); streets.move(km) },
  zoom: (factor) => (streets.up ? streets.zoom(factor) : drawing.zoom(factor)),
}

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
const where = (place) => (place.off < 3 ? 'right below you' : `${place.off} km to the ${place.side}`)
const spot = ([lon, lat]) => `${Math.abs(lat).toFixed(4)}° ${lat < 0 ? 'S' : 'N'}, ${Math.abs(lon).toFixed(4)}° ${lon < 0 ? 'W' : 'E'}`
const kept = (place) => saved.some((s) => s.id === place.id)

/* Finding the places */
for (const [key, { label }] of Object.entries(LIKES)) {
  const box = make('input', { type: 'checkbox', name: 'like', value: key, checked: store.get('likes', []).includes(key) })
  $('likes').append(make('label', {}, box, make('span', { textContent: label })))
}

const ask = askWhere($('finder'), { onRoute: pickFlight, onNumber: findNumber })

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
async function findNumber(number) {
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
    say(navigator.onLine ? `We could not find a recent ${number}. Try the two cities instead.` : 'You are offline. Look up your flight before you board.')
    return
  }
  ask.set(a, b)
  choices = []
  const liked = await askLikes({ from: a, to: b })
  if (turn !== search) return
  find(a, b, liked, flight)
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
    const result = await choose({ from: a.coord, to: b.coord, path, likes, seed: Date.now() }, (count) => {
      $('progress').textContent = `Sorting through ${count.toLocaleString('en')} places…`
    })
    await wait
    if (turn !== search) return
    $('progress').textContent = `Fetching ${result.places.length} stories…`
    await addStories(result.places)
    if (turn !== search) return
    trip = { from: a, to: b, likes, ...result, path, minutes: flight?.minutes ?? null, number: flight?.flight, flown: flight?.date, source: flight?.source, foundAt: Date.now(), position: 0, picks: PICKS }
    if (flight?.legs) planStop(flight)
    km = 0
    store.set('trip', trip)
    history.replaceState(null, '', `?from=${a.code}&to=${b.code}`)
    $('resume').hidden = true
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

/** What the panel shows: 'start', 'searching', 'options', 'likes', 'trip', 'place', 'topic' or 'shelf' */
const scrolled = {}
function stage(name) {
  scrolled[view] = [$('panel').scrollTop, scrollY]
  const before = view
  view = name === 'form' ? 'start' : name
  for (const part of document.querySelectorAll('[data-view]')) part.hidden = part.dataset.view !== view
  const choosing = ['searching', 'options', 'likes'].includes(view)
  const onFlight = Boolean(trip) && !choosing && view !== 'start'
  document.querySelector('.fly-bar').hidden = !onFlight
  document.querySelector('.map-tools').hidden = choosing
  $('view-menu').hidden = true
  // Without a flight the map area shows the close-ups
  $('app').dataset.map = onFlight || choosing ? 'route' : 'close'
  $('app').dataset.showing = view
  // Going back to the list, or from a topic to the place, keeps your place in it
  const back = (view === 'trip' && before === 'place') || (view === 'place' && before === 'topic')
  $('panel').scrollTop = back ? scrolled[view][0] : 0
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
  $('resume').hidden = true
  if (list) return stage('options')
  history.replaceState(null, '', location.pathname)
  stage('form')
})

$('options-back').addEventListener('click', () => {
  choices = []
  history.replaceState(null, '', location.pathname)
  stage('form')
})

const zoom = (factor) => ($('app').dataset.map === 'close' ? closeup : map)?.zoom(factor)
// A click is one step. Holding the button keeps going.
for (const [id, factor] of [['zoom-in', 2.5], ['zoom-out', 1 / 2.5]]) {
  let holding
  let held = false
  const stopHolding = () => clearInterval(holding)
  $(id).addEventListener('pointerdown', () => {
    held = false
    clearInterval(holding)
    holding = setInterval(() => { held = true; zoom(factor) }, 320)
  })
  for (const type of ['pointerup', 'pointerleave', 'pointercancel']) $(id).addEventListener(type, stopHolding)
  $(id).addEventListener('click', () => { if (!held) zoom(factor); held = false })
}

/* The menu with the views of the map */
$('views').addEventListener('click', () => {
  $('view-menu').hidden = !$('view-menu').hidden
  $('views').setAttribute('aria-expanded', String(!$('view-menu').hidden))
  if (!$('view-menu').hidden) $('view-menu').querySelector('input:checked').focus({ preventScroll: true })
})
function closeViews() {
  $('view-menu').hidden = true
  $('views').setAttribute('aria-expanded', 'false')
}
addEventListener('pointerdown', (event) => { if (!event.target.closest('.views')) closeViews() })
document.querySelector('.views').addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || $('view-menu').hidden) return
  closeViews()
  $('views').focus()
})
for (const input of document.querySelectorAll('[name="ground"]')) {
  input.checked = input.value === ground.view
  input.addEventListener('change', () => ground.set({ view: input.value }))
}
$('ground-names').checked = ground.names
$('ground-names').addEventListener('change', (event) => ground.set({ names: event.target.checked }))

/* The flight */
function showTrip() {
  stage('trip')
  $('new-flight-text').textContent = others() ? 'Other flights' : 'New flight'
  $('trip-title').textContent = `${trip.from.city} to ${trip.to.city}`
  $('trip-flight').textContent = trip.number ? trip.number + '.' : ''
  $('trip-flight').hidden = !trip.number
  $('trip-facts').textContent = `${trip.km.toLocaleString('en')} km, about ${duration(airMinutes())} in the air. ` +
    `${trip.places.length} places picked from ${trip.nearby.toLocaleString('en')} near your route.`
  forgetPdf()
  $('path-note').textContent = pathNote()
  $('ocean').hidden = longestGap() < 1500
  $('position').max = trip.km
  $('stops').replaceChildren(...trip.places.map((place, i) => {
    const button = make('button', { type: 'button' }, stamp(place.stamp),
      make('strong', { textContent: place.name }), make('em', { textContent: place.teaser || place.about || place.kind }),
      make('span', { className: 'when' }))
    button.addEventListener('click', () => openPlace(place, 'trip'))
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
  if (!trip.path) return 'This line is the shortest path, not a real flight. Planes bend around mountains, weather and closed airspace.'
  const missing = Math.round(gapsIn(trip.path).reduce((sum, [a, b]) => sum + haversineKm(a, b), 0) / 10) * 10
  const guess = missing && `The dashed part (${missing.toLocaleString('en')} km) was not tracked, so there the line is our guess.`
  if (trip.legs) {
    const [known, unknown] = [true, false].map((is) => trip.legs.filter((leg) => leg.known === is).map((leg) => leg.number).join(' and '))
    return [
      known && `This is where ${known} really flew on a recent day, tracked by FlightAware.`,
      unknown && `We have no path for ${unknown}, so that part is the shortest way.`,
      guess,
    ].filter(Boolean).join(' ')
  }
  const day = new Date(trip.flown + 'T12:00:00Z').toLocaleDateString('en', { day: 'numeric', month: 'long', timeZone: 'UTC' })
  if (trip.source !== 'flown') return `This is the route planned for ${trip.number} on ${day}, from FlightAware.`
  const longer = Math.round((trip.km / haversineKm(trip.from.coord, trip.to.coord) - 1) * 100)
  return [
    `This is where ${trip.number} really flew on ${day}, tracked by FlightAware.`,
    longer >= 5 && `It is ${longer}% longer than the shortest path. Planes go around high mountains, weather and closed airspace.`,
    guess,
  ].filter(Boolean).join(' ')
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

/* The whole flight as a PDF. Its library only loads when you ask for one. */
let file = null // the address of the last one made
function forgetPdf() {
  if (file) URL.revokeObjectURL(file)
  file = null
  $('pdf').disabled = false
  $('pdf').textContent = 'Download as a PDF'
  $('pdf-note').textContent = 'Every place with its long story and photos, to read offline or print.'
}

$('pdf').addEventListener('click', async () => {
  const current = trip
  forgetPdf()
  $('pdf').disabled = true
  $('pdf').textContent = 'Making your PDF…'
  $('pdf-note').textContent = 'Collecting the stories. This can take a minute.'
  try {
    const { makePdf } = await import('./pdf.js')
    const made = await makePdf(current, {
      facts: [current.number, `${current.km.toLocaleString('en')} km, about ${duration(airMinutes())} in the air`, `${current.places.length} places. Made on ${new Date().toLocaleDateString('en', { day: 'numeric', month: 'long', year: 'numeric' })} at strambo.me`].filter(Boolean),
      whenOf: (place) => `${duration(Math.round(minuteAt(place.at)))} in`,
      whereOf: where,
      onStep: (done, total) => { if (trip === current) $('pdf').textContent = `Collecting story ${done} of ${total}…` },
    })
    if (trip !== current) return
    file = URL.createObjectURL(made.blob)
    const link = make('a', { href: file, download: made.name, textContent: 'Save it again', className: 'plain' })
    link.click()
    $('pdf').disabled = false
    $('pdf').textContent = 'Download as a PDF'
    $('pdf-note').replaceChildren(`Your PDF is ready, ${made.pages} pages. `, link, made.missing ? `. ${made.missing} ${made.missing === 1 ? 'story is' : 'stories are'} short, because Wikipedia did not answer. Try again in a few minutes for the long ones.` : '.')
  } catch (error) {
    console.error(error)
    if (trip !== current) return
    forgetPdf()
    $('pdf-note').textContent = navigator.onLine ? 'The PDF did not work. Please try again.' : 'You are offline. Make the PDF while you have a connection.'
  }
})

function moveTo(next, time) {
  km = Math.max(0, Math.min(trip.km, next))
  minute = time ?? minuteAt(km)
  trip.position = km
  map.move(km)
  $('position').value = km
  $('position').setAttribute('aria-valuetext', `${Math.round(km)} of ${trip.km} km`)
  const ahead = trip.places.find((place) => place.at > km)
  const left = ahead && minutesUntil(ahead.at)
  $('next').textContent = ahead ? `Next: ${ahead.name}, ${where(ahead)}, in ${duration(left)}` : `Next: ${trip.to.city}`
  ;[...$('stops').querySelectorAll('li:not(.change)')].forEach((item, i) => {
    const place = trip.places[i]
    item.classList.toggle('next', place === ahead)
    // How long after take-off you pass it, or how long from now once you are flying
    const when = mode !== 'flying' ? `${duration(Math.round(minuteAt(place.at)))} in` : place.at > km ? `in ${duration(minutesUntil(place.at))}` : 'Passed'
    const label = item.querySelector('.when')
    if (label.textContent !== when) label.textContent = when
  })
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
  notice.onclick = () => { notice.hidePopover?.(); openPlace(place, 'trip') }
  notice.showPopover?.()
  clearTimeout(hush)
  hush = setTimeout(() => notice.matches(':popover-open') && notice.hidePopover(), 8000)
}

/* Reading */
const inTrip = (place) => trip?.places.some((p) => p.id === place.id)
function openPlace(place, from = origin) {
  origin = from
  if (mode === 'preview') stop()
  const again = view === 'place'
  fillPlace(place)
  stage('place')
  if (inTrip(place)) map.focus(place)
  // The browser's back button leads back to the list
  history[again ? 'replaceState' : 'pushState']({ place: place.id }, '')
  toPanel()
  $('place-name').focus({ preventScroll: true })
  morePhotosOf(place)
}

// On a phone the panel is under the map
function toPanel() {
  const top = $('panel').getBoundingClientRect().top
  if (innerWidth <= 900) scrollTo({ top: scrollY + top - document.querySelector('.side').offsetHeight, behavior: 'instant' })
}

/** A place from the close-ups on the first screen */
async function readFeatured({ title, name, stamp, coord, text }) {
  const place = { id: title, title, name, stamp, coord, teaser: text, fact: text }
  openPlace(place, 'start')
  await addStories([place])
  if (shown === place && $('place-article').hidden) fillPlace(place)
  await morePhotosOf(place)
}

/** The rest of the photos of the open place, if they have not come in yet */
async function morePhotosOf(place) {
  if (!place.long || place.photos) return
  await addPhotos([place])
  if (shown === place && place.photos) showPhotos(place)
}

function leavePlace() {
  if (view !== 'place') return
  shown = null
  if (trip) map.focus(null)
  if (origin === 'shelf') showShelf()
  else if (!trip) stage('start')
  else {
    stage('trip')
    toPanel()
  }
}
$('place-back').addEventListener('click', () => (history.state?.place ? history.back() : leavePlace()))
addEventListener('popstate', ({ state }) => {
  if (viewer.open) return viewer.close()
  if (state?.photos) { // forward again, to the photos closed a moment ago
    if (view === 'place' && opened?.[0] === shown) viewer.show(shown.name, opened[1], opened[2])
    return
  }
  if (state?.depth && trail.length >= state.depth) return showTopic(state.depth)
  if (view !== 'topic') return leavePlace()
  stage('place')
  if (innerWidth <= 900) scrollTo({ top: scrolled.place[1], behavior: 'instant' })
})

/* Reading on: the whole article, and from there any topic it links to, one after the other */
$('keep-reading').addEventListener('click', async () => {
  const place = shown
  $('keep-reading').disabled = true
  $('keep-reading').textContent = 'Opening the full story…'
  try {
    const page = await article(place.title)
    if (shown !== place) return
    $('place-article').replaceChildren(...articleView(page, { onTopic: (title) => openTopic(title, 1) }))
    $('place-short').hidden = true
    $('place-article').hidden = false
  } catch {
    if (shown === place) $('keep-reading').textContent = navigator.onLine ? 'That did not load. Try again' : 'You are offline. Try again later'
  } finally {
    $('keep-reading').disabled = false
  }
})

let trail = [] // the topics opened one from the other, starting from the place
let depth = 0 // how far along the trail the panel is
function openTopic(title, at) {
  trail = [...trail.slice(0, at - 1), title]
  history.pushState({ place: shown.id, depth: at }, '')
  showTopic(at)
}

async function showTopic(at) {
  depth = at
  const title = trail[at - 1]
  // Every step of the trail leads back to it
  $('trail').replaceChildren(...[shown.name, ...trail.slice(0, at)].map((name, i) => {
    const step = make(i === at ? 'span' : 'button', { textContent: name })
    if (i < at) {
      step.type = 'button'
      step.className = 'plain'
      step.addEventListener('click', () => history.go(i - at))
    } else step.setAttribute('aria-current', 'page')
    return make('li', {}, step)
  }))
  $('topic-name').textContent = title
  $('topic-text').replaceChildren(make('p', { className: 'note', textContent: 'Opening…' }))
  stage('topic')
  toPanel()
  $('topic-name').focus({ preventScroll: true })
  try {
    const page = await article(title)
    if (view !== 'topic' || depth !== at || trail[at - 1] !== title) return
    $('topic-name').textContent = page.title
    $('topic-text').replaceChildren(...articleView(page, { onTopic: (next) => openTopic(next, at + 1), lead: true }))
  } catch {
    if (view !== 'topic' || depth !== at) return
    const link = make('a', { href: articleLink(title), target: '_blank', rel: 'noopener', textContent: 'Read it on Wikipedia' })
    $('topic-text').replaceChildren(make('p', { className: 'note' }, 'This topic did not load. ', link))
  }
}
$('topic-back').addEventListener('click', () => history.back())

function fillPlace(place) {
  shown = place
  $('place-back-text').textContent = { shelf: 'Bookmarks', trip: 'All places', start: 'Back' }[origin]
  $('place-name').textContent = place.name
  $('place-spot').textContent = spot(place.coord)
  $('place-spot').href = `https://www.openstreetmap.org/?mlat=${place.coord[1]}&mlon=${place.coord[0]}#map=15/${place.coord[1]}/${place.coord[0]}`
  $('place-about').textContent = [place.about || place.kind, inTrip(place) && where(place)].filter(Boolean).join(' · ')
  const paragraphs = (place.teaser || 'The short version has not downloaded yet.').split(/\n+/)
  $('place-text').replaceChildren(...paragraphs.map((p) => make('p', { textContent: p })))
  showPhotos(place)
  $('source-link').href = articleLink(place.title)
  $('place-short').hidden = false
  $('place-article').hidden = true
  $('place-article').replaceChildren()
  $('keep-reading').textContent = 'Keep reading'
  trail = []

  const list = { shelf: saved, trip: trip?.places, start: [place] }[origin] ?? [place]
  const index = list.findIndex((p) => p.id === place.id)
  $('previous').disabled = index <= 0
  $('following').disabled = index < 0 || index >= list.length - 1
  document.querySelector('.turn').hidden = list.length < 2
  $('previous').onclick = () => openPlace(list[index - 1])
  $('following').onclick = () => openPlace(list[index + 1])
  showKept()
}

/* The photos over the whole screen. The browser's back button closes them. */
const viewer = new Viewer($('viewer'), { onClose: () => history.back() })
let opened = null // what the viewer showed last
function showPhotos(place) {
  const photos = fillCard($('place-photos'), place, { onOpen: openPhotos })
  // Without any photo, the stamp sits in the corner of the text
  $('place-text').querySelector('.corner')?.remove()
  if (!photos) $('place-text').prepend(make('div', { className: 'corner' }, stamp(place.stamp)))
}
function openPhotos(photos, index) {
  opened = [shown, photos, index]
  history.pushState({ place: shown.id, photos: true }, '')
  viewer.show(shown.name, photos, index)
}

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
    button.addEventListener('click', () => openPlace(place, 'shelf'))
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
  stage(trip ? 'trip' : 'form')
})

/* Ready for the flight without wifi */
async function morePhotos(current) {
  keepPhotos()
  // The whole articles come in to be read without wifi, and often hold something better than the opening lines
  keepArticles([...current.places, ...saved].map((place) => place.title), (title, page) => {
    const place = current.places.find((other) => other.title === title)
    const fact = page && place && !place.fact && factInArticle(page.blocks, place.name)
    if (!fact) return
    place.fact = place.teaser = fact
    if (trip !== current) return
    store.set('trip', trip)
    const line = $('stops').querySelectorAll('li:not(.change) em')[current.places.indexOf(place)]
    if (line) line.textContent = fact
    if (view === 'place' && shown === place && $('place-article').hidden) fillPlace(place)
  }).catch(() => {})
  await addPhotos(current.places)
  if (trip !== current) return
  store.set('trip', trip)
  if (view === 'place' && shown?.photos) showPhotos(shown)
  keepPhotos()
}

async function keepPhotos() {
  if (!('caches' in window) || !trip) return
  try {
    const cache = await caches.open('strambo-photos')
    const wanted = new Set([...trip.places, ...saved].flatMap(cardPhotos))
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
stage('start')
startMaps({
  onRead: (place) => readFeatured(place),
  onFlight: async (shot) => {
    const path = shot.path ?? await realPath({ flight: shot.flight.flight }).catch(() => null)
    ask.set(shot.from, shot.to)
    choices = []
    find(shot.from, shot.to, [], path)
  },
}).then((big) => { closeup = big }).catch((error) => console.warn('No close-up maps:', error.message))
let last = store.get('trip', null)
if (last?.path && Date.now() - last.foundAt > PATH_DAYS * 86400e3) {
  last = null
  store.set('trip', null)
}
const link = new URLSearchParams(location.search)
function resume() {
  trip = last
  km = trip.flight ? 0 : Math.min(trip.position ?? 0, trip.km)
  ask.set(trip.from, trip.to)
  history.replaceState(null, '', `?from=${trip.from.code}&to=${trip.to.code}`)
  showTrip()
  if (trip.flight) fly({ aboard: trip.flight.aboard ?? true })
  else if (trip.picks !== PICKS && navigator.onLine) pickAgain()
}
/** New places for a flight that was found with an older way of picking. The old ones stay until the new ones are there. */
async function pickAgain() {
  const old = trip
  try {
    const result = await choose({ from: old.from.coord, to: old.to.coord, path: old.path, likes: old.likes ?? [], seed: Date.now() }, () => {})
    if (await addStories(result.places) === result.places.length || trip !== old || view !== 'trip' || mode !== 'still') return
    trip = { ...old, ...result, picks: PICKS }
    store.set('trip', trip)
    showTrip()
    morePhotos(trip)
  } catch (error) { console.warn('The old places stay:', error.message) }
}
if (last?.places && (last.flight || (link.get('from') === last.from.code && link.get('to') === last.to.code))) {
  resume()
} else if (link.has('from')) {
  Promise.all([airport(link.get('from')), airport(link.get('to'))]).then(([a, b]) => {
    if (!a || !b || a.code === b.code) return
    ask.set(a, b)
    pickFlight(a, b)
  }).catch(() => {})
}
if (last?.places && !trip) {
  // The first screen comes first, with a way back to the flight you looked up before
  $('resume').textContent = `Back to your flight from ${last.from.city} to ${last.to.city}`
  $('resume').hidden = false
  $('resume').addEventListener('click', resume)
}

// The Strambo web app: say where you are flying, see what lies below, and read about it
import { airport } from './airports.js'
import { askWhere } from './ask.js'
import { startMaps } from './start.js'
import { RouteMap } from './map.js'
import { TripMap } from './tripmap.js'
import { ground } from './basemap.js'
import { addStories, addPhotos } from './wikipedia.js'
import { addSummary, addSummaries } from './summary.js'
import { cardPhotos, fillCard, Viewer } from './photos.js'
import { article, articleLink, keepArticles, restOf, wordsOf } from './article.js'
import { factInArticle } from './facts.js'
import { articleView } from './reader.js'
import { SOURCES } from './sources.js'
import { foreign, wikiOf } from './wiki.js'
import { tripLine, cumulativeKm, haversineKm, gapsIn } from './geo.js'
import { realPath, flightOptions, airlineName } from './flights.js'
import { LIKES } from './likes.js'
import { readWish } from './wish.js'

const PATH_DAYS = 30 // FlightAware's data may be kept this long
const PICKS = 11 // raise this when the way the places are picked changes, so that kept flights get new ones

const $ = (id) => document.getElementById(id)
const store = {
  get(key, fallback) { try { return JSON.parse(localStorage.getItem(`strambo.${key}`)) ?? fallback } catch { return fallback } },
  set(key, value) { try { localStorage.setItem(`strambo.${key}`, JSON.stringify(value)) } catch { /* private browsing or full */ } },
}

let trip = null
let shown = null // the place in the panel
let view = 'start' // what the panel shows
let search = 0
let origin = 'trip' // where the open place was opened from: 'trip' or 'start'
let closeup = null // the large map on the first screen

// Two maps for your flight: the drawing works without a connection, and the other goes down to the streets
const drawing = new RouteMap($('map'), { onPlace: (place) => openPlace(place, 'trip'), onFlight: (flight) => flight.open() })
const streets = new TripMap($('trip-map'), {
  onPlace: (place) => openPlace(place, 'trip'),
  onState: (up) => { $('app').dataset.streets = up ? 'yes' : 'no' },
})
const map = {
  browse(flights) { streets.hide(); drawing.browse(flights) },
  highlight: (index) => drawing.highlight(index),
  show(trip) { drawing.show(trip); streets.show(trip) },
  focus(place) { drawing.focus(place); streets.focus(place) },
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
function duration(minutes) {
  if (minutes < 60) return `${Math.max(1, minutes)}\u00A0min`
  const rest = minutes % 60
  return `${Math.floor(minutes / 60)}\u00A0h${rest ? `\u00A0${rest}\u00A0min` : ''}`
}
const where = (place) => (place.off < 3 ? 'right below you' : `${place.off} km to the ${place.side}`)
const capital = (words) => words[0].toUpperCase() + words.slice(1)

/* Finding the places */
for (const [key, { label }] of Object.entries(LIKES)) {
  const box = make('input', { type: 'checkbox', name: 'like', value: key, checked: store.get('likes', []).includes(key) })
  $('likes').append(make('label', {}, box, make('span', { textContent: label })))
}

$('wish').value = store.get('wish', '')

const ask = askWhere($('finder'), { onRoute: pickFlight, onNumber: findNumber })

/* What you love: a step of its own that you can skip. The paths load behind it. */
const likes = () => new FormData($('taste')).getAll('like')
const typed = () => $('wish').value.trim()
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
  $('likes-done').textContent = count ? `Show my places (${count} picked)` : typed() ? 'Show my places' : 'Surprise me'
}
$('likes').addEventListener('change', countLikes)
$('wish').addEventListener('input', countLikes)
$('wish').addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return
  event.preventDefault()
  $('taste').requestSubmit()
})
function doneLiking() {
  store.set('likes', likes())
  store.set('wish', typed())
  $('wish').blur() // so that the keyboard goes away
  answer(likes())
}
$('taste').addEventListener('submit', (event) => {
  event.preventDefault()
  doneLiking()
})
$('skip').addEventListener('click', () => {
  $('taste').reset()
  $('wish').value = ''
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
  await find(a, b, [], flight, '')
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
async function find(a, b, likes, flight = null, text = typed()) {
  const turn = ++search
  say('')
  stage('searching')
  scrollTo({ top: 0 }) // on a phone the map is above the panel
  $('progress').textContent = 'Loading the places…'
  try {
    const path = flight?.path ?? null
    const wait = new Promise((resolve) => setTimeout(resolve, 1600)) // long enough to read
    const wish = await readWish(text)
    if (turn !== search) return
    const result = await choose({ from: a.coord, to: b.coord, path, likes, wish, seed: Date.now() }, (count) => {
      $('progress').textContent = wish ? `Looking for “${wish.text}” among ${count.toLocaleString('en')} places…` : `Sorting through ${count.toLocaleString('en')} places…`
    })
    await wait
    if (turn !== search) return
    $('progress').textContent = `Fetching ${result.places.length} stories…`
    await addStories(result.places)
    if (turn !== search) return
    trip = { from: a, to: b, likes, wish, ...result, path, minutes: flight?.minutes ?? null, number: flight?.flight, flown: flight?.date, source: flight?.source, foundAt: Date.now(), picks: PICKS }
    if (flight?.legs) planStop(flight)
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

/** What the panel shows: 'start', 'searching', 'options', 'likes', 'trip', 'place' or 'topic' */
const scrolled = {}
function stage(name) {
  scrolled[view] = [$('panel').scrollTop, scrollY]
  const before = view
  view = name === 'form' ? 'start' : name
  for (const part of document.querySelectorAll('[data-view]')) part.hidden = part.dataset.view !== view
  const choosing = ['searching', 'options', 'likes'].includes(view)
  const onFlight = Boolean(trip) && !choosing && view !== 'start'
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
}

// From a flight you picked, back goes to the others on the list
const others = () => choices.some((option) => option.from.code === trip?.from.code && option.to.code === trip?.to.code)
$('new-flight').addEventListener('click', () => {
  const list = others()
  trip = null
  store.set('trip', null)
  $('resume').hidden = true
  if (list) return stage('options')
  history.replaceState(null, '', location.pathname)
  stage('form')
})

/* The name in the bar leads to the first screen from anywhere. The flight stays a tap away. */
document.querySelector('.home').addEventListener('click', (event) => {
  if (event.metaKey || event.ctrlKey || event.shiftKey) return // a new tab
  event.preventDefault()
  if (view === 'start') return scrollTo({ top: 0 })
  search++ // whatever is loading is no longer wanted
  if (trip) {
    map.focus(null)
    offerFlight(trip)
  }
  trip = shown = null
  choices = []
  trail = []
  say('')
  $('where').value = ''
  $('where').dispatchEvent(new Event('input'))
  history.replaceState(null, '', location.pathname)
  stage('start')
  scrollTo({ top: 0, behavior: 'instant' })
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
    `${trip.places.length} places picked from ${trip.nearby.toLocaleString('en')} near your route.` + wishNote()
  forgetPdf()
  $('path-note').textContent = pathNote()
  $('ocean').hidden = longestGap() < 1500
  $('stops').replaceChildren(...trip.places.map((place, i) => {
    const button = make('button', { type: 'button' }, stamp(place.stamp),
      make('strong', { textContent: place.name }), make('em', { textContent: place.teaser || place.about || place.kind }),
      make('span', { className: 'when', textContent: `${duration(Math.round(minuteAt(place.at)))} in` })) // after take-off
    button.addEventListener('click', () => openPlace(place, 'trip'))
    return make('li', { value: i + 1, className: place.wished ? 'wished' : '' }, button)
  }))
  if (trip.stop) {
    const after = trip.places.findIndex((place) => place.at > trip.stop.at)
    $('stops').insertBefore(make('li', { className: 'change', textContent: `Change planes in ${trip.stop.airport.city}, ${duration(trip.stop.wait)}` }), $('stops').children[after] ?? null)
  }
  storiesMissing()
  map.show(trip)
}

function wishNote() {
  if (!trip.wish) return ''
  const count = trip.places.filter((place) => place.wished).length
  const missed = trip.missed ? ' Wikipedia did not answer everything, so we may have missed some. Search again in a few minutes.' : ''
  if (!count) return trip.missed ? ` We found nothing for “${trip.wish.text}”, so this is a mix.${missed}` : ` Nothing near it matches “${trip.wish.text}”, so this is a mix.`
  return ` ${count === 1 ? 'The one in purple matches' : `The ${count} in purple match`} “${trip.wish.text}”.${missed}`
}

function pathNote() {
  if (!trip.path) return 'This line is the shortest path, not a real flight. Planes bend around mountains, weather and closed airspace.'
  const missing = Math.round(gapsIn(trip.path).reduce((sum, [a, b]) => sum + haversineKm(a, b), 0) / 10) * 10
  const guess = missing && `FlightAware has no positions for ${missing.toLocaleString('en')} km of it, so there the line takes the shortest way.`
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

/* Reading */
const inTrip = (place) => trip?.places.some((p) => p.id === place.id)
function openPlace(place, from = origin) {
  origin = from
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
  if (!trip) stage('start')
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

/* Reading on: the rest of the article, and from there any topic it links to, one after the other */
$('keep-reading').addEventListener('click', async () => {
  const place = shown
  $('keep-reading').disabled = true
  $('keep-reading').textContent = 'Opening the full story…'
  try {
    const page = await article(place.title, { keep: inTrip(place) })
    pages.set(place, page)
    if (shown !== place) return
    const rest = restFor(place)
    if (!rest) return showText(place) // it has nothing to add
    $('place-article').replaceChildren(...articleView({ ...page, blocks: rest }, { onTopic: (title) => openTopic(title, 1) }))
    if (rest[0].type !== 'h2') $('place-article').prepend(make('h3', { textContent: FROM_WIKIPEDIA }))
    $('longer').hidden = $('keep-reading').hidden = $('source').hidden = true // the article ends with its own credit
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
    const step = make(i === at ? 'span' : 'button', { textContent: i ? wikiOf(name).name : name })
    if (i < at) {
      step.type = 'button'
      step.className = 'plain'
      step.addEventListener('click', () => history.go(i - at))
    } else step.setAttribute('aria-current', 'page')
    return make('li', {}, step)
  }))
  $('topic-name').textContent = wikiOf(title).name
  $('topic-text').replaceChildren(make('p', { className: 'note', textContent: 'Opening…' }))
  stage('topic')
  toPanel()
  $('topic-name').focus({ preventScroll: true })
  try {
    const page = await article(title)
    if (view !== 'topic' || depth !== at || trail[at - 1] !== title) return
    $('topic-name').textContent = wikiOf(page.title).name
    $('topic-text').replaceChildren(...articleView(page, { onTopic: (next) => openTopic(next, at + 1), lead: true }))
  } catch {
    if (view !== 'topic' || depth !== at) return
    const link = make('a', { href: articleLink(title), target: '_blank', rel: 'noopener', textContent: 'Read it on Wikipedia' })
    $('topic-text').replaceChildren(make('p', { className: 'note' }, 'This topic did not load. ', link))
  }
}
$('topic-back').addEventListener('click', () => history.back())

/* The summary, and under it how the article goes on from there. Grey lines while the summary is being written,
   and without one the article's own opening: a single odd sentence makes no sense on its own. */
const FROM_WIKIPEDIA = 'From the Wikipedia article'
const unsummed = new WeakSet()
const pages = new WeakMap() // the articles of the places that were opened
const restFor = (place) => !place.title ? null : pages.has(place) ? restOf(pages.get(place), { openingShown: !place.summary }) : undefined
function showText(place) {
  const waiting = Boolean(place.title) && !place.summary && !unsummed.has(place)
  const rest = restFor(place) // undefined until the article is here, null when it has nothing to add
  const opening = rest === null ? place.long : place.long?.replace(/\n+/g, ' ').slice(0, 700).replace(/([.!?]) [^.!?]*$/, '$1')
  const language = place.title && foreign(place.title)
  const words = place.summary || (language && opening ? `There is no English summary yet, so this is the article in ${language}.\n${opening}` : opening) || place.teaser || 'The short version has not downloaded yet.'
  $('place-text').classList.toggle('waiting', waiting)
  $('place-text').replaceChildren(...(waiting
    ? [make('span', { textContent: 'Summing up…' }), ...Array.from({ length: 5 }, () => make('i', { ariaHidden: 'true' }))]
    : words.split(/\n+/).map((p) => make('p', { textContent: p }))))
  $('summed').hidden = !place.summary
  if ($('place-article').hidden) {
    const more = (rest ?? []).filter(({ type }) => type === 'p' || type === 'li' || type === 'quote').map(({ parts }) => wordsOf(parts)).join(' ')
    $('longer').hidden = waiting || !more || Boolean(language) // the button says which language comes next
    $('longer-name').textContent = rest?.[0].type === 'h2' ? rest[0].text : FROM_WIKIPEDIA
    $('longer-text').textContent = more.slice(0, 600)
    $('longer-text').classList.toggle('cut', more.length > 180)
    $('keep-reading').hidden = !waiting && rest === null
  }
  showPhotos(place)
}

const keepReading = (place) => (place.title && foreign(place.title) ? `Read the article in ${foreign(place.title)}` : 'Keep reading')

/** Who wrote the words, and under which license */
function showSource(place) {
  const link = (href, textContent) => make('a', { href, textContent, target: '_blank', rel: 'noopener' })
  const source = SOURCES[place.source]
  const language = place.title && foreign(place.title)
  $('source').replaceChildren(...(source
    ? ['From ', link(source.link(place), source.name), ', ', link(source.license[1], source.license[0]), ...(place.photo ? ['. Photo from ', link(`https://commons.wikimedia.org/wiki/File:${encodeURIComponent(place.file.slice(3))}`, 'Wikimedia Commons')] : [])]
    : ['Text and photos from ', link(articleLink(place.title), language ? `Wikipedia in ${language}` : 'Wikipedia'), ', ', link('https://creativecommons.org/licenses/by-sa/4.0/', 'CC BY-SA')]))
  $('source').hidden = false
}

function fillPlace(place) {
  shown = place
  $('place-back-text').textContent = { trip: 'All places', start: 'Back' }[origin]
  $('place-name').textContent = place.name
  $('place-about').textContent = place.about || place.kind || ''
  $('place-where').textContent = inTrip(place) ? capital(where(place)) : ''
  $('place-article').hidden = true
  $('place-article').replaceChildren()
  showText(place)
  if (place.title && !pages.has(place)) {
    article(place.title, { keep: inTrip(place) }).then((page) => {
      pages.set(place, page)
      if (shown === place) showText(place)
    }).catch(() => {}) // the button tries again
  }
  if (place.title && !place.summary && !unsummed.has(place)) {
    addSummary(place).then(() => {
      if (!place.summary) unsummed.add(place)
      else if (inTrip(place)) tellInList(place)
      if (shown === place) showText(place)
    })
  }
  showSource(place)
  $('keep-reading').textContent = keepReading(place)
  trail = []

  const list = { trip: trip?.places, start: [place] }[origin] ?? [place]
  const index = list.findIndex((p) => p.id === place.id)
  $('previous').disabled = index <= 0
  $('following').disabled = index < 0 || index >= list.length - 1
  document.querySelector('.turn').hidden = list.length < 2
  $('previous').onclick = () => openPlace(list[index - 1])
  $('following').onclick = () => openPlace(list[index + 1])
}

/* The photos over the whole screen. The browser's back button closes them. */
const viewer = new Viewer($('viewer'), { onClose: () => history.back() })
let opened = null // what the viewer showed last
function showPhotos(place) {
  const photos = fillCard($('place-photos'), place, { onOpen: openPhotos })
  // Without any photo, the stamp sits in the corner of the text
  $('place-text').querySelector('.corner')?.remove()
  if (!photos && !$('place-text').classList.contains('waiting')) $('place-text').prepend(make('div', { className: 'corner' }, stamp(place.stamp)))
}
function openPhotos(photos, index) {
  opened = [shown, photos, index]
  history.pushState({ place: shown.id, photos: true }, '')
  viewer.show(shown.name, photos, index)
}

/* Ready for the flight without wifi */
async function morePhotos(current) {
  keepPhotos()
  // The whole articles come in to be read without wifi, and often hold something better than the opening lines
  keepArticles(current.places.flatMap((place) => place.title ?? []), (title, page) => {
    const place = current.places.find((other) => other.title === title)
    const fact = page && place && !place.fact && !foreign(place.title) && factInArticle(page.blocks, place.name)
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
  // First the ones that cannot be read in English without a summary
  const summed = current.places.filter((place) => place.title).sort((a, b) => Boolean(foreign(b.title)) - Boolean(foreign(a.title)))
  await addSummaries(summed, (place) => {
    if (trip !== current) return false
    tellInList(place)
  })
}

/** Keeps a new summary. A place with an article in another language only now has a line in English for the list. */
function tellInList(place) {
  if (foreign(place.title)) {
    place.teaser = place.summary.match(/^.{30,}?[.!?](?= |$)/)?.[0] ?? place.summary
    const line = $('stops').querySelectorAll('li:not(.change) em')[trip.places.indexOf(place)]
    if (line) line.textContent = place.teaser
  }
  store.set('trip', trip)
}

async function keepPhotos() {
  if (!('caches' in window) || !trip) return
  try {
    const cache = await caches.open('strambo-photos')
    const wanted = trip.places.flatMap(cardPhotos)
    const known = new Set(wanted.flat())
    for (const request of await cache.keys()) if (!known.has(request.url)) await cache.delete(request)
    for (const addresses of wanted) { // the best size that loads
      const kept = await Promise.all(addresses.map((url) => cache.match(url)))
      if (!kept.some(Boolean)) for (const url of addresses) if (await keepPhoto(cache, url).catch(() => false)) break
    }
  } catch { /* the stories still work without photos */ }
}

async function keepPhoto(cache, url) {
  const response = await fetch(url, { mode: 'cors' }).catch(() => fetch(url, { mode: 'no-cors' }))
  if (!response.ok && response.type !== 'opaque') return false
  await cache.put(url, response)
  return true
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
/** On the first screen, a way back to a flight you looked up before */
function offerFlight(flight) {
  last = flight
  $('resume').textContent = `Back to your flight from ${last.from.city} to ${last.to.city}`
  $('resume').hidden = false
}
$('resume').addEventListener('click', resume)
function resume() {
  trip = last
  ask.set(trip.from, trip.to)
  history.replaceState(null, '', `?from=${trip.from.code}&to=${trip.to.code}`)
  showTrip()
  if (trip.picks !== PICKS && navigator.onLine) pickAgain()
}
/** New places for a flight that was found with an older way of picking. The old ones stay until the new ones are there. */
async function pickAgain() {
  const old = trip
  try {
    const result = await choose({ from: old.from.coord, to: old.to.coord, path: old.path, likes: old.likes ?? [], wish: old.wish, seed: Date.now() }, () => {})
    if (await addStories(result.places) === result.places.length || trip !== old || view !== 'trip') return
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
if (last?.places && !trip) offerFlight(last)

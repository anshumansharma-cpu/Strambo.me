// The Strambo web app: pick a flight, see what lies below it, read each story as you pass over
import { airport, airportPicker } from './airports.js'
import { RouteMap } from './map.js'
import { addStories } from './wikipedia.js'
import { tripLine, cumulativeKm, haversineKm, locateOnLine } from './geo.js'
import { SERVICE, realPath } from './flights.js'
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
let mode = 'still' // 'still', 'preview' or 'flying'
let saved = store.get('saved', [])
let shown = null // the place in the reader
let search = 0

const form = $('finder')
const from = airportPicker($('from'))
const to = airportPicker($('to'))
const map = new RouteMap($('map'), openPlace)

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
const minutesFor = (distance) => Math.round(distance / speed())
const flightMinutes = (distance) => Math.round(distance / 14 + 30) // about 840 km/h, plus climb and descent
const airMinutes = () => trip.minutes ?? flightMinutes(trip.km)
const speed = () => trip.km / airMinutes() // km a minute, over the whole flight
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
  const box = make('input', { type: 'checkbox', name: 'like', value: key })
  $('likes').append(make('label', {}, box, make('span', { textContent: label })))
}

$('by-number').hidden = !SERVICE
$('number').addEventListener('input', () => $('number').setCustomValidity(''))

form.addEventListener('submit', (event) => {
  event.preventDefault()
  const number = SERVICE && $('number').value.toUpperCase().replace(/\s/g, '')
  if (number) return findNumber(number)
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
  find(from.value, to.value, new FormData(form).getAll('like'))
})

$('swap').addEventListener('click', () => {
  const [a, b] = [from.value, to.value]
  from.set(b)
  to.set(a)
})

for (const button of document.querySelectorAll('[data-route]')) {
  button.addEventListener('click', async () => {
    try {
      const [a, b] = await Promise.all(button.dataset.route.split('-').map(airport))
      from.set(a)
      to.set(b)
      form.requestSubmit()
    } catch { say('The airports did not load. Check your connection and try again.') }
  })
}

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
    say(navigator.onLine ? `We could not find a recent ${number}. Pick your two airports instead.` : 'You are offline. Look up your flight before you board.')
    return
  }
  from.set(a)
  to.set(b)
  find(a, b, new FormData(form).getAll('like'), flight)
}

async function find(a, b, likes, flight = null) {
  const turn = ++search
  stop()
  say('')
  stage('searching')
  $('progress').textContent = 'Loading the places…'
  try {
    if (SERVICE && !flight) {
      $('progress').textContent = 'Finding the path planes fly…'
      // Without an answer the shortest path has to do
      flight = await realPath({ from: a.icao, to: b.icao }).catch((error) => console.warn(error.message)) ?? null
      if (turn !== search) return
    }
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
    km = 0
    store.set('trip', trip)
    history.replaceState(null, '', `?from=${a.code}&to=${b.code}#try`)
    keepPhotos()
    showTrip()
    $('trip-title').focus({ preventScroll: true })
    $('try').scrollIntoView()
  } catch (error) {
    if (turn !== search) return
    console.error(error)
    stage('form')
    say(navigator.onLine ? 'That did not work. Please try again.' : 'You are offline. A new flight needs a connection, so look it up before you board.')
  }
}

function stage(name) {
  form.hidden = name !== 'form'
  $('searching').hidden = name !== 'searching'
  $('trip').hidden = name !== 'trip'
}

$('new-flight').addEventListener('click', () => {
  stop()
  trip = null
  store.set('trip', null)
  history.replaceState(null, '', location.pathname + '#try')
  stage('form')
  from.input.focus()
})

/* The flight */
function showTrip() {
  stage('trip')
  $('trip-title').textContent = `${trip.from.city} to ${trip.to.city}`
  $('trip-facts').textContent = `${trip.km.toLocaleString('en')} km, about ${duration(airMinutes())} in the air. ` +
    `${trip.places.length} places picked from ${trip.nearby.toLocaleString('en')} near your route.`
  $('path-note').textContent = pathNote()
  $('ocean').hidden = longestGap() < 1500
  $('position').max = trip.km
  $('stops').replaceChildren(...trip.places.map((place, i) => {
    const button = make('button', { type: 'button' }, stamp(place.stamp),
      make('strong', { textContent: place.name }), make('em', { textContent: place.about || place.kind }),
      make('span', { className: 'when' }))
    button.addEventListener('click', () => openPlace(place))
    return make('li', { value: i + 1 }, button)
  }))
  storiesMissing()
  map.show(trip)
  moveTo(km)
}

function pathNote() {
  if (!trip.path) return 'The line is the shortest path. Real flights bend around weather and traffic.'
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
  keepPhotos()
  showTrip()
})

function moveTo(next) {
  km = Math.max(0, Math.min(trip.km, next))
  trip.reached = Math.max(trip.reached, km)
  map.move(km, trip.reached + OPENS_KM)
  $('position').value = km
  $('position').setAttribute('aria-valuetext', `${Math.round(km)} of ${trip.km} km`)
  const ahead = trip.places.find((place) => place.at > km)
  const left = ahead && minutesFor(ahead.at - km)
  $('next').textContent = ahead ? `Next: ${ahead.name}, ${where(ahead)}, in ${duration(left)}` : `Next: ${trip.to.city}`
  ;[...$('stops').children].forEach((item, i) => {
    const place = trip.places[i]
    const open = opened(place)
    item.classList.toggle('open', open)
    item.classList.toggle('next', place === ahead)
    const when = open ? 'Read' : duration(minutesFor(place.at - OPENS_KM - km))
    const label = item.querySelector('.when')
    if (label.textContent !== when) label.textContent = when
  })
  if (shown && $('reader').open && $('reader').dataset.open !== String(isOpen(shown))) fillReader(shown)
  else if (shown && !isOpen(shown)) lockTime(shown)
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
  trip.flight = { km: position, time: Date.now() }
  store.set('trip', trip)
}

function fly() {
  mode = 'flying'
  buttons()
  $('gps').textContent = 'Going by the clock. If we are off, drag the slider to where you are.'
  const tick = () => {
    moveTo(trip.flight.km + ((Date.now() - trip.flight.time) / 60000) * speed())
    tell()
  }
  tick()
  clock = setInterval(tick, 5000)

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
  $('fly').textContent = mode === 'flying' ? 'We have landed' : 'We just took off'
  $('play').hidden = mode === 'flying'
  $('gps').hidden = mode !== 'flying'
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
  notice.onclick = () => { notice.hidePopover?.(); openPlace(place) }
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
  $('shelf').close()
  fillReader(place)
  if (!$('reader').open) $('reader').showModal()
  $('reader').scrollTop = 0
}

function fillReader(place) {
  shown = place
  const open = isOpen(place)
  $('reader').dataset.open = String(open)
  $('place-stamp').replaceChildren(stamp(place.stamp))
  $('place-name').textContent = place.name
  $('place-about').textContent = [place.about || place.kind, inTrip(place) && where(place)].filter(Boolean).join(' · ')
  const photo = $('place-photo')
  photo.hidden = !place.photo
  if (place.photo) photo.src = place.photo
  else photo.removeAttribute('src')
  photo.alt = place.photo ? place.name : ''

  const text = open ? place.long : place.teaser
  const paragraphs = (text || 'This story has not downloaded yet. Go back to your flight and download it while you are online.').split(/\n+/)
  $('place-text').replaceChildren(...paragraphs.map((p) => make('p', { textContent: p })))
  $('place-text').classList.toggle('unlocked', Boolean(open && place.long))
  $('lock').hidden = open
  if (!open) lockTime(place)
  $('source').hidden = !place.long
  $('source-link').href = `https://en.wikipedia.org/wiki/${encodeURIComponent(place.title.replaceAll(' ', '_'))}`

  const list = inTrip(place) ? trip.places : saved
  const index = list.findIndex((p) => p.id === place.id)
  $('previous').disabled = index <= 0
  $('following').disabled = index < 0 || index >= list.length - 1
  $('previous').onclick = () => { fillReader(list[index - 1]); $('reader').scrollTop = 0 }
  $('following').onclick = () => { fillReader(list[index + 1]); $('reader').scrollTop = 0 }
  showKept()
}

function lockTime(place) {
  $('lock-time').textContent = `The full story opens in ${duration(minutesFor(Math.max(0, place.at - OPENS_KM - km)))}`
}

$('place-photo').addEventListener('error', () => { $('place-photo').hidden = true })
for (const dialog of [$('reader'), $('shelf')]) {
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close() })
  dialog.querySelector('.close').addEventListener('click', () => dialog.close())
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

for (const button of document.querySelectorAll('.open-shelf')) {
  button.addEventListener('click', () => {
    $('shelf-empty').hidden = saved.length > 0
    $('shelf-list').replaceChildren(...saved.map((place) => {
      const button = make('button', { type: 'button' }, stamp(place.stamp),
        make('strong', { textContent: place.name }), make('em', { textContent: place.about || place.kind }))
      button.addEventListener('click', () => openPlace(place))
      return make('li', {}, button)
    }))
    $('shelf').showModal()
  })
}

/* Ready for the flight without wifi */
async function keepPhotos() {
  if (!('caches' in window) || !trip) return
  try {
    const cache = await caches.open('strambo-photos')
    const wanted = new Set([...trip.places, ...saved].map((p) => p.photo).filter(Boolean))
    for (const request of await cache.keys()) if (!wanted.has(request.url)) await cache.delete(request)
    for (const url of wanted) if (!(await cache.match(url))) await keepPhoto(cache, url).catch(() => {})
  } catch { /* the stories still work without photos */ }
}

async function keepPhoto(cache, url) {
  const response = await fetch(url, { mode: 'cors' }).catch(() => fetch(url, { mode: 'no-cors' }))
  if (response.ok || response.type === 'opaque') await cache.put(url, response)
}

if ('serviceWorker' in navigator) {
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
  if (trip.flight) fly()
} else if (link.has('from')) {
  Promise.all([airport(link.get('from')), airport(link.get('to'))]).then(([a, b]) => {
    if (!a || !b || a.code === b.code) return
    from.set(a)
    to.set(b)
    find(a, b, [])
  }).catch(() => {})
}

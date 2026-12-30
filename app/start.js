// The first screen: four flights, each moved in close on one place it passes over, with a sentence on why it is worth a look.
// data/featured.json has their usual times and places. The paths come from the flight service.
import { airport } from './airports.js'
import { Closeup } from './closeup.js'
import { CLOSEUPS } from './settings.js'
import { realPath } from './flights.js'
import { tripLine } from './geo.js'

const DAY = 24 * 60 // minutes
const $ = (id) => document.getElementById(id)

/** The place each flight is nearest to now, going by when it usually leaves. The ones in the air come first. */
export function pickShots(flights, now = new Date()) {
  const minute = now.getUTCHours() * 60 + now.getUTCMinutes()
  return flights.map((flight) => {
    const passed = (((minute - flight.off) % DAY) + DAY) % DAY
    const flying = passed <= flight.minutes
    const km = (Math.min(passed, flight.minutes) / flight.minutes) * flight.km
    const away = (place) => Math.abs(place.at - km)
    const place = flying
      ? flight.places.reduce((best, next) => (away(next) < away(best) ? next : best))
      : flight.places[now.getUTCDate() % flight.places.length] // a different one each day
    return { flight, place, flying, away: away(place) }
  }).sort((a, b) => b.flying - a.flying || a.away - b.away).slice(0, 4)
}

export async function startMaps({ onRead, onFlight }) {
  const maps = [new Closeup($('big-map'), 'big'), ...[...document.querySelectorAll('.small-map')].map((element) => new Closeup(element, 'small'))]
  const response = await fetch(new URL('../data/featured.json', import.meta.url))
  if (!response.ok) throw new Error('The flights did not load')
  const shots = await Promise.all(pickShots(await response.json()).map(async (shot) => {
    const [from, to] = await Promise.all([airport(shot.flight.from), airport(shot.flight.to)])
    return { ...shot, from, to, line: null }
  }))

  function caption(i) {
    const { place, flight, from, to } = shots[i]
    if (i === 0) {
      $('close-name').textContent = place.name
      $('close-text').textContent = place.short ?? place.text
      $('close-flight').textContent = `${flight.airline} ${flight.flight}, ${from.city} to ${to.city} · Summarized\u00A0with\u00A0AI`
      return
    }
    const button = document.querySelectorAll('.small-shot')[i - 1]
    button.querySelector('strong').textContent = place.short ?? place.text
    button.querySelector('em').textContent = `${from.city} to ${to.city}`
    button.setAttribute('aria-label', `${place.short ?? place.text} Show ${place.name} on the large map, below ${flight.airline} ${flight.flight} from ${from.city} to ${to.city}`)
  }
  const show = (i) => {
    caption(i)
    return maps[i].show(shots[i])
  }

  document.querySelectorAll('.small-shot').forEach((button, i) => {
    button.addEventListener('click', () => {
      ;[shots[0], shots[i + 1]] = [shots[i + 1], shots[0]]
      show(0).catch(() => {})
      show(i + 1).catch(() => {})
    })
  })
  $('close-read').addEventListener('click', () => onRead(shots[0].place))
  $('close-flight-button').addEventListener('click', () => onFlight(shots[0]))
  $('closeups').hidden = false

  await Promise.all(shots.map(async (shot, i) => {
    const drawn = show(i)
    const path = await realPath({ flight: shot.flight.flight }).catch(() => null)
    shot.path = path
    // Without the real path, go by way of the place
    shot.line = path ? tripLine({ from: shot.from.coord, to: shot.to.coord, path: path.path })
      : tripLine({ from: shot.from.coord, to: shot.to.coord, path: [shot.from.coord, shot.place.over, shot.to.coord] })
    await drawn
    const at = shots.indexOf(shot) // it may have been swapped meanwhile
    if (maps[at].shot === shot) maps[at].route(shot.line)
  }))
  if (new URLSearchParams(location.search).has('tune')) tune(maps)
  return maps[0]
}

/* strambo.me/?tune: sliders for the numbers in settings.js */
function tune(maps) {
  const box = Object.assign(document.createElement('form'), { id: 'tune' })
  const out = document.createElement('pre')
  const rows = [
    ['Large map, km across', 'big', 'across', 4, 400, 1], ['Large map, tilt', 'big', 'tilt', 0, 65, 1], ['Large map, turn', 'big', 'turn', -180, 180, 5], ['Large map, plane', 'big', 'plane', 0.1, 0.8, 0.02],
    ['Small maps, km across', 'small', 'across', 4, 400, 1], ['Small maps, tilt', 'small', 'tilt', 0, 65, 1], ['Small maps, turn', 'small', 'turn', -180, 180, 5], ['Small maps, plane', 'small', 'plane', 0.1, 0.8, 0.02],
    ['Window seat, tilt', null, 'seat', 0, 80, 1], ['Window seat, height of the hills', null, 'height', 0.5, 3, 0.1],
    ['Hills', null, 'relief', 0, 1, 0.05], ['Plane, seconds', null, 'glide', 1, 30, 1],
  ]
  const print = () => {
    const part = (size) => `{ across: ${CLOSEUPS[size].across}, tilt: ${CLOSEUPS[size].tilt}, turn: ${CLOSEUPS[size].turn}, plane: ${CLOSEUPS[size].plane} }`
    out.textContent = `big: ${part('big')},\nsmall: ${part('small')},\nseat: ${CLOSEUPS.seat},\nheight: ${CLOSEUPS.height},\nrelief: ${CLOSEUPS.relief},\nglide: ${CLOSEUPS.glide},`
  }
  for (const [label, size, key, min, max, step] of rows) {
    const part = size ? CLOSEUPS[size] : CLOSEUPS
    const input = Object.assign(document.createElement('input'), { type: 'range', min, max, step, value: part[key] })
    const number = Object.assign(document.createElement('output'), { textContent: part[key] })
    input.addEventListener('input', () => {
      part[key] = Number(input.value)
      number.textContent = input.value
      for (const map of maps) map.retune()
      print()
    })
    input.addEventListener('change', () => { if (key === 'glide') for (const map of maps) map.route(map.shot.line) })
    const row = document.createElement('label')
    row.append(label, number, input)
    box.append(row)
  }
  const copy = Object.assign(document.createElement('button'), { type: 'button', className: 'button', textContent: 'Copy these settings' })
  copy.addEventListener('click', async () => {
    await navigator.clipboard.writeText(out.textContent)
    copy.textContent = 'Copied'
    setTimeout(() => { copy.textContent = 'Copy these settings' }, 1500)
  })
  box.append(out, copy)
  document.body.append(box)
  print()
}

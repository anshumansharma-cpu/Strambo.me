// The map. Before a flight is picked it is a globe with the flights you can browse.
// After that it shows the route with a numbered stop for each place, and it can move in on one of them.
import { geoAzimuthalEquidistant, geoOrthographic, geoGraticule10, geoPath, feature, mesh } from '../vendor/geo-map.js'
import { tripLine, cumulativeKm, pointAtKm } from './geo.js'

const CLOSE_KM = 700 // how much of the land around a place fits across the map
const NEAREST = 12 // how far the buttons zoom in, compared to the whole route

let world
const loadWorld = () => (world ??= fetch(new URL('../data/countries.json', import.meta.url)).then((r) => r.json()).then((topology) => ({
  land: feature(topology, topology.objects.countries),
  borders: mesh(topology, topology.objects.countries, (a, b) => a !== b),
})).catch((error) => { world = null; throw error }))

const NS = 'http://www.w3.org/2000/svg'
function draw(name, attributes = {}, ...children) {
  const element = document.createElementNS(NS, name)
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value)
  element.append(...children)
  return element
}
const text = (words, attributes) => {
  const element = draw('text', attributes)
  element.textContent = words
  return element
}
const arc = ({ from, via, to }) => ({ type: 'LineString', coordinates: [from, via, to].filter(Boolean).map((airport) => airport.coord) })

export class RouteMap {
  constructor(svg, { onPlace, onFlight }) {
    this.svg = svg
    this.onPlace = onPlace
    this.onFlight = onFlight
    this.flights = []
    this.km = 0
    this.reached = 0
    let size = ''
    new ResizeObserver(() => {
      const now = `${svg.clientWidth} ${svg.clientHeight}`
      if (now === size) return
      size = now
      this.render()
    }).observe(svg)
    this.#dragging()
  }

  /** The globe, with a line for each flight on the list */
  browse(flights) {
    this.trip = null
    this.pins = null
    this.flights = flights
    this.render()
  }

  show(trip) {
    this.trip = trip
    this.line = tripLine({ from: trip.from.coord, to: trip.to.coord, path: trip.path })
    this.cum = cumulativeKm(this.line)
    this.active = null
    this.view = null
    this.render()
  }

  /** Moves in on a place, or back out to the whole route */
  focus(place) {
    this.active = place
    this.view = place && { center: place.coord, scale: (this.svg.clientWidth / CLOSE_KM) * 6371 }
    this.render()
  }

  zoom(factor) {
    if (!this.trip) return
    const center = this.view?.center ?? this.projection.invert([this.svg.clientWidth / 2, this.svg.clientHeight / 2])
    const scale = this.projection.scale() * factor
    this.view = scale <= this.wholeScale ? null : { center, scale: Math.min(scale, Math.max(this.wholeScale * NEAREST, (this.svg.clientWidth / CLOSE_KM) * 6371)) }
    this.render()
  }

  highlight(index) {
    this.arcs?.forEach((line, i) => line.classList.toggle('on', i === index))
  }

  render() {
    const { svg } = this
    const width = svg.clientWidth
    const height = svg.clientHeight
    if (!width || !height) return
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`)
    svg.classList.toggle('globe', !this.trip)
    if (this.trip) this.#route(width, height)
    else this.#globe(width, height)
  }

  #globe(width, height) {
    const radius = Math.min(width, height) / 2 - 24
    // Turned to where most of the flights are
    const ends = this.flights.flatMap((flight) => [flight.from.coord[0], flight.to.coord[0]].map((degrees) => (degrees * Math.PI) / 180))
    const sum = (part) => ends.reduce((total, angle) => total + part(angle), 0)
    const lon = ends.length ? (Math.atan2(sum(Math.sin), sum(Math.cos)) * 180) / Math.PI : 15
    const projection = geoOrthographic().rotate([-lon, -28]).translate([width / 2, height / 2]).scale(radius)
    const path = geoPath(projection)
    const land = draw('g')
    this.arcs = this.flights.map((flight) => {
      const d = path(arc(flight)) ?? ''
      const group = draw('g', { class: 'arc' }, draw('path', { class: 'reach', d }), draw('path', { class: 'route', d }))
      for (const end of [flight.from, flight.via, flight.to].filter(Boolean)) {
        const dot = path({ type: 'Point', coordinates: end.coord })
        if (dot) group.append(draw('path', { class: 'dot', d: dot }))
      }
      group.addEventListener('click', () => this.onFlight(flight))
      return group
    })
    this.svg.replaceChildren(draw('path', { class: 'water', d: path({ type: 'Sphere' }) }), draw('path', { class: 'grid', d: path(geoGraticule10()) }), land, ...this.arcs)
    this.#land(land, path)
  }

  #route(width, height) {
    const { trip, line, cum } = this
    const total = cum.at(-1)
    const [lon, lat] = pointAtKm(line, total / 2, cum)
    const route = { type: 'LineString', coordinates: line }
    const edge = width < 500 ? 30 : 64
    const foot = this.svg.dataset.foot ? Number(this.svg.dataset.foot) : 0 // covered by the controls
    // Seen from above the middle of the route, so the shortest way would be a straight line
    const projection = geoAzimuthalEquidistant().rotate([-lon, -lat]).clipAngle(130)
      .fitExtent([[edge, edge], [width - edge, height - edge - foot]], route)
    this.wholeScale = projection.scale()
    if (this.view) {
      projection.clipExtent(null).rotate([-this.view.center[0], -this.view.center[1]]).scale(this.view.scale).translate([width / 2, (height - foot) / 2])
    }
    projection.clipExtent([[-20, -20], [width + 20, height + 20]])
    const path = geoPath(projection)
    this.projection = projection
    this.path = path

    const land = draw('g')
    const ends = [[trip.from, line[0]], ...(trip.stop ? [[trip.stop.airport, trip.stop.airport.coord]] : []), [trip.to, line.at(-1)]].map(([airport, coord]) => {
      const [x, y] = projection(coord)
      const low = y > (height - foot) / 2
      return draw('g', { class: 'end' }, draw('circle', { cx: x, cy: y, r: 4.5 }),
        text(airport.city, { x, y: y + (low ? 24 : -15), 'text-anchor': x > width * 0.8 ? 'end' : x < width * 0.2 ? 'start' : 'middle' }))
    })
    const d = path(route) ?? ''
    this.flown = draw('path', { class: 'flown' })
    const size = width < 500 ? 7.5 : 10
    this.pins = trip.places.map((place, i) => {
      const active = place.id === this.active?.id
      const r = active ? size * 2 : size
      const [x, y] = projection(place.coord)
      const pin = draw('g', { class: active ? 'pin active' : 'pin', transform: `translate(${x.toFixed(1)} ${y.toFixed(1)})` },
        draw('circle', { r }), text(i + 1, { y: r * 0.38, 'font-size': r * 1.1 }),
        draw('use', { href: `data/doodles.svg#${place.stamp}`, x: -r * 0.75, y: -r * 0.75, width: r * 1.5, height: r * 1.5 }))
      const title = draw('title')
      title.textContent = place.name
      pin.append(title)
      pin.addEventListener('click', () => this.onPlace(place))
      return pin
    })
    this.plane = draw('g', { class: 'here' }, draw('circle', { r: 9 }), draw('circle', { r: 6 }))
    const top = this.pins.filter((pin) => pin.classList.contains('active'))
    this.svg.replaceChildren(land, draw('path', { class: 'ahead', d }), this.flown, ...ends, ...this.pins.filter((pin) => !top.includes(pin)), this.plane, ...top)
    this.move(this.km, this.reached)
    this.#land(land, path)
  }

  async #land(group, path) {
    try {
      const { land, borders } = await loadWorld()
      if (!group.isConnected) return
      group.append(draw('path', { class: 'land', d: path(land) ?? '' }), draw('path', { class: 'borders', d: path(borders) ?? '' }))
    } catch { /* the route still shows without the land */ }
  }

  move(km, reached = km) {
    this.km = km
    this.reached = reached
    if (!this.pins) return
    const here = pointAtKm(this.line, km, this.cum)
    const [x, y] = this.projection(here)
    this.plane.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)})`)
    const behind = this.line.filter((_, i) => this.cum[i] < km)
    this.flown.setAttribute('d', this.path({ type: 'LineString', coordinates: [...behind, here] }) ?? '')
    this.pins.forEach((pin, i) => pin.classList.toggle('passed', this.trip.places[i].at <= reached))
  }

  // Dragging with a mouse slides the drawing along, and it is drawn again where it is let go
  #dragging() {
    const { svg } = this
    let start = null
    svg.addEventListener('pointerdown', (event) => {
      if (this.trip && event.pointerType === 'mouse' && event.button === 0) start = [event.clientX, event.clientY]
    })
    addEventListener('pointermove', (event) => {
      if (!start) return
      const [dx, dy] = [event.clientX - start[0], event.clientY - start[1]]
      if (!svg.classList.contains('dragging') && Math.hypot(dx, dy) < 5) return
      svg.classList.add('dragging')
      for (const child of svg.children) child.style.translate = `${dx}px ${dy}px`
    })
    addEventListener('pointerup', (event) => {
      if (!start) return
      const [dx, dy] = [event.clientX - start[0], event.clientY - start[1]]
      start = null
      if (!svg.classList.contains('dragging')) return
      svg.classList.remove('dragging')
      const foot = Number(svg.dataset.foot ?? 0)
      const center = this.projection.invert([svg.clientWidth / 2 - dx, (svg.clientHeight - foot) / 2 - dy])
      if (center.every(Number.isFinite)) this.view = { center, scale: this.projection.scale() }
      this.render()
      // The click that ends a drag should not open a place
      svg.addEventListener('click', (click) => click.stopPropagation(), { capture: true, once: true })
      setTimeout(() => svg.dispatchEvent(new Event('click')), 0)
    })
  }
}

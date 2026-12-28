// The map. While you choose a flight it is a globe with the flights on the list.
// After that it shows the route with a stamp for each place, and it can move in on one of them.
import { geoAzimuthalEquidistant, geoOrthographic, geoGraticule10, geoPath, feature, mesh } from '../vendor/geo-map.js'
import { tripLine, cumulativeKm, pointAtKm, greatCircle, gapsIn } from './geo.js'

const CLOSE_KM = 700 // how much of the land around a place fits across the map
const NEAREST = 12 // how far the buttons zoom in, compared to the whole route

let world
const shapes = (topology) => ({
  land: feature(topology, topology.objects.countries),
  borders: mesh(topology, topology.objects.countries, (a, b) => a !== b),
})
const loadWorld = () => (world ??= fetch(new URL('../data/countries.json', import.meta.url)).then((r) => r.json())
  .then((topology) => ({ ...shapes(topology), rough: shapes(roughen(topology)) }))
  .catch((error) => { world = null; throw error }))

const ROUGH = 0.7 // degrees between the points that are left
/** The same countries with far fewer points, to draw while the globe turns */
function roughen(topology) {
  const [sx, sy] = topology.transform.scale
  const arcs = topology.arcs.map((arc) => {
    let [x, y] = [0, 0]
    const points = arc.map(([dx, dy]) => [(x += dx), (y += dy)]) // each point is stored as a step from the last
    let last = points[0]
    let kept = points.filter((point, i) => {
      const keep = !i || i === points.length - 1 || Math.hypot((point[0] - last[0]) * sx, (point[1] - last[1]) * sy) > ROUGH
      if (keep) last = point
      return keep
    })
    if (kept.length < 4) kept = points.length < 5 ? points : [0, 1, 2, 3].map((n) => points[Math.round((n * (points.length - 1)) / 3)]) // small islands keep a shape
    return kept.map((point, i) => (i ? [point[0] - kept[i - 1][0], point[1] - kept[i - 1][1]] : point))
  })
  return { ...topology, arcs }
}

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

const still = matchMedia('(prefers-reduced-motion: reduce)')

/** The middle of a route, where the globe turns to. Not quite up to the poles, so that north stays up. */
function middleOf(flight) {
  const line = tripLine({ from: flight.from.coord, to: flight.to.coord, path: flight.via && [flight.from.coord, flight.via.coord, flight.to.coord] })
  const cum = cumulativeKm(line)
  const [lon, lat] = pointAtKm(line, cum.at(-1) / 2, cum)
  return [lon, Math.max(-60, Math.min(65, lat))]
}

export class RouteMap {
  constructor(svg, { onPlace, onFlight }) {
    this.svg = svg
    this.onPlace = onPlace
    this.onFlight = onFlight
    this.flights = []
    this.facing = [15, 28] // the point of the globe in the middle
    this.chosen = -1
    this.turning = 0
    this.km = 0
    let size = ''
    new ResizeObserver(() => {
      const now = `${svg.clientWidth} ${svg.clientHeight}`
      if (now === size) return
      size = now
      this.render()
    }).observe(svg)
    svg.addEventListener('pointerleave', () => { if (!this.trip && this.chosen >= 0) this.highlight(-1) })
    this.#dragging()
  }

  /** The globe, with a line for each flight on the list */
  browse(flights) {
    this.trip = null
    this.pins = null
    this.flights = flights
    this.chosen = -1
    cancelAnimationFrame(this.turning)
    this.turning = 0
    // Turned to where most of the routes are
    const middles = flights.map(middleOf)
    const sum = (part) => middles.reduce((total, [lon]) => total + part((lon * Math.PI) / 180), 0)
    this.facing = middles.length
      ? [(Math.atan2(sum(Math.sin), sum(Math.cos)) * 180) / Math.PI, middles.reduce((total, [, lat]) => total + lat, 0) / middles.length]
      : [15, 28]
    this.render()
  }

  show(trip) {
    cancelAnimationFrame(this.turning)
    this.turning = 0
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

  /** Turns the globe to one of the flights on the list, and lets the others fade. -1 lets go of it. */
  highlight(index) {
    if (this.trip || !this.arcs?.length) return
    this.chosen = index
    this.#mark()
    const flight = this.flights[index]
    if (!flight) return // the globe stays where it is
    this.#turn(middleOf(flight))
  }

  #mark() {
    this.svg.classList.toggle('choosing', this.chosen >= 0)
    this.arcs.forEach((arc, i) => arc.group.classList.toggle('on', i === this.chosen))
    if (this.arcs[this.chosen]) this.svg.append(this.arcs[this.chosen].group) // over the others
  }

  #turn(goal) {
    cancelAnimationFrame(this.turning)
    const from = this.facing
    const lon = ((goal[0] - from[0] + 540) % 360 + 360) % 360 - 180 // the short way around
    const lat = goal[1] - from[1]
    const far = Math.hypot(lon * Math.cos((goal[1] * Math.PI) / 180), lat)
    if (far < 0.5) { this.turning = 0; return }
    const time = still.matches ? 0 : Math.min(1300, 500 + far * 9)
    const began = performance.now()
    const step = (now) => {
      const part = time ? Math.min(1, Math.max(0, now - began) / time) : 1
      const eased = part < 0.5 ? 4 * part ** 3 : 1 - (2 - 2 * part) ** 3 / 2
      this.facing = [from[0] + lon * eased, from[1] + lat * eased]
      this.turning = part < 1 ? requestAnimationFrame(step) : 0
      this.#paint(part < 1)
    }
    this.turning = requestAnimationFrame(step)
  }

  render() {
    const { svg } = this
    const width = svg.clientWidth
    const height = svg.clientHeight
    if (!width || !height) return
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`)
    svg.classList.toggle('globe', !this.trip)
    if (this.trip) svg.classList.remove('choosing')
    if (this.trip) this.#route(width, height)
    else this.#globe(width, height)
  }

  #globe(width, height) {
    this.globe = geoOrthographic().translate([width / 2, height / 2]).scale(Math.min(width, height) / 2 - 24)
    this.water = draw('path', { class: 'water' })
    this.grid = draw('path', { class: 'grid' })
    this.ground = draw('path', { class: 'land' })
    this.lines = draw('path', { class: 'borders' })
    this.arcs = this.flights.map((flight) => {
      const reach = draw('path', { class: 'reach' })
      const route = draw('path', { class: 'route' })
      const ends = [flight.from, flight.via, flight.to].filter(Boolean).map((airport) => ({ airport, dot: draw('path', { class: 'dot' }), name: text(airport.city, { class: 'city' }) }))
      const group = draw('g', { class: 'arc' }, reach, route, ...ends.flatMap(({ dot, name }) => [dot, name]))
      group.addEventListener('click', () => this.onFlight(flight))
      // Only when the mouse itself moves: while the globe turns, the routes slide along below it
      group.addEventListener('pointermove', (event) => {
        const index = this.flights.indexOf(flight)
        if (event.pointerType === 'mouse' && !this.turning && index !== this.chosen && (event.movementX || event.movementY)) this.highlight(index)
      })
      return { flight, group, reach, route, ends }
    })
    this.svg.replaceChildren(this.water, this.grid, this.ground, this.lines, ...this.arcs.map((arc) => arc.group))
    this.#mark()
    this.#paint()
    loadWorld().then((world) => {
      this.world = world
      if (!this.trip) this.#paint(Boolean(this.turning))
    }).catch(() => {}) // the routes still show without the land
  }

  /** Draws the globe the way it faces now. While it turns, the land is rougher so that it keeps up. */
  #paint(moving = false) {
    if (this.trip) return
    const [lon, lat] = this.facing
    const path = geoPath(this.globe.rotate([-lon, -lat]))
    const set = (element, shape) => element.setAttribute('d', path(shape) ?? '')
    set(this.water, { type: 'Sphere' })
    set(this.grid, geoGraticule10())
    if (this.world) {
      const { land, borders } = moving ? this.world.rough : this.world
      set(this.ground, land)
      set(this.lines, borders)
    }
    const middle = this.svg.clientHeight / 2
    for (const { flight, reach, route, ends } of this.arcs) {
      set(route, arc(flight))
      reach.setAttribute('d', route.getAttribute('d'))
      for (const { airport, dot, name } of ends) {
        set(dot, { type: 'Point', coordinates: airport.coord })
        const [x, y] = this.globe(airport.coord)
        name.style.display = dot.getAttribute('d') ? '' : 'none' // behind the globe
        name.setAttribute('x', x)
        name.setAttribute('y', y + (y > middle ? 22 : -12))
      }
    }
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
    this.flown = draw('path', { class: 'flown' })
    // The stretches that nobody tracked look different, because there the line is only a guess
    const same = (a, b) => Math.abs(a[0] - b[0]) < 0.002 && Math.abs(a[1] - b[1]) < 0.002
    const gaps = gapsIn(trip.path).map(([a, b]) => ({ a, b, line: greatCircle(a, b) }))
    const known = []
    let from = 0
    for (const { a, b } of gaps) {
      const start = line.findIndex((point, i) => i >= from && same(point, a))
      const end = line.findIndex((point, i) => i > start && same(point, b))
      if (start < 0 || end < 0) continue
      known.push(line.slice(from, start + 1))
      from = end
    }
    known.push(line.slice(from))
    const tracked = path({ type: 'MultiLineString', coordinates: known.filter((part) => part.length > 1) }) ?? ''
    const guess = path({ type: 'MultiLineString', coordinates: gaps.map((gap) => gap.line) }) ?? ''
    const size = width < 500 ? 7.5 : 10
    this.pins = trip.places.map((place) => {
      const active = place.id === this.active?.id
      const r = active ? size * 2 : size
      const [x, y] = projection(place.coord)
      const pin = draw('g', { class: active ? 'pin active' : 'pin', transform: `translate(${x.toFixed(1)} ${y.toFixed(1)})` },
        draw('circle', { r }),
        draw('use', { href: `data/doodles.svg#${place.stamp}`, x: -r * 0.75, y: -r * 0.75, width: r * 1.5, height: r * 1.5 }))
      const title = draw('title')
      title.textContent = place.name
      pin.append(title)
      pin.addEventListener('click', () => this.onPlace(place))
      return pin
    })
    this.plane = draw('g', { class: 'here' }, draw('circle', { r: 9 }), draw('circle', { r: 6 }))
    const top = this.pins.filter((pin) => pin.classList.contains('active'))
    this.svg.replaceChildren(land, draw('path', { class: 'guess', d: guess }), draw('path', { class: 'ahead', d: tracked }), this.flown, ...ends, ...this.pins.filter((pin) => !top.includes(pin)), this.plane, ...top)
    this.move(this.km)
    this.#land(land, path)
  }

  async #land(group, path) {
    try {
      const { land, borders } = await loadWorld()
      if (!group.isConnected) return
      group.append(draw('path', { class: 'land', d: path(land) ?? '' }), draw('path', { class: 'borders', d: path(borders) ?? '' }))
    } catch { /* the route still shows without the land */ }
  }

  move(km) {
    this.km = km
    if (!this.pins) return
    const here = pointAtKm(this.line, km, this.cum)
    const [x, y] = this.projection(here)
    this.plane.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)})`)
    const behind = this.line.filter((_, i) => this.cum[i] < km)
    this.flown.setAttribute('d', this.path({ type: 'LineString', coordinates: [...behind, here] }) ?? '')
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

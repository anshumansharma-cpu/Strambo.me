// The route map: greyscale land, the route through the middle, a numbered stop for each place
import { geoAzimuthalEquidistant, geoPath, feature, mesh } from '../vendor/geo-map.js'
import { tripLine, cumulativeKm, pointAtKm } from './geo.js'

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

export class RouteMap {
  constructor(svg, onPick) {
    this.svg = svg
    this.onPick = onPick
    this.km = 0
    let width = 0
    new ResizeObserver(() => {
      if (svg.clientWidth === width) return
      width = svg.clientWidth
      this.render()
    }).observe(svg)
  }

  show(trip) {
    this.trip = trip
    this.line = tripLine({ from: trip.from.coord, to: trip.to.coord, path: trip.path })
    this.cum = cumulativeKm(this.line)
    return this.render()
  }

  async render() {
    const { svg, trip, line, cum } = this
    const width = svg.clientWidth
    const height = svg.clientHeight
    if (!trip || !width) return
    const total = cum.at(-1)
    const [lon, lat] = pointAtKm(line, total / 2, cum)
    const route = { type: 'LineString', coordinates: line }
    const edge = width < 500 ? 30 : 56
    // Seen from above the middle of the route, so the shortest way would be a straight line
    const projection = geoAzimuthalEquidistant().rotate([-lon, -lat]).clipAngle(130)
      .fitExtent([[edge, edge], [width - edge, height - edge]], route)
    projection.clipExtent([[-20, -20], [width + 20, height + 20]])
    const path = geoPath(projection)
    this.projection = projection
    this.path = path

    svg.setAttribute('viewBox', `0 0 ${width} ${height}`)
    const land = draw('g')
    const ends = [[trip.from, line[0]], [trip.to, line.at(-1)]].map(([airport, coord]) => {
      const [x, y] = projection(coord)
      const low = y > height / 2
      const label = draw('text', { x, y: y + (low ? 22 : -13), 'text-anchor': x > width * 0.8 ? 'end' : x < width * 0.2 ? 'start' : 'middle' })
      label.textContent = airport.city
      return draw('g', { class: 'end' }, draw('circle', { cx: x, cy: y, r: 4.5 }), label)
    })
    const d = path(route)
    this.flown = draw('path', { class: 'flown' })
    const size = width < 500 ? 7.5 : 9
    this.pins = trip.places.map((place, i) => {
      const [x, y] = projection(place.coord)
      const number = draw('text', { y: size * 0.38, 'font-size': size * 1.1 })
      number.textContent = i + 1
      const stamp = draw('use', { href: `data/doodles.svg#${place.stamp}`, x: -size * 0.75, y: -size * 0.75, width: size * 1.5, height: size * 1.5 })
      const pin = draw('g', { class: 'pin', transform: `translate(${x.toFixed(1)} ${y.toFixed(1)})` }, draw('circle', { r: size }), number, stamp)
      pin.addEventListener('click', () => this.onPick(place))
      return pin
    })
    this.plane = draw('g', { class: 'here' }, draw('circle', { r: 9 }), draw('circle', { r: 6 }))
    svg.replaceChildren(land, draw('path', { class: 'ahead', d }), this.flown, ...ends, ...this.pins, this.plane)
    this.move(this.km)

    try {
      const { land: shapes, borders } = await loadWorld()
      land.append(draw('path', { class: 'land', d: path(shapes) ?? '' }), draw('path', { class: 'borders', d: path(borders) ?? '' }))
    } catch { /* the route still shows without the land */ }
  }

  move(km, reached = km) {
    this.km = km
    if (!this.plane) return
    const here = pointAtKm(this.line, km, this.cum)
    const [x, y] = this.projection(here)
    this.plane.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)})`)
    const behind = this.line.filter((_, i) => this.cum[i] < km)
    this.flown.setAttribute('d', this.path({ type: 'LineString', coordinates: [...behind, here] }) ?? '')
    this.pins.forEach((pin, i) => pin.classList.toggle('passed', this.trip.places[i].at <= reached))
  }
}

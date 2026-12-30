// The map of your flight: a globe that you can zoom into as far as the streets.
// Without a connection, the drawing in map.js takes its place.
import { loadLibrary, style, line, ground, credits, manners, leanAt, airLook } from './basemap.js'
import { tripLine, cumulativeKm, pointAtKm, haversineKm } from './geo.js'
import { airLayer, liftOf } from './air.js'

const NEAR_KM = 40 // how much of the land around a place fits across the map
const NAMES_FROM = 8.5 // the zoom from which every place shows its name
const PINS = { far: 40, near: 62, active: 92 } // pixels: how tall the pins stand
const PATIENCE = 6 // this many failed tiles in a row, and the drawing comes back
const still = matchMedia('(prefers-reduced-motion: reduce)')

export class TripMap {
  /** `onState` hears whether this map can be seen */
  constructor(container, { onPlace, onState }) {
    Object.assign(this, { container, onPlace, onState, pins: [], failed: 0, up: false })
    new ResizeObserver(() => {
      if (!this.map || !container.clientWidth) return
      this.map.resize()
      if (this.whole) this.#frame(false)
    }).observe(container)
    ground.listeners.push(() => this.#restyle())
    addEventListener('offline', () => this.#state(false))
    addEventListener('online', () => { if (this.trip) this.show(this.trip) })
  }

  #state(up) {
    if (up === this.up) return
    this.up = up
    this.onState(up)
  }

  async show(trip) {
    this.trip = trip
    this.active = null
    this.line = tripLine({ from: trip.from.coord, to: trip.to.coord, path: trip.path })
    this.cum = cumulativeKm(this.line)
    try {
      const maplibre = await loadLibrary()
      if (!this.map) this.#start(maplibre)
      await this.ready
    } catch (error) {
      console.warn('No street maps:', error.message)
      return
    }
    if (this.trip !== trip) return
    this.#pins()
    this.#draw()
    this.#frame(false)
  }

  hide() {
    this.trip = null
  }

  #start(maplibre) {
    this.maplibre = maplibre
    const mouse = matchMedia('(pointer: fine)').matches
    const map = this.map = new maplibre.Map({
      container: this.container, style: style('trip'), center: this.trip.from.coord, zoom: 2, minZoom: 0, ...manners,
      cooperativeGestures: !mouse, // on a phone one finger scrolls the page, two move the map
      maxPitch: 80,
      canvasContextAttributes: { antialias: true }, // smooth edges on the pins
    })
    map.touchZoomRotate.disableRotation()
    credits(this.container)
    this.ready = new Promise((resolve) => map.once('style.load', resolve))
    map.on('idle', () => { if (this.arrived && navigator.onLine && this.failed < PATIENCE) this.#state(true) })
    map.on('sourcedata', ({ tile, sourceId }) => { if (tile?.hasData?.() && sourceId === 'world') { this.failed = 0; this.arrived = true } })
    map.on('error', ({ sourceId, error }) => {
      if (sourceId !== 'world' || error?.status === 404) return
      if (++this.failed >= PATIENCE) this.#state(false)
    })
    for (const type of ['dragstart', 'zoomstart']) map.on(type, ({ originalEvent }) => { if (originalEvent) this.whole = false })
    map.on('zoom', () => {
      this.container.classList.toggle('low', map.getZoom() > 5.5)
      this.container.classList.toggle('near', map.getZoom() > NAMES_FROM)
      this.#sizes()
    })

    // The names and the buttons on the pins. The air layer keeps them in their place.
    this.over = Object.assign(document.createElement('div'), { className: 'over-map' })
    map.getCanvasContainer().append(this.over)
  }

  #pins() {
    for (const { element } of this.pins) element.remove()
    this.pins = this.trip.places.map((place) => {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'trip-pin'
      button.append(Object.assign(document.createElement('span'), { textContent: place.name }))
      button.addEventListener('click', (event) => {
        event.stopPropagation()
        this.onPlace(place)
      })
      button.setAttribute('aria-label', place.name)
      button.style.visibility = 'hidden'
      this.over.append(button)
      return { place, coord: place.coord, stamp: place.stamp, element: button }
    })
    this.#sizes()
  }

  #sizes() {
    const usual = this.map.getZoom() > NAMES_FROM ? PINS.near : PINS.far
    for (const pin of this.pins) {
      pin.front = pin.place.id === this.active?.id ? 1 : 0
      pin.size = pin.front ? PINS.active : usual
    }
  }

  // The route in the air, its shadow, and the cities at its ends
  #draw() {
    const { map, trip } = this
    if (!map.getSource('shadow')) return
    if (!map.getLayer('air')) {
      this.air = airLayer('air', { look: airLook, lift: () => liftOf(map) })
      map.addLayer(this.air)
    }
    this.air.route(this.line)
    this.air.pins(this.pins)
    map.getSource('shadow').setData(line(this.line))
    const ends = [[trip.from, this.line[0]], ...(trip.stop ? [[trip.stop.airport, trip.stop.airport.coord]] : []), [trip.to, this.line.at(-1)]]
    map.getSource('ends').setData({ type: 'FeatureCollection', features: ends.map(([airport, coordinates]) => ({ type: 'Feature', properties: { name: airport.city }, geometry: { type: 'Point', coordinates } })) })
  }

  /** All of the route, seen from above its middle and a little to the south */
  #frame(slowly) {
    const { map, line: points, cum } = this
    const { clientWidth: width, clientHeight: height } = this.container
    if (!width || !points) return
    this.whole = true
    const [lon, lat] = pointAtKm(points, cum.at(-1) / 2, cum)
    const edge = width < 500 ? 44 : 60
    const right = width < 500 ? 60 : 0 // below the buttons
    const padding = { top: 0, left: 0, right, bottom: 0 }
    const center = [lon, Math.max(-78, Math.min(78, lat))]
    const before = { center: map.getCenter(), zoom: map.getZoom(), padding: map.getPadding(), pitch: map.getPitch(), bearing: map.getBearing() }
    const samples = Array.from({ length: 41 }, (_, i) => pointAtKm(points, (cum.at(-1) * i) / 40, cum))
    // A point behind the globe comes back as another one, on the side that you see
    const inFront = (point, x, y) => haversineKm(point, map.unproject([x, y]).toArray()) < 200
    const fits = (zoom, round) => {
      map.jumpTo({ center, zoom, padding, pitch: leanAt(zoom), bearing: 0 })
      return samples.every((point) => {
        const { x, y } = map.project(point)
        return x > edge && x < width - edge - right && y > edge + width * 0.1 && /* room for the line above it */ y < height - edge - padding.bottom && (round || inFront(point, x, y))
      })
    }
    const search = (round) => {
      let [low, high] = [0, 12]
      if (!fits(low, round)) return null
      for (let i = 0; i < 12; i++) {
        const zoom = (low + high) / 2
        if (fits(zoom, round)) low = zoom
        else high = zoom
      }
      return low
    }
    // The longest routes go around the edge of the globe, wherever you look from
    const zoom = search(false) ?? search(true) ?? 0
    if (!slowly || still.matches) return void map.jumpTo({ center, zoom, padding, pitch: leanAt(zoom), bearing: 0 })
    map.jumpTo(before)
    map.flyTo({ center, zoom, padding, pitch: leanAt(zoom), bearing: 0, duration: 1600 })
  }

  /** Moves in on a place, or back out to the whole route */
  focus(place) {
    this.active = place
    for (const pin of this.pins) {
      const on = pin.place.id === place?.id
      if (on) Object.assign(pin, { coord: place.coord, spot: null }) // its finer position may have come in meanwhile
      pin.element.classList.toggle('active', on)
    }
    if (!this.map || !this.trip) return
    this.#sizes()
    this.map.triggerRepaint()
    if (!place) return this.#frame(true)
    this.whole = false
    const km = Math.max(NEAR_KM, (place.off ?? 0) * 2.6)
    const zoom = Math.log2((40075 * Math.cos((place.coord[1] * Math.PI) / 180) * this.container.clientWidth) / (512 * km))
    this.map.flyTo({ center: place.coord, zoom, pitch: leanAt(zoom), padding: { top: 0, left: 0, right: 0, bottom: 0 }, duration: still.matches ? 0 : 2200 })
  }

  zoom(factor) {
    this.whole = false
    if (!this.map) return
    const zoom = this.map.getZoom() + Math.log2(factor)
    this.map.easeTo({ zoom, pitch: leanAt(zoom), duration: still.matches ? 0 : 300 })
  }

  #restyle() {
    if (!this.map) return
    this.failed = 0
    this.map.setStyle(style('trip'), { diff: false })
    this.map.once('style.load', () => {
      if (!this.trip) return
      this.#draw()
      this.map.easeTo({ pitch: leanAt(this.map.getZoom()), duration: 0 })
    })
  }
}

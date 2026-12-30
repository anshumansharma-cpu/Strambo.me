// A map moved in close on one place, with the plane that passes over it
import { cumulativeKm, locateOnLine, pointAtKm, bearingDeg } from './geo.js'
import { CLOSEUPS } from './settings.js'
import { planeLayer, planeSize } from './plane.js'
import { loadLibrary, style, line, ground, credits, manners, airLook } from './basemap.js'
import { airLayer, metresAt, climbed } from './air.js'

const CLIMB_KM = 60 // these maps show the plane at its full height soon after take-off
const SMALLER = 0.4 // how much the stamp of the place shrinks on a map that is zoomed out

// The names on the planes are painted once, so the letters have to be there first
let lettering
const fonts = () => (lettering ??= Promise.race([
  Promise.all(['600 20px Newsreader', '800 20px Nunito'].map((font) => document.fonts.load(font))),
  new Promise((resolve) => setTimeout(resolve, 3000)),
]).catch(() => {}))

const still = matchMedia('(prefers-reduced-motion: reduce)')

export class Closeup {
  /** `size` is 'big' or 'small' */
  constructor(container, size) {
    this.container = container
    this.size = size
    new ResizeObserver(() => { if (this.map && container.clientWidth) { this.map.resize(); this.#frame() } }).observe(container)
    ground.listeners.push(() => this.#restyle())
  }

  /** shot: { place: { name, stamp, coord, over }, line: [[lon, lat], ...] or null while it loads } */
  async show(shot) {
    this.shot = shot
    const maplibre = await loadLibrary()
    if (!this.map) this.#start(maplibre)
    await this.ready
    await fonts()
    if (this.shot !== shot) return
    this.#frame()
    this.pin.setLngLat(shot.place.coord)
    this.pin.getElement().querySelector('use').setAttribute('href', `data/doodles.svg#${shot.place.stamp}`)
    this.pin.getElement().querySelector('span').textContent = this.size === 'big' ? shot.place.name : ''
    // The name goes on the side away from the plane
    this.pin.getElement().classList.toggle('above', shot.place.over[1] <= shot.place.coord[1])
    this.pin.addTo(this.map)
    this.route(shot.line)
  }

  #start(maplibre) {
    const large = this.size === 'big'
    this.map = new maplibre.Map({
      container: this.container, style: style(this.size), center: this.shot.place.coord, zoom: 8, ...manners,
      interactive: large, cooperativeGestures: large, // the wheel and one finger scroll the page. With Ctrl, a pinch or two fingers they move the map
      maxPitch: 80, minZoom: 2,
      canvasContextAttributes: { antialias: true }, // smooth edges on the plane
    })
    if (large) credits(this.container)
    this.ready = new Promise((resolve) => this.map.once('style.load', resolve))
    this.map.once('idle', () => this.container.classList.add('ready'))

    const pin = document.createElement('div')
    pin.className = `close-pin ${this.size}`
    pin.innerHTML = '<svg viewBox="0 0 48 48" aria-hidden="true"><use/></svg><span></span>'
    this.pin = new maplibre.Marker({ element: pin, anchor: 'center' }).setLngLat([0, 0])
    this.maplibre = maplibre
    this.map.on('dragstart', () => { this.moved = true })
    this.map.on('zoom', () => {
      this.container.classList.toggle('low', this.map.getZoom() > 5.5)
      pin.style.setProperty('--smaller', 1 - this.#size().icon * SMALLER)
      if (this.landed) this.redraw?.()
    })
  }

  #tilt() {
    const { tilt } = CLOSEUPS[this.size]
    return ground.view !== 'window' ? tilt : this.size === 'big' ? CLOSEUPS.seat : Math.max(tilt, CLOSEUPS.seat - 14)
  }

  // The place and the point where the plane passes both fit, however far apart they are
  #frame() {
    const { place } = this.shot ?? {}
    const { clientWidth: width, clientHeight: height } = this.container
    if (!place || !width) return
    const { across, turn } = CLOSEUPS[this.size]
    const tilt = this.#tilt()
    const over = place.over ?? place.coord
    const middle = [place.coord[0] + (over[0] - place.coord[0]) * 0.45, place.coord[1] + (over[1] - place.coord[1]) * 0.45]
    const apart = Math.hypot((over[0] - place.coord[0]) * Math.cos((middle[1] * Math.PI) / 180), over[1] - place.coord[1]) * 111
    const km = Math.max(across, (apart * 2 * width) / Math.min(width, height))
    const metres = (km * 1000) / width
    const zoom = Math.log2((40075016 * Math.cos((middle[1] * Math.PI) / 180)) / (512 * metres))
    this.km = km
    this.home = zoom
    this.moved = false
    // The card covers the foot of the large map
    const foot = this.size === 'big' ? Math.min(height * 0.22, 130) : 0
    // and, where there is room beside it, its left side
    const left = this.size === 'big' && width > 700 ? 155 : 0
    this.map.jumpTo({ center: middle, zoom, pitch: tilt, bearing: turn, padding: { top: 0, left, right: 0, bottom: foot } })
  }

  // Zoomed out, the plane shrinks along with the map until it is a small icon
  #size() {
    const { pixels, icon } = planeSize(this.container.clientWidth * CLOSEUPS[this.size].plane, this.home - this.map.getZoom())
    return { pixels, icon }
  }

  // The plane and its route fly at the same height: what looks right here, and the same number of metres when you zoom out
  #lift() {
    const pixels = this.container.clientWidth * CLOSEUPS[this.size].plane * (ground.view === 'window' ? 0.5 : 0.22)
    const metres = pixels * metresAt(this.map, Math.max(this.map.getZoom(), this.home))
    const base = this.map.getTerrain() ? this.map.queryTerrainElevation(this.shot.place.coord) ?? 0 : 0
    return { metres, climb: CLIMB_KM, base }
  }

  // The airliner of this flight: the aircraft that really flew when the service knows it
  #plane() {
    const { flight, path } = this.shot
    const look = { airline: flight.flight.slice(0, 2), aircraft: path?.aircraft ?? flight.aircraft, sheet: this.size === 'big' ? 2048 : 1024, trails: ground.view === 'window' }
    const key = Object.values(look).join()
    if (key === this.painted && this.map.getLayer('plane')) return
    this.painted = key
    if (this.map.getLayer('plane')) this.map.removeLayer('plane')
    this.plane = planeLayer(this.maplibre, 'plane', look, () => this.#size(), () => {
      const { metres, climb, base } = this.#lift()
      return base + metres * climbed(this.along, this.total, climb)
    })
    this.map.addLayer(this.plane)
  }

  // The route in the air and its shadow
  #rise() {
    const { line: points } = this.shot
    if (!this.map.getLayer('air')) {
      this.air = airLayer('air', { look: airLook, lift: () => this.#lift(), width: this.size === 'big' ? 5 : 4 })
      this.map.addLayer(this.air, this.map.getLayer('plane') ? 'plane' : undefined)
    }
    this.air.route(points)
    this.map.getSource('shadow')?.setData(line(points ?? []))
  }

  /** Draws the route, and flies the plane along it as far as the place */
  route(points) {
    cancelAnimationFrame(this.frame)
    this.shot.line = points
    if (!points) {
      this.plane?.set(null)
      this.#rise()
      return
    }
    const cum = cumulativeKm(points)
    this.total = cum.at(-1)
    const passes = locateOnLine(points, this.shot.place.coord, cum)
    // It stops just short of a place that lies right below, so that it does not cover it
    const stop = () => {
      const { pixels, icon } = this.#size()
      const kmInPixel = (this.km / this.container.clientWidth) * 2 ** (this.home - this.map.getZoom())
      const room = pixels * 0.5 + pixels * 0.25 * (1 - icon) + (this.size === 'big' ? 28 : 16) * (1 - icon * SMALLER) // and the stamp
      // Close by, a place off to the side needs less room. The small icon keeps clear of the stamp all around, and the tilt makes that look shorter.
      const close = Math.max(0, room * kmInPixel - passes.distanceKm)
      const flat = (room * kmInPixel) / Math.cos((this.map.getPitch() * Math.PI) / 180) ** 0.75
      const far = Math.sqrt(Math.max(0, flat ** 2 - passes.distanceKm ** 2))
      return Math.max(0, passes.alongKm - close - (far - close) * icon)
    }
    let at = stop()
    const start = at - this.km * 0.8
    const move = (km) => {
      const here = pointAtKm(points, km, cum)
      this.plane.set({ at: here, heading: bearingDeg(pointAtKm(points, km - 2, cum), pointAtKm(points, km + 2, cum)) })
      this.air.move(km)
    }
    this.#plane()
    this.#rise()
    this.redraw = () => {
      if (this.landed) this.along = stop()
      move(this.along)
    }
    this.along = still.matches ? at : start
    this.landed = still.matches
    move(this.along)
    if (still.matches) return
    const began = performance.now()
    let frames = 0
    const step = (now) => {
      // From second 2 to 4: fewer than 12 frames a second is too slow for 3D mountains
      const seconds = (now - began) / 1000
      if (seconds > 2 && seconds < 4) frames++
      else if (seconds >= 4 && !document.hidden && frames < 24 && !ground.slow && this.map.getTerrain()) {
        ground.slow = true
        this.map.setTerrain(null)
      }
      at = stop() // the map may have been zoomed meanwhile
      const part = Math.min(1, Math.max(0, now - began) / (CLOSEUPS.glide * 1000))
      this.along = start + (at - start) * (1 - (1 - part) ** 3)
      move(this.along)
      if (part < 1) this.frame = requestAnimationFrame(step)
      else this.landed = true
    }
    this.frame = requestAnimationFrame(step)
  }

  zoom(factor) {
    if (!this.map) return
    const zoom = this.map.getZoom() + Math.log2(factor)
    // Closer by, the place itself is the middle, unless you moved the map
    const center = !this.moved && zoom > this.home ? { center: this.shot.place.coord } : {}
    this.map.easeTo({ zoom, ...center, duration: still.matches ? 0 : 300 })
  }

  /** After a change in the settings */
  retune() {
    if (!this.map) return
    this.#frame()
    this.map.triggerRepaint()
    if (this.map.getLayer('hills')) this.map.setPaintProperty('hills', 'hillshade-exaggeration', CLOSEUPS.relief)
  }

  #restyle() {
    if (!this.map) return
    this.map.setStyle(style(this.size), { diff: false })
    this.map.once('style.load', () => {
      if (this.moved) this.map.easeTo({ pitch: this.#tilt() })
      else this.#frame()
      if (!this.shot) return
      this.#rise()
      if (!this.shot.line) return
      this.#plane()
      this.redraw?.()
    })
  }
}

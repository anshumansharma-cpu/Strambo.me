// A map moved in close on one place, with the plane that passes over it
import { cumulativeKm, locateOnLine, pointAtKm, bearingDeg } from './geo.js'
import { CLOSEUPS } from './settings.js'
import { planeLayer, planeSize } from './plane.js'

const VENDOR = new URL('../vendor/', import.meta.url)
const REACH_KM = 600 // how much of the route is drawn to either side of the place while the plane moves
const SMALLER = 0.4 // how much the stamp of the place shrinks on a map that is zoomed out
const HILLS = '<a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank" rel="noopener">Hills: Mapzen</a>'

let library
/** MapLibre is large, so it only loads when a close-up is on screen */
function loadLibrary() {
  library ??= (async () => {
    const styles = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: new URL('maplibre-gl.css', VENDOR).href })
    document.head.prepend(styles)
    const maplibre = await import('../vendor/maplibre-gl.js')
    maplibre.setWorkerUrl(new URL('maplibre-gl-worker.js', VENDOR).href)
    return maplibre
  })()
  library.catch(() => { library = null })
  return library
}

// The names on the planes are painted once, so the letters have to be there first
let lettering
const fonts = () => (lettering ??= Promise.race([
  Promise.all(['600 20px Newsreader', '800 20px Nunito'].map((font) => document.fonts.load(font))),
  new Promise((resolve) => setTimeout(resolve, 3000)),
]).catch(() => {}))

const dark = () => document.documentElement.dataset.theme === 'dark'
const still = matchMedia('(prefers-reduced-motion: reduce)')

/** Our own grey style over OpenStreetMap data */
function style(large) {
  const color = dark()
    ? { land: '#3A3842', sea: '#211F29', wood: '#35333D', road: '#4A4754', build: '#4A4754', name: '#A9A5B5', halo: '#3A3842', shade: '#100E15', light: '#5A5766', route: '#B0A5FA' }
    : { land: '#EDEDEE', sea: '#C6C6C9', wood: '#E3E3E5', road: '#D8D8DB', build: '#DCDCDF', name: '#6E6D75', halo: '#EDEDEE', shade: '#77757C', light: '#FFFFFF', route: '#6B5BD6' }
  const from = (layer) => ({ source: 'world', 'source-layer': layer })
  const grow = (...stops) => ['interpolate', ['exponential', 1.5], ['zoom'], ...stops]
  const name = ['coalesce', ['get', 'name_en'], ['get', 'name:latin'], ['get', 'name']]
  return {
    version: 8,
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: {
      world: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' },
      hills: { type: 'raster-dem', tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'], encoding: 'terrarium', tileSize: 256, maxzoom: 13 },
      flown: { type: 'geojson', data: line([]) },
      ahead: { type: 'geojson', data: line([]) },
    },
    layers: [
      { id: 'land', type: 'background', paint: { 'background-color': color.land } },
      { id: 'wood', type: 'fill', ...from('landcover'), filter: ['==', ['get', 'class'], 'wood'], paint: { 'fill-color': color.wood, 'fill-antialias': false } },
      { id: 'hills', type: 'hillshade', source: 'hills', paint: { 'hillshade-exaggeration': CLOSEUPS.relief, 'hillshade-shadow-color': color.shade, 'hillshade-highlight-color': color.light, 'hillshade-accent-color': color.shade } },
      { id: 'river', type: 'line', ...from('waterway'), paint: { 'line-color': color.sea, 'line-width': grow(8, 0.6, 14, 3) } },
      { id: 'sea', type: 'fill', ...from('water'), paint: { 'fill-color': color.sea } },
      { id: 'road', type: 'line', ...from('transportation'), filter: ['match', ['get', 'class'], ['motorway', 'trunk', 'primary', 'secondary'], true, false], paint: { 'line-color': color.road, 'line-width': grow(7, 0.5, 14, 5) } },
      { id: 'build', type: 'fill', ...from('building'), minzoom: 13, paint: { 'fill-color': color.build } },
      ...(large ? [{
        id: 'names', type: 'symbol', ...from('place'), filter: ['match', ['get', 'class'], ['city', 'town', 'village', 'island'], true, false],
        layout: { 'text-field': name, 'text-font': ['Noto Sans Regular'], 'text-size': ['match', ['get', 'class'], 'city', 14, 'town', 12.5, 11.5], 'text-max-width': 8, 'text-padding': 14, 'symbol-sort-key': ['get', 'rank'] },
        paint: { 'text-color': color.name, 'text-halo-color': color.halo, 'text-halo-width': 1.4 },
      }] : []),
      { id: 'ahead', type: 'line', source: 'ahead', layout: { 'line-cap': 'round' }, paint: { 'line-color': color.route, 'line-width': large ? 4 : 3, 'line-dasharray': [0.1, 2.2] } },
      { id: 'flown', type: 'line', source: 'flown', layout: { 'line-cap': 'round' }, paint: { 'line-color': color.route, 'line-width': large ? 4 : 3 } },
    ],
  }
}

// Lines that cross the date line keep counting past 180 degrees
function line(points) {
  let last
  const coordinates = points.map(([lon, lat]) => {
    if (last !== undefined) lon += Math.round((last - lon) / 360) * 360
    last = lon
    return [lon, lat]
  })
  return { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates } }
}

export class Closeup {
  /** `size` is 'big' or 'small' */
  constructor(container, size) {
    this.container = container
    this.size = size
    new ResizeObserver(() => { if (this.map && container.clientWidth) { this.map.resize(); this.#frame() } }).observe(container)
    new MutationObserver(() => this.#restyle()).observe(document.documentElement, { attributeFilter: ['data-theme'] })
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
    const touch = matchMedia('(pointer: coarse)').matches
    this.map = new maplibre.Map({
      container: this.container, style: style(large), center: this.shot.place.coord, zoom: 8,
      interactive: large, scrollZoom: false, // the wheel scrolls the page
      dragPan: large && !touch, touchPitch: false, attributionControl: false, fadeDuration: 0, maxPitch: 70, minZoom: 2,
      canvasContextAttributes: { antialias: true }, // smooth edges on the plane
    })
    if (large) this.map.addControl(new maplibre.AttributionControl({ compact: true, customAttribution: HILLS }), 'top-left')
    // The credits fold up behind their (i) after a while
    if (large) setTimeout(() => this.container.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show'), 8000)
    this.ready = new Promise((resolve) => this.map.once('style.load', resolve))
    this.map.once('idle', () => this.container.classList.add('ready'))

    const pin = document.createElement('div')
    pin.className = `close-pin ${this.size}`
    pin.innerHTML = '<svg viewBox="0 0 48 48" aria-hidden="true"><use/></svg><span></span>'
    this.pin = new maplibre.Marker({ element: pin, anchor: 'center' }).setLngLat([0, 0])
    this.maplibre = maplibre
    this.map.on('zoom', () => {
      pin.style.setProperty('--smaller', 1 - this.#size().icon * SMALLER)
      if (this.landed) this.redraw?.()
    })
  }

  // The place and the point where the plane passes both fit, however far apart they are
  #frame() {
    const { place } = this.shot ?? {}
    const { clientWidth: width, clientHeight: height } = this.container
    if (!place || !width) return
    const { across, tilt, turn } = CLOSEUPS[this.size]
    const over = place.over ?? place.coord
    const middle = [place.coord[0] + (over[0] - place.coord[0]) * 0.45, place.coord[1] + (over[1] - place.coord[1]) * 0.45]
    const apart = Math.hypot((over[0] - place.coord[0]) * Math.cos((middle[1] * Math.PI) / 180), over[1] - place.coord[1]) * 111
    const km = Math.max(across, (apart * 2 * width) / Math.min(width, height))
    const metres = (km * 1000) / width
    const zoom = Math.log2((40075016 * Math.cos((middle[1] * Math.PI) / 180)) / (512 * metres))
    this.km = km
    this.home = zoom
    // The card covers the foot of the large map
    const foot = this.size === 'big' ? Math.min(height * 0.22, 130) : 0
    this.map.jumpTo({ center: middle, zoom, pitch: tilt, bearing: turn, padding: { top: 0, left: 0, right: 0, bottom: foot } })
  }

  // Zoomed out, the plane shrinks along with the map until it is a small icon
  #size() {
    const { pixels, icon } = planeSize(this.container.clientWidth * CLOSEUPS[this.size].plane, this.home - this.map.getZoom())
    return { pixels, icon }
  }

  // The airliner of this flight: the aircraft that really flew when the service knows it
  #plane() {
    const { flight, path } = this.shot
    const look = { airline: flight.flight.slice(0, 2), aircraft: path?.aircraft ?? flight.aircraft, sheet: this.size === 'big' ? 2048 : 1024 }
    const key = Object.values(look).join()
    if (key === this.painted && this.map.getLayer('plane')) return
    this.painted = key
    if (this.map.getLayer('plane')) this.map.removeLayer('plane')
    this.plane = planeLayer(this.maplibre, 'plane', look, () => this.#size())
    this.map.addLayer(this.plane)
  }

  /** Draws the route, and flies the plane along it as far as the place */
  route(points) {
    cancelAnimationFrame(this.frame)
    this.shot.line = points
    if (!points) {
      this.plane?.set(null)
      for (const part of ['flown', 'ahead']) this.map.getSource(part)?.setData(line([]))
      return
    }
    const cum = cumulativeKm(points)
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
    const middle = at
    const move = (km) => {
      // Zoomed out, all of the route shows
      const reach = this.map.getZoom() < this.home - 1 ? Infinity : REACH_KM
      const near = points.filter((_, i) => Math.abs(cum[i] - middle) < reach)
      const kms = cum.filter((km) => Math.abs(km - middle) < reach)
      const here = pointAtKm(points, km, cum)
      this.plane.set({ at: here, heading: bearingDeg(pointAtKm(points, km - 2, cum), pointAtKm(points, km + 2, cum)) })
      this.map.getSource('flown')?.setData(line([...near.filter((_, i) => kms[i] < km), here]))
      this.map.getSource('ahead')?.setData(line([here, ...near.filter((_, i) => kms[i] > km)]))
    }
    this.#plane()
    this.redraw = () => {
      if (this.landed) this.along = stop()
      move(this.along)
    }
    this.along = still.matches ? at : start
    this.landed = still.matches
    move(this.along)
    if (still.matches) return
    const began = performance.now()
    const step = (now) => {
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
    this.map?.easeTo({ zoom: this.map.getZoom() + Math.log2(factor), duration: still.matches ? 0 : 300 })
  }

  /** After a change in the settings */
  retune() {
    if (!this.map) return
    this.#frame()
    this.map.triggerRepaint()
    this.map.setPaintProperty('hills', 'hillshade-exaggeration', CLOSEUPS.relief)
  }

  #restyle() {
    if (!this.map) return
    this.map.setStyle(style(this.size === 'big'), { diff: false })
    this.map.once('style.load', () => {
      if (!this.shot?.line) return
      this.#plane()
      this.redraw?.()
    })
  }
}

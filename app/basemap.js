// The ground under every zoomable map: the MapLibre library, the views on the menu, and their styles
import { CLOSEUPS } from './settings.js'

const VENDOR = new URL('../vendor/', import.meta.url)
export const DEEPEST = 20.5 // how far you can zoom in: about 30 metres across a phone

let library
/** MapLibre is large, so it only loads when a map needs it */
export function loadLibrary() {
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

/* The view you picked on the menu, the same for every map */
// 'window' is what you see from a plane: satellite photos over real mountains, with haze and sky
export const VIEWS = ['window', 'simple', 'streets', 'satellite', 'terrain']
const read = (key) => { try { return localStorage.getItem(`strambo.${key}`) } catch { return null } }
const keep = (key, value) => { try { localStorage.setItem(`strambo.${key}`, value) } catch { /* private browsing */ } }
export const ground = {
  view: VIEWS.includes(read('ground-view')) ? read('ground-view') : 'window',
  names: read('ground-names') !== 'no',
  slow: false, // true once this device turns out not to keep up with 3D mountains on the first screen, with its four maps. Then they stay flat.
  slowTrip: false, // the same for the map of your flight, which has the screen to itself
  listeners: [],
  set(change) {
    Object.assign(this, change)
    keep('ground-view', this.view)
    keep('ground-names', this.names ? 'yes' : 'no')
    this.tell()
  },
  tell() {
    document.documentElement.dataset.ground = this.view
    for (const listener of this.listeners) listener()
  },
}
document.documentElement.dataset.ground = ground.view
new MutationObserver(() => ground.tell()).observe(document.documentElement, { attributeFilter: ['data-theme'] })

const dark = () => document.documentElement.dataset.theme === 'dark'
const ROUTE = { light: '#6B5BD6', dark: '#B0A5FA' }
const LIGHT = { land: '#E5DBC5', sea: '#F7F2E7', wood: '#DBD1B6', road: '#F2ECE0', edge: '#CFC4A9', big: '#F7F2E7', build: '#D8CDB3', border: '#A89C80', name: '#5C5853', halo: '#EFE8D9', shade: '#8A7F66', light: '#FFFFFF' }
// Ink water and land a few steps lighter, in the colors of the page
const DARK = { land: '#2B2F45', sea: '#131626', wood: '#30384A', road: '#454A66', edge: '#383D56', big: '#565C7C', build: '#383D56', border: '#767C9C', name: '#EDE7DB', halo: '#0C0E18', shade: '#0C0E18', light: '#4A5070' }
const STREETS = { land: '#F5F2EA', sea: '#A8CFE6', wood: '#CFE4C0', road: '#FFFFFF', edge: '#D5CEBF', big: '#F9CF7F', build: '#E1D9CB', border: '#A79FB0', name: '#46444F', halo: '#FBFAF4', shade: '#8A8272', light: '#FFFFFF' }
const PHOTO = { land: '#14202B', name: '#FFFFFF', halo: 'rgb(0 0 0 / 0.75)', border: 'rgb(255 255 255 / 0.55)' }

// Lines that cross the date line keep counting past 180 degrees
export function line(points) {
  let last
  const coordinates = points.map(([lon, lat]) => {
    if (last !== undefined) lon += Math.round((last - lon) / 360) * 360
    last = lon
    return [lon, lat]
  })
  return { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates } }
}
export const lines = (parts) => ({ type: 'FeatureCollection', features: parts.filter((part) => part.length > 1).map(line) })

const HEIGHTS = { type: 'raster-dem', tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'], encoding: 'terrarium', tileSize: 256, maxzoom: 13 }
// Far away the land fades into blue haze, below a bright horizon and a deep blue sky
const SKY = {
  'sky-color': '#2F6DB5', 'horizon-color': '#D5E6F3', 'fog-color': '#BFD5E8',
  'sky-horizon-blend': 0.75, 'horizon-fog-blend': 0.55, 'fog-ground-blend': 0.45,
  'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 4, 0.8, 7, 0],
}
// The photos through several kilometres of air
const LENS = { 'raster-saturation': -0.08, 'raster-contrast': 0.06, 'raster-brightness-min': 0.03 }

/** How far the map leans back at a zoom: straight down on the globe, and further the closer you come, so that the mountains stand up */
export const leanAt = (zoom) => (ground.view === 'window' ? CLOSEUPS.seat : CLOSEUPS.lean) * Math.min(1, Math.max(0, (zoom - 5) / 4)) * (zoom > 15 ? 0.7 : 1)

/** Metres in a pixel at the middle of a map */
export const metresAt = (map, zoom = map.getZoom()) => (40075016.7 * Math.cos((map.getCenter().lat * Math.PI) / 180)) / (512 * 2 ** zoom)

/** One of the views, over OpenStreetMap data or satellite photos. `kind` is 'small', 'big' or 'trip'. */
export function style(kind, view = kind === 'small' && ground.view !== 'window' ? 'simple' : ground.view) {
  const large = kind !== 'small'
  const real = view === 'window'
  const photo = real || view === 'satellite'
  const color = photo ? PHOTO : view === 'streets' ? STREETS : view === 'terrain' ? { ...STREETS, build: '#D9CFBE', shade: '#5B4F40' } : dark() ? DARK : LIGHT
  const from = (layer) => ({ source: 'world', 'source-layer': layer })
  const grow = (...stops) => ['interpolate', ['exponential', 1.5], ['zoom'], ...stops]
  const name = ['coalesce', ['get', 'name_en'], ['get', 'name:latin'], ['get', 'name']]
  const is = (...classes) => ['match', ['get', 'class'], classes, true, false]
  const wide = kind === 'big' ? 4 : 3
  const written = { visibility: ground.names ? 'visible' : 'none' }
  const ink = { 'text-color': color.name, 'text-halo-color': color.halo, 'text-halo-width': 1.4 }
  const main = is('motorway', 'trunk', 'primary', 'secondary')
  const minor = is('tertiary', 'minor', 'service', 'track', 'path')
  const roads = [
    ...(color.edge === color.road ? [] : [
      { id: 'minor-edge', type: 'line', ...from('transportation'), minzoom: 13, filter: minor, layout: { 'line-join': 'round' }, paint: { 'line-color': color.edge, 'line-width': grow(13, 1.6, 16, 7, 20, 60) } },
      { id: 'road-edge', type: 'line', ...from('transportation'), minzoom: 7, filter: main, layout: { 'line-join': 'round' }, paint: { 'line-color': color.edge, 'line-width': grow(7, 1, 14, 8, 20, 90) } },
    ]),
    { id: 'minor', type: 'line', ...from('transportation'), minzoom: 12, filter: minor, layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': color.road, 'line-width': grow(12, 0.4, 16, 5, 20, 52) } },
    { id: 'road', type: 'line', ...from('transportation'), filter: main, layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': ['match', ['get', 'class'], ['motorway', 'trunk', 'primary'], color.big, color.road], 'line-width': grow(7, 0.5, 14, 6, 20, 80) } },
  ]
  const drawn = [
    { id: 'wood', type: 'fill', ...from('landcover'), filter: is('wood'), paint: { 'fill-color': color.wood, 'fill-antialias': false, 'fill-opacity': view === 'terrain' ? 0.35 : 1 } },
    ...(view === 'streets' ? [{ id: 'park', type: 'fill', ...from('landcover'), filter: is('grass'), paint: { 'fill-color': '#DDEBCD', 'fill-antialias': false } }] : []),
    ...(view === 'terrain' ? [{
      id: 'heights', type: 'color-relief', source: 'hills',
      paint: { 'color-relief-opacity': 0.9, 'color-relief-color': ['interpolate', ['linear'], ['elevation'], 0, '#CBDDB6', 200, '#DDE5BC', 700, '#EFE3B2', 1500, '#E3C58F', 2500, '#CDA177', 3800, '#B58A70', 5000, '#E6DDD8', 6500, '#FFFFFF'] },
    }] : []),
    { id: 'hills', type: 'hillshade', source: 'hills', paint: { 'hillshade-exaggeration': ['interpolate', ['linear'], ['zoom'], 13, view === 'terrain' ? 0.7 : view === 'streets' ? 0.25 : CLOSEUPS.relief, 16, 0.1], 'hillshade-shadow-color': color.shade, 'hillshade-highlight-color': color.light, 'hillshade-accent-color': color.shade } },
    { id: 'river', type: 'line', ...from('waterway'), paint: { 'line-color': color.sea, 'line-width': grow(8, 0.6, 14, 3, 20, 20) } },
    { id: 'sea', type: 'fill', ...from('water'), paint: { 'fill-color': color.sea } },
    { id: 'build', type: 'fill', ...from('building'), minzoom: 13, paint: { 'fill-color': color.build, 'fill-outline-color': color.edge } },
    ...roads,
  ]
  return {
    version: 8,
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    ...(kind === 'trip' && { projection: { type: 'globe' } }),
    ...(real && { sky: SKY }),
    // The mountains stand up in every view. The map of your flight finds out for itself whether that is too slow.
    ...(large && !(kind === 'trip' ? ground.slowTrip : ground.slow) && { terrain: { source: 'relief', exaggeration: CLOSEUPS.height } }),
    sources: {
      world: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' },
      ...(photo
        ? { photos: { type: 'raster', tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?blankTile=false'], tileSize: 256, maxzoom: 19 } }
        : {}),
      ...((real || !photo) && { hills: HEIGHTS }),
      ...(large && { relief: HEIGHTS }), // the mountains themselves need a source of their own
      ...Object.fromEntries(['route', 'ends'].map((id) => [id, { type: 'geojson', data: lines([]) }])),
    },
    layers: [
      { id: 'land', type: 'background', paint: { 'background-color': color.land } },
      ...(photo ? [{ id: 'photos', type: 'raster', source: 'photos', paint: { 'raster-fade-duration': 200, ...(real && LENS) } }] : drawn),
      // The sun stands in the south-east, as in the photos north of the equator
      ...(real ? [{ id: 'sun', type: 'hillshade', source: 'hills', paint: { 'hillshade-illumination-direction': 150, 'hillshade-illumination-anchor': 'map', 'hillshade-exaggeration': ['interpolate', ['linear'], ['zoom'], 5, 0.12, 9, 0.28, 13, 0.2, 15, 0], 'hillshade-shadow-color': '#0B1830', 'hillshade-highlight-color': '#FFF3DC', 'hillshade-accent-color': '#0B1830' } }] : []),
      ...(large ? [{ id: 'borders', type: 'line', ...from('boundary'), ...(real && { maxzoom: 7 }), filter: ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1]], paint: { 'line-color': color.border, 'line-width': grow(2, 0.6, 10, 1.6) } }] : []),
      // The route lies on the ground, always as a solid line. On photos it needs a white edge to stand out.
      // It comes before all names: 3D mountains draw much slower when lines and names take turns.
      ...(photo ? [{ id: 'route-edge', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#FFFFFF', 'line-width': wide + 2.5 } }] : []),
      { id: 'route', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': photo ? '#7A68EE' : color === DARK ? ROUTE.dark : ROUTE.light, 'line-width': wide } },
      ...(large ? [
        ...(real ? [] : [{ id: 'street-names', type: 'symbol', ...from('transportation_name'), minzoom: 13, layout: { ...written, 'symbol-placement': 'line', 'text-field': name, 'text-font': ['Noto Sans Regular'], 'text-size': grow(13, 10, 18, 14) }, paint: ink }]),
        ...(view === 'simple' || real ? [] : [{ id: 'spots', type: 'symbol', ...from('poi'), minzoom: 15, filter: ['<=', ['get', 'rank'], 25], layout: { ...written, 'text-field': name, 'text-font': ['Noto Sans Regular'], 'text-size': 11, 'text-max-width': 8, 'text-padding': 6, 'symbol-sort-key': ['get', 'rank'] }, paint: ink }]),
        {
          id: 'names', type: 'symbol', ...from('place'), ...(real && { maxzoom: 8 }), // closer by the names would hang in the sky
          filter: real ? is('country', 'city', 'island') : is('country', 'city', 'town', 'village', 'island', 'hamlet', 'suburb'),
          layout: { ...written, 'text-field': name, 'text-font': ['Noto Sans Regular'], 'text-size': ['match', ['get', 'class'], ['country', 'city'], 14, 'town', 12.5, 11.5], 'text-max-width': 8, 'text-padding': kind === 'trip' ? 8 : 14, 'symbol-sort-key': ['get', 'rank'] },
          paint: ink,
        },
      ] : []),
      ...(kind === 'trip' ? [
        { id: 'end-dots', type: 'circle', source: 'ends', paint: { 'circle-radius': 5, 'circle-color': '#6B5BD6', 'circle-stroke-color': '#FFFFFF', 'circle-stroke-width': 1.5 } },
        { id: 'ends', type: 'symbol', source: 'ends', layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Bold'], 'text-size': 14, 'text-variable-anchor': ['top', 'bottom', 'left', 'right'], 'text-radial-offset': 0.9, 'text-padding': 10, 'text-allow-overlap': true }, paint: { ...ink, 'text-color': photo ? '#FFFFFF' : color === DARK ? '#ECEAF2' : '#313131', 'text-halo-width': 2 } },
      ] : []),
    ],
  }
}

/** What all the large maps share: how they zoom and move, and their credits */
export const manners = {
  attributionControl: false, fadeDuration: 0, maxZoom: DEEPEST, touchPitch: false,
}
const CREDIT = '<a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">© OpenMapTiles</a> <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a>'
/** One small line in the corner, which the makers of the maps ask for. The rest of the credits are in the menu with the views. */
export function credits(container) {
  const text = Object.assign(document.createElement('p'), { className: 'map-credit' })
  const write = () => { text.innerHTML = (['window', 'satellite'].includes(ground.view) ? '<a href="https://www.esri.com" target="_blank" rel="noopener">© Esri</a> ' : '') + CREDIT }
  ground.listeners.push(write)
  write()
  container.append(text)
}

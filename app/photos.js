// The photos of a place: a few in its card, and all of them over the whole screen
import { fileOf } from './wikipedia.js'

const make = (tag, props = {}, ...children) => {
  const element = Object.assign(document.createElement(tag), props)
  element.append(...children)
  return element
}
const failed = new Set() // addresses that did not load, so the card can go on without them

/** Every photo we know of for a place, with the main one first: { src, small, caption } */
export const photosOf = (place) => place.photos ?? (place.photo ? [{ src: place.photo, small: place.photo, caption: '' }] : [])

/* Wikipedia lists its photos in the size of its own page, often 250 or 500 pixels wide, which is blurred in a
   larger spot here. So ask for the width the spot needs, out of the sizes Wikimedia makes. */
const WIDTHS = [330, 500, 960, 1280, 1920]
const WIDTH = /\/\d+px-/
const isThumb = (src) => src.includes('/thumb/') && WIDTH.test(src)
const original = (src) => src.replace('/thumb/', '/').replace(/\/[^/]+$/, '')

/** The width in the file that looks sharp in a spot of this size. A photo that fills a spot is often wider than it. */
export function widthFor(across, high, density = devicePixelRatio) {
  const need = Math.max(across, high * 1.5) * Math.min(density || 1, 2) * 0.85
  return WIDTHS.find((width) => width >= need) ?? WIDTHS.at(-1)
}
const at = (src, width) => (isThumb(src) ? src.replace(WIDTH, `/${width}px-`) : src)

/** What to try after `src` was refused. Wikimedia makes nothing larger than the photo itself, and then the photo itself is best. */
function others({ src, small }, width, status) {
  const lower = WIDTHS.filter((other) => other < width && other >= 960).reverse().map((other) => at(src, other))
  const busy = !status || status === 429 || status >= 500 // or no connection
  const list = [...(busy ? lower : []), ...(busy ? [src, small, original(src)] : [original(src), src, small])]
  return [...new Set(isThumb(src) ? list : [src, small])].filter((address) => address !== at(src, width))
}
const statusOf = (address) => fetch(address, { method: 'HEAD' }).then((response) => response.status, () => 0)

/** Shows the photo in this image, sharp at this width. Calls onFail when no size of it loads. */
function load(image, photo, width, onFail) {
  let next = null
  image.addEventListener('error', async () => {
    next ??= others(photo, width, await statusOf(at(photo.src, width)))
    if (next.length) image.src = next.shift()
    else onFail()
  })
  image.src = at(photo.src, width)
}

// The card is as wide as the phone, or the panel on a computer
const cardWidth = () => (innerWidth <= 900 ? innerWidth : innerWidth * 0.41) - 40
/** The width of the file for each photo in a card: a large one on the left, and up to two small ones */
function tileWidth(index, count) {
  const across = cardWidth()
  if (index === 0) return widthFor(across * (count === 1 ? 1 : 2 / 3), across * 0.75)
  return widthFor(across / 3, across * (count === 2 ? 0.75 : 0.375))
}

/** What the card itself shows, to keep for reading without wifi: for each photo its addresses, the best first */
export const cardPhotos = (place) => photosOf(place).slice(0, 3).map((photo, i, all) => {
  const width = tileWidth(i, all.length)
  return [at(photo.src, width), ...others(photo, width, 0)]
})

/** One large photo with up to two beside it. The last says how many more there are. */
export function fillCard(card, place, { onOpen }) {
  const photos = photosOf(place).filter((photo) => !failed.has(photo.src))
  const tiles = photos.slice(0, 3)
  const more = photos.length - tiles.length
  card.hidden = !tiles.length
  card.dataset.tiles = tiles.length
  card.replaceChildren(...tiles.map((photo, i) => {
    const image = make('img', { alt: '' })
    load(image, photo, tileWidth(i, tiles.length), () => {
      failed.add(photo.src)
      if (image.isConnected) fillCard(card, place, { onOpen })
    })
    const all = more > 0 && i === tiles.length - 1
    const tile = make('button', { type: 'button', ariaLabel: all ? `See all ${photos.length} photos` : photo.caption || `Photo ${i + 1} of ${place.name}` }, image)
    if (all) tile.append(make('span', { textContent: `+${more}` }))
    tile.addEventListener('click', () => onOpen(photos, all ? null : i))
    return tile
  }))
  return photos.length
}

/** The photos over the whole screen: a grid of all of them, or one at a time to swipe through */
export class Viewer {
  constructor(dialog, { onClose }) {
    this.dialog = dialog
    this.find = (name) => dialog.querySelector(`.viewer-${name}`)
    this.strip = this.find('strip')
    this.find('close').addEventListener('click', onClose)
    this.find('all').addEventListener('click', () => this.showAll())
    this.find('before').addEventListener('click', () => this.turn(-1))
    this.find('after').addEventListener('click', () => this.turn(1))
    // Escape goes the same way as the close button, so the browser's history stays right
    dialog.addEventListener('cancel', (event) => { event.preventDefault(); onClose() })
    dialog.addEventListener('keydown', (event) => {
      const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
      if (!by || dialog.dataset.mode !== 'one') return
      event.preventDefault()
      this.turn(by)
    })
    this.strip.addEventListener('scroll', () => {
      if (dialog.dataset.mode !== 'one' || !this.strip.clientWidth) return
      const index = Math.round(this.strip.scrollLeft / this.strip.clientWidth)
      if (index !== this.index) this.tell(index)
    }, { passive: true })
    // Turning the phone changes the width of every photo in the strip
    addEventListener('resize', () => this.open && dialog.dataset.mode === 'one' && this.jump(this.index))
  }

  get open() { return this.dialog.open }

  /** Opens on one photo, or on the grid when index is null */
  show(name, photos, index) {
    this.photos = photos
    this.index = index ?? 0
    this.find('name').textContent = name
    this.find('grid').replaceChildren(...photos.map((photo, i) => {
      const image = make('img', { alt: '', loading: 'lazy' })
      const tile = make('button', { type: 'button', ariaLabel: photo.caption || `Photo ${i + 1}` }, image)
      load(image, photo, widthFor(innerWidth <= 900 ? innerWidth / 2 : 260, 0), () => { tile.hidden = true })
      tile.addEventListener('click', () => this.showOne(i))
      return make('li', {}, tile)
    }))
    this.strip.replaceChildren(...photos.map((photo) => {
      const image = make('img', { alt: photo.caption, loading: 'lazy' })
      load(image, photo, widthFor(Math.min(innerWidth, innerHeight * 1.5), 0), () => {
        image.replaceWith(make('p', { textContent: navigator.onLine ? 'This photo did not load.' : 'This photo needs a connection.' }))
      })
      return make('li', {}, image)
    }))
    if (!this.dialog.open) this.dialog.showModal()
    if (index === null) this.showAll()
    else this.showOne(index)
  }

  close() { this.dialog.close() }

  showAll() {
    this.dialog.dataset.mode = 'all'
    this.find('count').textContent = `${this.photos.length} photos`
    this.find('grid').children[this.index]?.scrollIntoView({ block: 'nearest' })
    this.find('close').focus()
  }

  showOne(index) {
    this.dialog.dataset.mode = 'one'
    this.jump(index)
    this.tell(index)
    this.find('close').focus()
  }

  jump(index) { this.strip.scrollTo({ left: index * this.strip.clientWidth, behavior: 'instant' }) }

  turn(by) {
    const index = Math.min(this.photos.length - 1, Math.max(0, this.index + by))
    if (index === this.index) return
    // No animation: quick taps in a row would each start from the middle of the last one
    this.jump(index)
    this.tell(index)
  }

  tell(index) {
    this.index = index
    const { src, caption } = this.photos[index]
    this.find('count').textContent = `${index + 1} of ${this.photos.length}`
    this.find('caption').textContent = caption
    this.find('source').href = `https://en.wikipedia.org/wiki/File:${encodeURIComponent(fileOf(src))}`
    this.find('before').disabled = index === 0
    this.find('after').disabled = index === this.photos.length - 1
  }
}

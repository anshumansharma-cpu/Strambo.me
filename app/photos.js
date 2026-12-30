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

/** The addresses that the card itself shows, to keep for reading without wifi */
export const cardPhotos = (place) => photosOf(place).slice(0, 3).map((photo) => photo.small)

/** One large photo with up to two beside it. The last says how many more there are. */
export function fillCard(card, place, { onOpen }) {
  const photos = photosOf(place).filter((photo) => !failed.has(photo.small))
  const tiles = photos.slice(0, 3)
  const more = photos.length - tiles.length
  card.hidden = !tiles.length
  card.dataset.tiles = tiles.length
  card.replaceChildren(...tiles.map((photo, i) => {
    const image = make('img', { src: photo.small, alt: '' })
    image.addEventListener('error', () => {
      failed.add(photo.small)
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
      const image = make('img', { src: photo.small, alt: '', loading: 'lazy' })
      const tile = make('button', { type: 'button', ariaLabel: photo.caption || `Photo ${i + 1}` }, image)
      image.addEventListener('error', () => { tile.hidden = true })
      tile.addEventListener('click', () => this.showOne(i))
      return make('li', {}, tile)
    }))
    this.strip.replaceChildren(...photos.map((photo) => {
      const image = make('img', { src: photo.src, alt: photo.caption, loading: 'lazy' })
      image.addEventListener('error', () => {
        if (image.src !== photo.small && photo.small !== photo.src) image.src = photo.small
        else image.replaceWith(make('p', { textContent: navigator.onLine ? 'This photo did not load.' : 'This photo needs a connection.' }))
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

// A small summary beside a link in an article, so that a topic can be judged without opening it.
// A mouse shows it by resting on the link, a keyboard by reaching it, a finger with a first tap.
import { summary } from './wikipedia.js'
import { wikiOf } from './wiki.js'

const REST = 250 // ms on a link before its summary shows, so that passing over one does nothing
const LEAVE = 200 // ms to get from the link into the summary
const GAP = 8 // px between the link and the summary, and to the edges of the window

const make = (tag, props = {}, ...children) => {
  const element = Object.assign(document.createElement(tag), props)
  element.append(...children)
  return element
}

const box = make('div', { id: 'preview', hidden: true })
document.body.append(box)

let link = null // the one whose summary is open
let line = null // the part of it that was pointed at, as a link can run over two lines
let timer = 0
const later = { run: null, wait: 0 }

function after(wait, run) {
  clearTimeout(timer)
  Object.assign(later, { run, wait })
  timer = setTimeout(() => { later.run = null; run() }, wait)
}
function cancel() {
  clearTimeout(timer)
  later.run = null
}

function hide() {
  cancel()
  link?.removeAttribute('aria-describedby')
  link = null
  box.hidden = true
}

async function show(on, topic, { x, y, open } = {}) {
  if (link === on) return
  hide()
  if (!on.isConnected) return
  link = on
  const lines = [...on.getClientRects()]
  line = lines.find((one) => x >= one.left - 1 && x <= one.right + 1 && y >= one.top - 4 && y <= one.bottom + 4) ?? lines[0]
  fill(topic, null, make('p', { className: 'preview-wait', textContent: 'Loading…' }), open)
  let words
  try {
    words = await summary(topic)
  } catch (error) {
    console.warn(`${topic}: ${error.message}`)
  }
  if (link !== on) return // moved on while it loaded
  if (words) fill(words.title, words, make('p', { textContent: words.text }), open)
  else fill(topic, null, make('p', { className: 'preview-wait', textContent: 'No summary right now. The article may still open.' }), open)
}

function fill(title, words, text, open) {
  const image = words?.photo && make('img', { src: words.photo, alt: '' })
  image?.addEventListener('error', () => { image.remove(); place() })
  const more = open && make('button', { type: 'button', className: 'button second', textContent: 'Read more' })
  more?.addEventListener('click', () => { hide(); open() })
  box.replaceChildren(...[image, make('strong', { textContent: wikiOf(title).name }), words?.about && make('span', { textContent: words.about }), text, more].filter(Boolean))
  box.setAttribute('role', open ? 'dialog' : 'tooltip')
  box.setAttribute('aria-label', title)
  if (!open) link.setAttribute('aria-describedby', 'preview')
  box.hidden = false
  place()
  more?.focus({ preventScroll: true })
}

// Under the link, or above it when there is more room there
function place() {
  if (!link) return
  const { offsetWidth: width, offsetHeight: height } = box
  const below = line.bottom + GAP
  const fits = below + height <= innerHeight - GAP || innerHeight - line.bottom >= line.top
  box.style.left = `${Math.max(GAP, Math.min(line.left, document.documentElement.clientWidth - width - GAP))}px`
  box.style.top = `${Math.max(GAP, fits ? below : line.top - GAP - height)}px`
}

// When the page scrolls or a new article opens, a link can end up under a mouse that nobody moved
const mouse = { x: -1, y: -1 }
const still = (x, y) => x === mouse.x && y === mouse.y
const track = ({ clientX, clientY }) => Object.assign(mouse, { x: clientX, y: clientY })
addEventListener('pointermove', track)
addEventListener('pointerdown', track)

/** Gives a link its summary. open() opens the whole article. */
export function previewOn(on, topic, open) {
  let finger = false
  on.addEventListener('pointerdown', (event) => { finger = event.pointerType === 'touch' })
  let over = false
  on.addEventListener('pointermove', (event) => {
    const { clientX: x, clientY: y } = event
    if (event.pointerType === 'touch' || over || still(x, y)) return
    over = true
    if (link === on) cancel()
    else after(REST, () => show(on, topic, { x, y }))
  })
  on.addEventListener('pointerleave', (event) => {
    if (over && event.pointerType !== 'touch') after(LEAVE, hide)
    over = false
  })
  on.addEventListener('focus', () => {
    if (on.matches(':focus-visible') && !finger) after(REST, () => show(on, topic))
  })
  on.addEventListener('blur', ({ relatedTarget }) => {
    if (!box.contains(relatedTarget)) hide()
  })
  on.addEventListener('click', (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return // a new tab goes to Wikipedia itself
    event.preventDefault()
    if (finger && link !== on) {
      finger = false
      return show(on, topic, { x: event.clientX, y: event.clientY, open })
    }
    hide()
    open()
  })
}

box.addEventListener('pointerenter', (event) => { if (event.pointerType !== 'touch') cancel() })
box.addEventListener('pointerleave', (event) => { if (event.pointerType !== 'touch') after(LEAVE, hide) })
addEventListener('pointerdown', ({ target }) => {
  if (link && !box.contains(target) && !link.contains(target)) hide()
})
addEventListener('keydown', ({ key }) => { if (key === 'Escape') hide() })
// The summary does not move with the page. One that is still to come waits until the page is still.
addEventListener('scroll', ({ target }) => {
  if (box.contains(target)) return
  if (link) hide()
  else if (later.run) after(later.wait, later.run)
}, { capture: true, passive: true })
addEventListener('resize', hide)
addEventListener('popstate', hide)

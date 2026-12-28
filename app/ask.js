// "Where are you planning to fly?": one line you type into, which completes the cities as you go.
// It understands "Tokyo", "Tokyo from Delhi", "Delhi to Tokyo", "Delhi - Tokyo" and flight numbers.
import { searchAirports, loadAirports, plain } from './airports.js'

const NUMBER = /^(?=.{0,2}[a-z])[a-z\d]{2}\s?\d{1,4}[a-z]?$/i
const LEAD = /^\s*(?:(?:i'?m|i am|we'?re|we are|planning|going|flying|fly|i|want|to go)\s+)+/i
const JOIN = /\s+(?:(from)|to|–|—|-|→|->|>)\s+|\s*(?:→|->|,)\s*/gi

/** Splits what was typed into cities: [{ role: 'from' or 'to', text, start }], in the order they were typed */
export function read(value) {
  const lead = value.match(LEAD)?.[0].length ?? 0
  const rest = value.slice(lead)
  const opening = rest.match(/^\s*(from|to)\s+/i)
  let start = lead + (opening?.[0].length ?? 0)
  const parts = []
  JOIN.lastIndex = start
  let turned = false // "Tokyo from Delhi" has the ends the other way round
  for (let match; parts.length < 1 && (match = JOIN.exec(value));) {
    if (match.index <= start && !value.slice(start, match.index).trim()) continue
    turned = Boolean(match[1])
    parts.push({ text: value.slice(start, match.index), start })
    start = match.index + match[0].length
  }
  parts.push({ text: value.slice(start), start })
  const first = opening?.[1].toLowerCase() ?? (parts.length > 1 && !turned ? 'from' : 'to')
  parts[0].role = first
  if (parts[1]) parts[1].role = first === 'to' ? 'from' : 'to'
  return parts
}

/** Watches the box. Calls onRoute(from, to) or onNumber(number) when the answer is complete and sent. */
export function askWhere(form, { onRoute, onNumber }) {
  const box = form.querySelector('textarea')
  const ghost = form.querySelector('.ghost')
  const list = form.querySelector('[role=listbox]')
  const button = form.querySelector('[type=submit]')
  const picked = new Map() // what was chosen from the list, by the words that stand for it
  let options = []
  let active = 0
  let latest = 0
  let ends = {} // { from, to } as far as they are known

  const key = (text) => plain(text.trim())
  const find = async (text) => picked.get(key(text)) ?? (key(text).length > 1 ? (await searchAirports(text))[0] : null) ?? null
  const number = () => (NUMBER.test(box.value.trim()) ? box.value.toUpperCase().replace(/\s/g, '') : null)

  function close() {
    options = []
    list.hidden = true
    list.replaceChildren()
    box.setAttribute('aria-expanded', 'false')
    box.removeAttribute('aria-activedescendant')
  }

  function mark(index) {
    active = index
    ;[...list.children].forEach((item, i) => item.setAttribute('aria-selected', String(i === index)))
    box.setAttribute('aria-activedescendant', list.children[index].id)
    finish()
  }

  // The rest of the city shows in grey behind what you typed
  function finish() {
    const part = read(box.value).at(-1)
    const typed = part.text.trimStart()
    const city = options[active]?.city ?? ''
    const fits = typed && plain(city).startsWith(plain(typed)) && !picked.has(key(typed))
    const rest = fits ? city.slice(typed.length) : ''
    ghost.replaceChildren(Object.assign(document.createElement('span'), { textContent: box.value }), rest || (box.value ? '\u200B' : box.placeholder))
  }

  async function update() {
    const turn = ++latest
    box.setCustomValidity('')
    const parts = read(box.value)
    const last = parts.at(-1)
    const known = await Promise.all(parts.map((part) => find(part.text))).catch(() => [])
    const typing = !number() && last.text.trim() && !picked.has(key(last.text))
    const found = typing ? await searchAirports(last.text).catch(() => []) : []
    if (turn !== latest) return
    ends = Object.fromEntries(parts.map((part, i) => [part.role, known[i]]))
    button.hidden = !number() && !(ends.from && ends.to)
    if (!found.length || document.activeElement !== box) { close(); return finish() }
    options = found.slice(0, 5)
    list.replaceChildren(...options.map((a, i) => {
      const item = document.createElement('li')
      item.id = `city-${i}`
      item.role = 'option'
      const [city, name, code] = ['span', 'small', 'b'].map((tag) => document.createElement(tag))
      city.textContent = a.city
      name.textContent = plain(a.name).includes(plain(a.city)) ? `${a.name}, ${a.country}` : `${a.name}, ${a.city}, ${a.country}`
      code.textContent = a.code
      item.append(city, code, name)
      item.addEventListener('pointerdown', (event) => event.preventDefault()) // keep the focus in the box
      item.addEventListener('click', () => take(a))
      return item
    }))
    list.hidden = false
    box.setAttribute('aria-expanded', 'true')
    mark(0)
  }

  /** Writes the city out, and the word that leads to the other one */
  function take(airport) {
    const parts = read(box.value)
    const last = parts.at(-1)
    picked.set(key(airport.city), airport)
    box.value = box.value.slice(0, last.start) + airport.city + (parts.length > 1 ? '' : last.role === 'to' ? ' from ' : ' to ')
    box.focus()
    box.setSelectionRange(box.value.length, box.value.length)
    close()
    update()
  }

  async function send() {
    if (number()) return onNumber(number())
    await update()
    const { from, to } = ends
    const problem = !box.value.trim() ? 'Type the city you are flying to' : !to ? 'Which city are you flying to?' : !from ? 'And which city are you flying from?' : from.code === to.code ? 'Pick two different cities' : ''
    box.setCustomValidity(problem)
    if (problem) return box.reportValidity()
    close()
    onRoute(from, to)
  }

  box.addEventListener('focus', () => { loadAirports().catch(() => {}); update() })
  box.addEventListener('blur', () => { latest++; close(); finish() })
  box.addEventListener('input', () => {
    if (box.value.includes('\n')) box.value = box.value.replace(/\s*\n\s*/g, ' ')
    finish()
    update()
  })
  box.addEventListener('keydown', (event) => {
    if (event.isComposing) return
    const open = !list.hidden
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key]
    const atEnd = box.selectionStart === box.value.length
    if (open && step) { mark((active + step + options.length) % options.length); event.preventDefault() }
    else if (open && ((event.key === 'Tab' && !event.shiftKey) || (event.key === 'ArrowRight' && atEnd) || event.key === 'Enter')) { take(options[active]); event.preventDefault() }
    else if (open && event.key === 'Escape') { close(); event.preventDefault() }
    else if (event.key === 'Enter') { event.preventDefault(); send() }
  })
  form.addEventListener('submit', (event) => { event.preventDefault(); send() })

  finish()
  return {
    /** Fills in both cities */
    set(from, to) {
      picked.set(key(from.city), from)
      picked.set(key(to.city), to)
      box.value = `${to.city} from ${from.city}`
      update()
    },
    clear() { box.value = ''; update() },
  }
}

// The airport search box: type a city, an airport or its code, and pick from the list
let airports
const load = () => (airports ??= fetch(new URL('../data/airports.json', import.meta.url)).then((r) => {
  if (!r.ok) throw new Error('The airports did not load')
  return r.json()
}).then((rows) => {
  const countries = new Intl.DisplayNames(['en'], { type: 'region' })
  return rows.map(([code, city, name, country, lon, lat, icao]) => {
    const town = city.replace(/\s*[(,].*$/, '') || name
    return { code, icao, city: town, name, country: countries.of(country) ?? country, coord: [lon, lat], find: plain(`${town} ${city} ${name}`) }
  })
}).catch((error) => { airports = null; throw error }))

// Busy airports come first when several fit
const BUSY = 'ATL DXB DFW LHR HND DEN IST LAX ORD CDG DEL JFK AMS FRA MAD SIN ICN BKK MIA LAS PHX SEA MCO CLT EWR SFO BCN YYZ LGW MUC FCO SYD MEL HKG DOH BOM GRU MEX KUL MNL CGK SAW LIS DUB ZRH GVA VIE CPH OSL ARN HEL BRU ATH MXP BLR BEY AMM CAI JNB CPT NBO ADD NRT KIX TPE PEK PKX PVG CAN SZX BOS IAD PHL SAN DTW MSP SLC BWI AUH JED RUH TLV YVR YUL EZE SCL BOG LIM AKL BNE PER MAN EDI STN ORY NCE LYS DUS HAM BER PRG WAW BUD OTP SOF ZAG KEF PMI AGP OPO VCE NAP BLQ HYD MAA CCU LHE KHI ISB DAC CMB KTM HAN SGN DPS CMN TUN ALG LOS ACC DSS HNL AUS PDX DCA LGA MDW BNA'.split(' ')
const rank = new Map(BUSY.map((code, i) => [code, i]))
const plain = (text) => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/ı/g, 'i')

export async function airport(code) {
  return (await load()).find((a) => a.code === code?.toUpperCase()) ?? null
}

async function search(text) {
  const query = plain(text.trim())
  if (!query) return []
  const score = (a) => {
    const place = rank.has(a.code) ? 100 - rank.get(a.code) / 2 : 0
    if (a.code.toLowerCase() === query) return 1000
    if (a.find.startsWith(query)) return 200 + place
    if (a.find.includes(' ' + query)) return 100 + place
    return 0
  }
  return (await load()).map((a) => [score(a), a]).filter(([s]) => s).sort((x, y) => y[0] - x[0]).slice(0, 6).map(([, a]) => a)
}

/** Turns an input and the list after it into a picker. Returns { get value, set }. */
export function airportPicker(input) {
  const list = input.parentElement.querySelector('[role=listbox]')
  let picked = null
  let options = []
  let active = -1
  let latest = 0

  const show = (a) => `${a.city} (${a.code})`
  const close = () => { list.hidden = true; active = -1; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant') }

  // The large code and the city lie over the box until you type again
  const card = input.parentElement.querySelector('.picked')
  function set(a) {
    picked = a
    input.value = a ? show(a) : ''
    input.classList.toggle('filled', Boolean(a))
    card.firstElementChild.textContent = a?.code ?? ''
    card.lastElementChild.textContent = a?.city ?? ''
    input.setCustomValidity('')
    close()
  }

  function mark(index) {
    active = index
    ;[...list.children].forEach((item, i) => item.setAttribute('aria-selected', String(i === index)))
    if (index >= 0) input.setAttribute('aria-activedescendant', list.children[index].id)
  }

  async function open() {
    const turn = ++latest
    let found
    try { found = await search(input.value) } catch { found = [] }
    if (turn !== latest || document.activeElement !== input) return
    options = found
    list.replaceChildren(...found.map((a, i) => {
      const item = document.createElement('li')
      item.id = `${list.id}-${i}`
      item.role = 'option'
      const code = document.createElement('b')
      code.textContent = a.code
      const city = document.createElement('span')
      city.textContent = `${a.city}, ${a.country}`
      const name = document.createElement('small')
      name.textContent = a.name
      item.append(code, city, name)
      item.addEventListener('pointerdown', (event) => event.preventDefault()) // keep the focus in the box
      item.addEventListener('click', () => set(a))
      return item
    }))
    if (!found.length) return close()
    list.hidden = false
    input.setAttribute('aria-expanded', 'true')
    mark(0)
  }

  input.addEventListener('focus', () => { load().catch(() => {}); input.select() })
  input.addEventListener('input', () => { picked = null; input.classList.remove('filled'); input.setCustomValidity(''); open() })
  input.addEventListener('blur', () => {
    latest++
    if (!picked && !list.hidden && options.length) set(options[Math.max(0, active)])
    close()
  })
  input.addEventListener('keydown', (event) => {
    if (list.hidden) return
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key]
    if (step) { mark((active + step + options.length) % options.length); event.preventDefault() }
    if (event.key === 'Enter') { set(options[active]); event.preventDefault() }
    if (event.key === 'Escape') { close(); event.preventDefault() }
  })

  return { get value() { return picked }, set, input }
}

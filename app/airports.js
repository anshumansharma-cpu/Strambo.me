// Finds airports by city, name or code
// Airports whose own town is not the city people fly to
const CITY = { NRT: 'Tokyo', MXP: 'Milan', KUL: 'Kuala Lumpur', IAD: 'Washington', SAW: 'Istanbul', TPE: 'Taipei', BSL: 'Basel', LTN: 'London', PTY: 'Panama City' }
const ALSO = { EWR: 'New York', BWI: 'Washington', OAK: 'San Francisco' } // found by these names too

let airports
export const loadAirports = () => (airports ??= fetch(new URL('../data/airports.json', import.meta.url)).then((r) => {
  if (!r.ok) throw new Error('The airports did not load')
  return r.json()
}).then((rows) => {
  const countries = new Intl.DisplayNames(['en'], { type: 'region' })
  return rows.map(([code, city, name, country, lon, lat, icao]) => {
    const town = CITY[code] ?? (city.replace(/\s*[(,].*$/, '') || name)
    return { code, icao, city: town, name, country: countries.of(country) ?? country, coord: [lon, lat], find: plain(`${town} ${city} ${name} ${ALSO[code] ?? ''}`) }
  })
}).catch((error) => { airports = null; throw error }))

// Busy airports come first when several fit
const BUSY = 'ATL DXB DFW LHR HND DEN IST LAX ORD CDG DEL JFK AMS FRA MAD SIN ICN BKK MIA LAS PHX SEA MCO CLT EWR SFO BCN YYZ LGW MUC FCO SYD MEL HKG DOH BOM GRU MEX KUL MNL CGK SAW LIS DUB ZRH GVA VIE CPH OSL ARN HEL BRU ATH MXP BLR BEY AMM CAI JNB CPT NBO ADD NRT KIX TPE PEK PKX PVG CAN SZX BOS IAD PHL SAN DTW MSP SLC BWI AUH JED RUH TLV YVR YUL EZE SCL BOG LIM AKL BNE PER MAN EDI STN ORY NCE LYS DUS HAM BER PRG WAW BUD OTP SOF ZAG KEF PMI AGP OPO VCE NAP BLQ HYD MAA CCU LHE KHI ISB DAC CMB KTM HAN SGN DPS CMN TUN ALG LOS ACC DSS HNL AUS PDX DCA LGA MDW BNA'.split(' ')
const rank = new Map(BUSY.map((code, i) => [code, i]))
export const plain = (text) => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/ı/g, 'i')

export async function airport(code) {
  return (await loadAirports()).find((a) => a.code === code?.toUpperCase()) ?? null
}

/** The best few airports for what was typed so far */
export async function searchAirports(text) {
  const query = plain(text.trim())
  if (!query) return []
  const score = (a) => {
    const place = rank.has(a.code) ? 100 - rank.get(a.code) / 2 : 0
    if (a.code.toLowerCase() === query) return 1000
    if (a.find.startsWith(query) || (query.length > 3 && a.find.replaceAll(' ', '').startsWith(query.replaceAll(' ', '')))) return 200 + place
    if (a.find.includes(' ' + query)) return 100 + place
    return 0
  }
  return (await loadAirports()).map((a) => [score(a), a]).filter(([s]) => s).sort((x, y) => y[0] - x[0]).slice(0, 6).map(([, a]) => a)
}

// The whole flight as a PDF: the route, and a chapter for every place with its long story, photos and sources
import { jsPDF } from '../vendor/jspdf.js'
import { geoAzimuthalEquidistant, geoPath, feature, mesh } from '../vendor/geo-map.js'
import { tripLine, cumulativeKm, pointAtKm } from './geo.js'
import { article, articleLink, shorten } from './article.js'

const WORDS = 1500 // about how much of each story goes in
const PHOTOS = 2 // from inside each article, next to the large one

const [WIDTH, HEIGHT] = [420, 595] // A5 in points, which reads well on a phone and prints two to a sheet
const EDGE = 44
const TOP = 48
const FOOT = HEIGHT - 52
const LINE = WIDTH - 2 * EDGE
const SIGN = 430 / 600 // the shape of the drawing on the cover
const MAP = 0.8 // and of the route map, which runs from side to side
// The colors of the site in light mode. Only the cover is dark, so that the rest prints well.
const [INK, CREAM, SAND, QUIET, PURPLE] = ['#0C0E18', '#F2ECE0', '#E5DBC5', '#625E5C', '#6B5BD6']
const DIM = '#A8A39B' // the small lines on the cover

/* Words the fonts can show */
const FONT_HAS = /[^\n\x20-\x7e\xa0-\u024f\u1e00-\u1eff\u2010-\u2015\u2018-\u201e\u2020-\u2022\u2026\u2032\u2033\u2044\u20ac\u2212]/g
const SAME = { '→': '-', '×': '×', 'ʻ': '‘', 'ʼ': '’', 'ʿ': '‘', 'ʾ': '’', '\u2009': ' ', '\u202f': ' ', '\u200a': ' ', '\ufeff': '', '\u200b': '' }
const plain = (text) => String(text ?? '').normalize('NFC')
  .replace(/[→ʻʼʿʾ\u2009\u202f\u200a\ufeff\u200b]/g, (c) => SAME[c])
  .replace(/[₀-₉]/g, (c) => c.charCodeAt(0) - 0x2080).replace(FONT_HAS, '')
  // What is left of names in other alphabets
  .replace(/\(\s*[,;:\s]*\)/g, '').replace(/\(\s*[,;:]\s*/g, '(').replace(/\s*[,;:]\s*\)/g, ')').replace(/ {2,}/g, ' ').replace(/ ([,.;)])/g, '$1').trim()
const wordsOf = (parts) => plain(parts.map((part) => (typeof part === 'string' ? part : part[0])).join(''))

async function base64(address) {
  const response = await fetch(new URL(address, import.meta.url))
  if (!response.ok) throw new Error(`${address} did not load`)
  const bytes = new Uint8Array(await response.arrayBuffer())
  let text = ''
  for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768))
  return btoa(text)
}

function canvasOf(width, height) {
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(width), height: Math.round(height) })
  return [canvas, canvas.getContext('2d')]
}

async function photo(src, widest = 1000) {
  if (!src) return null
  try {
    const response = await fetch(src, { mode: 'cors', signal: AbortSignal.timeout(15000) })
    if (!response.ok) return null
    const image = await createImageBitmap(await response.blob())
    const scale = Math.min(1, widest / image.width)
    const [canvas, ctx] = canvasOf(image.width * scale, image.height * scale)
    ctx.fillStyle = '#FFF'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    image.close()
    return { data: canvas.toDataURL('image/jpeg', 0.8), ratio: canvas.height / canvas.width, src }
  } catch { return null }
}

// The name of the file on Wikipedia, out of the address of one of its sizes
function fileOf(src) {
  const name = src.match(/\/(?:thumb\/)?\w\/\w\w\/([^/?]+)/)?.[1]
  return name && decodeURIComponent(name).replaceAll('_', ' ')
}

/** Who made each photo and under which license: a Map from file name to { by, license } */
async function creditsFor(files) {
  const credits = new Map()
  for (let i = 0; i < files.length; i += 40) {
    const query = new URLSearchParams({
      action: 'query', format: 'json', formatversion: '2', origin: '*', prop: 'imageinfo', iiprop: 'extmetadata',
      iiextmetadatafilter: 'Artist|LicenseShortName', titles: files.slice(i, i + 40).map((file) => `File:${file}`).join('|'),
    })
    try {
      const response = await fetch(`https://en.wikipedia.org/w/api.php?${query}`, { signal: AbortSignal.timeout(15000) })
      const { query: result } = await response.json()
      for (const { title, imageinfo } of result.pages) {
        const about = imageinfo?.[0]?.extmetadata ?? {}
        const by = new DOMParser().parseFromString(about.Artist?.value ?? '', 'text/html').body.textContent.replace(/\s+/g, ' ').trim()
        credits.set(title.replace(/^File:/, ''), { by: by.slice(0, 80), license: about.LicenseShortName?.value ?? '' })
      }
    } catch { /* the file name and the link still stand in the credits */ }
  }
  return credits
}

/* The stamps on their purple squares, as pictures */
async function stampMaker() {
  const sheet = new DOMParser().parseFromString(await (await fetch(new URL('../data/doodles.svg', import.meta.url))).text(), 'image/svg+xml')
  const made = new Map()
  return (name) => {
    if (!made.has(name)) made.set(name, draw([...sheet.querySelectorAll(`#${name} > g`)].map((drawing) => drawing.outerHTML).join('')))
    return made.get(name)
  }
  async function draw(doodle) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="180" height="180" viewBox="-8 -8 64 64" color="#fff"><rect x="-8" y="-8" width="64" height="64" fill="${PURPLE}"/>${doodle}</svg>`
    const image = new Image()
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
    await image.decode()
    const [canvas, ctx] = canvasOf(180, 180)
    ctx.drawImage(image, 0, 0)
    return canvas.toDataURL('image/png')
  }
}

/* The drawing under the question on the first screen, for the foot of the cover */
async function signPicture() {
  const sign = document.querySelector('.sign').cloneNode(true)
  sign.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  sign.setAttribute('width', 1680)
  sign.setAttribute('height', 1680 * SIGN)
  const paint = (selector, looks) => { for (const shape of sign.querySelectorAll(selector)) for (const [key, value] of Object.entries(looks)) shape.setAttribute(key, value) }
  paint('.beam, .name', { fill: PURPLE })
  paint('.flyer', { fill: CREAM })
  paint('.castle', { fill: CREAM, 'fill-rule': 'evenodd' })
  paint('.gap', { fill: 'none', stroke: INK, 'stroke-width': 22, 'stroke-linejoin': 'round' })
  const image = new Image()
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(sign))}`
  await image.decode()
  const [canvas, ctx] = canvasOf(1680, 1680 * SIGN)
  ctx.fillStyle = INK
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/png')
}

/** The route with a number for each place, `ratio` times as high as it is wide */
async function routeMap(trip, ratio) {
  const topology = await (await fetch(new URL('../data/countries.json', import.meta.url))).json()
  const line = tripLine({ from: trip.from.coord, to: trip.to.coord, path: trip.path })
  const cum = cumulativeKm(line)
  const [width, height] = [1400, Math.round(1400 * ratio)]
  const [canvas, ctx] = canvasOf(width, height)
  const [lon, lat] = pointAtKm(line, cum.at(-1) / 2, cum)
  const route = { type: 'LineString', coordinates: line }
  const projection = geoAzimuthalEquidistant().rotate([-lon, -lat]).clipAngle(130)
    .fitExtent([[110, 110], [width - 110, height - 110]], route).clipExtent([[-10, -10], [width + 10, height + 10]])
  const path = geoPath(projection, ctx)
  const draw = (shape, { fill, stroke, size }) => {
    ctx.beginPath()
    path(shape)
    if (fill) { ctx.fillStyle = fill; ctx.fill() }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = size; ctx.stroke() }
  }
  ctx.fillStyle = '#F7F2E7'
  ctx.fillRect(0, 0, width, height)
  draw(feature(topology, topology.objects.countries), { fill: SAND })
  draw(mesh(topology, topology.objects.countries, (a, b) => a !== b), { stroke: '#C6BAA0', size: 2 })
  ctx.lineCap = ctx.lineJoin = 'round'
  draw(route, { stroke: PURPLE, size: 7 })
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const dot = ([x, y], r, color) => {
    ctx.beginPath()
    ctx.arc(x, y, r, 0, 7)
    ctx.fillStyle = color
    ctx.fill()
    ctx.strokeStyle = '#FFF'
    ctx.lineWidth = 3
    ctx.stroke()
  }
  const print = (text, x, y, font, color) => {
    ctx.font = font
    ctx.lineWidth = 8
    ctx.strokeStyle = SAND
    if (color === INK) ctx.strokeText(text, x, y)
    ctx.fillStyle = color
    ctx.fillText(text, x, y)
  }
  trip.places.forEach((place, i) => {
    const at = projection(place.coord)
    dot(at, 19, PURPLE)
    print(i + 1, at[0], at[1] + 1, '600 22px Newsreader, serif', '#FFF')
  })
  for (const [airport, end] of [[trip.from, line[0]], ...(trip.stop ? [[trip.stop.airport, trip.stop.airport.coord]] : []), [trip.to, line.at(-1)]]) {
    const [x, y] = projection(end)
    dot([x, y], 11, INK)
    const half = airport.city.length * 9.5
    print(airport.city, Math.max(half + 20, Math.min(width - half - 20, x)), y + (y > height / 2 ? 52 : -52), '34px Newsreader, serif', INK)
  }
  return canvas.toDataURL('image/jpeg', 0.88)
}

/**
 * Makes the file. `facts` are the lines under the title, `whenOf(place)` and `whereOf(place)` say when and
 * where you pass it. Calls onStep(done, total, what) as it goes. Returns { blob, name, missing }.
 */
export async function makePdf(trip, { facts, whenOf, whereOf, onStep = () => {} }) {
  const total = trip.places.length
  const [serif, stamp, sign, map] = await Promise.all([base64('../fonts/Newsreader.ttf'), stampMaker(), signPicture(), document.fonts.ready.then(() => routeMap(trip, MAP))])

  // The stories and their photos, a few at a time
  let done = 0
  const chapters = []
  const waiting = trip.places.map((place, i) => [place, i])
  const next = async () => {
    for (let job; (job = waiting.shift());) {
      const [place, i] = job
      const page = await article(place.title, { keep: true }).catch(() => null)
      const blocks = page ? shorten(page.blocks, WORDS)
        : (place.long || place.teaser || '').split(/\n+/).filter(Boolean).map((text) => ({ type: 'p', parts: [text] }))
      let room = PHOTOS
      const first = await photo(place.photo ?? page?.lead?.src)
      for (const block of blocks) {
        if (block.type !== 'photo') continue
        if (room && (!first || fileOf(block.src) !== fileOf(first.src))) block.picture = await photo(block.src, 800)
        if (block.picture) room--
      }
      chapters[i] = { place, blocks, first, whole: Boolean(page) }
      onStep(++done, total)
    }
  }
  await Promise.all([next(), next(), next()])

  const pictures = chapters.flatMap(({ place, first, blocks }) => [first, ...blocks.map((block) => block.picture)].filter(Boolean).map(({ src }) => ({ place, file: fileOf(src) }))).filter(({ file }) => file)
  const credits = await creditsFor([...new Set(pictures.map(({ file }) => file))])

  const doc = new jsPDF({ unit: 'pt', format: [WIDTH, HEIGHT], compress: true })
  doc.addFileToVFS('Newsreader.ttf', serif)
  doc.addFont('Newsreader.ttf', 'Newsreader', 'normal')
  doc.setFont('Newsreader', 'normal')
  const title = plain(`${trip.from.city} to ${trip.to.city}`)
  doc.setProperties({ title: `${title}, seen from above`, subject: 'The places below your flight', creator: 'strambo.me' })

  let y = TOP
  let running = '' // the name at the foot of the page
  const ground = (color) => { doc.setFillColor(color); doc.rect(0, 0, WIDTH, HEIGHT, 'F') }
  const page = () => { doc.addPage(); ground(CREAM); y = TOP }
  const room = (height) => { if (y + height > FOOT) page() }
  /** Writes text and moves down. `lead` is the distance between lines. */
  const write = (text, { size = 11, lead = size * 1.4, color = INK, x = EDGE, width = LINE - (x - EDGE), after = 0, link, keep = 1 } = {}) => {
    const words = plain(text)
    if (!words) return
    const style = () => { doc.setFontSize(size); doc.setTextColor(color) }
    style()
    const lines = doc.splitTextToSize(words, width)
    lines.forEach((line, i) => {
      // Never one line alone at the foot of a page
      const needed = i === 0 ? Math.min(lines.length, keep + 1) : 1
      if (y + needed * lead > FOOT + 2) { page(); style() }
      if (link) doc.textWithLink(line, x, y + size, { url: link })
      else doc.text(line, x, y + size)
      y += lead
    })
    y += after
  }
  const place = (picture, most, after = 0) => {
    const width = Math.min(LINE, most / picture.ratio)
    room(width * picture.ratio + after)
    doc.addImage(picture.data, 'JPEG', EDGE, y, width, width * picture.ratio, undefined, 'FAST')
    y += width * picture.ratio
  }

  /* Cover: dark, with the drawing from side to side at its foot */
  ground(INK)
  doc.addImage(sign, 'PNG', 0, HEIGHT - WIDTH * SIGN, WIDTH, WIDTH * SIGN, undefined, 'FAST')
  y = 50
  const large = title.length > 34 ? 34 : 44
  write(title, { size: large, lead: large * 1.02, color: CREAM, after: 14 })
  for (const fact of facts) write(fact, { size: 11.5, color: DIM })

  /* The route */
  page()
  doc.addImage(map, 'JPEG', 0, 0, WIDTH, WIDTH * MAP, undefined, 'FAST')
  y = WIDTH * MAP + 24
  write('Every flight passes over something remarkable', { size: 25, lead: 27, after: 8 })
  write('These are the places below this one, in the order you pass them. The times count from take-off, and left and right are as you face forward.', { size: 12 })

  /* Contents: the pages are left free and filled in at the end */
  const ROW = 21
  const perPage = Math.floor((FOOT - TOP - 40) / ROW)
  const contents = []
  for (let i = 0; i < total; i += perPage) { page(); contents.push(doc.getNumberOfPages()) }

  /* One chapter for each place */
  const starts = []
  const feet = [] // the chapter each page belongs to
  for (const [i, chapter] of chapters.entries()) {
    const { place: spot, blocks, first } = chapter
    page()
    const start = doc.getNumberOfPages()
    starts.push(start)
    doc.outline.add(null, `${i + 1}. ${plain(spot.name)}`, { pageNumber: start })
    running = plain(spot.name)
    doc.addImage(await stamp(spot.stamp), 'PNG', EDGE, y, 40, 40, spot.stamp, 'FAST')
    doc.setFontSize(10.5)
    doc.setTextColor(QUIET)
    doc.text(plain(`${i + 1} of ${total}`), EDGE + 52, y + 16)
    doc.text(plain(`${whenOf(spot)} · ${whereOf(spot)}`), EDGE + 52, y + 31)
    y += 54
    write(spot.name, { size: 30, lead: 31, after: 4 })
    write(spot.about || spot.kind, { size: 11, color: QUIET })
    const [lon, lat] = spot.coord
    write(`${Math.round(spot.at).toLocaleString('en')} km along the route · ${Math.abs(lat).toFixed(3)}° ${lat < 0 ? 'S' : 'N'}, ${Math.abs(lon).toFixed(3)}° ${lon < 0 ? 'W' : 'E'}`, { size: 10, color: QUIET, after: 10 })
    if (spot.fact) write(spot.fact, { size: 14, lead: 18.5, color: PURPLE, after: 12 })
    if (first) { place(first, 230); y += 14 }

    for (const block of blocks) {
      if (block.type === 'photo') {
        if (!block.picture) continue
        y += 4
        place(block.picture, 200, 26)
        y += 5
        write(wordsOf(block.parts), { size: 9.5, color: QUIET, after: 12, keep: 0 })
      } else if (block.type === 'h2' || block.type === 'h3') {
        const size = block.type === 'h2' ? 16 : 12.5
        room(size * 4)
        y += y > TOP ? 8 : 0
        write(block.text, { size, lead: size * 1.3, color: block.type === 'h2' ? PURPLE : INK, after: 3 })
      } else if (block.type === 'li') {
        room(16)
        doc.setFillColor(PURPLE)
        doc.rect(EDGE + 1.5, y + 6, 3, 3, 'F')
        write(wordsOf(block.parts), { x: EDGE + 13, after: 3, keep: 0 })
      } else write(wordsOf(block.parts), { x: block.type === 'quote' ? EDGE + 16 : EDGE, after: 7 })
    }
    room(30)
    y += 4
    write(chapter.whole ? 'Continue reading on Wikipedia' : 'Read the whole article on Wikipedia', { size: 10, color: PURPLE, link: articleLink(spot.title) })
    for (let n = start; n <= doc.getNumberOfPages(); n++) feet[n] = running
    await new Promise((resolve) => setTimeout(resolve)) // let the page breathe
  }

  /* Where it all comes from */
  page()
  const last = doc.getNumberOfPages()
  write('Sources', { size: 30, lead: 31, after: 8 })
  write('The text is powered by Wikipedia. It comes from the articles named here, written by their contributors, and is shared under CC BY-SA 4.0. It was shortened and set again for this file, which is shared under the same license.', { after: 8 })
  write('https://creativecommons.org/licenses/by-sa/4.0/', { size: 10, color: PURPLE, link: 'https://creativecommons.org/licenses/by-sa/4.0/', after: 8 })
  write(`Places from Wikidata, country outlines from Natural Earth.${trip.path ? ' Flight data from FlightAware.' : ''}`, { after: 12 })
  if (pictures.length) write('Photos', { size: 16, color: PURPLE, after: 4 })
  for (const { place: spot, file } of pictures) {
    const credit = credits.get(file)
    write([`${spot.name}: ${file.replace(/\.\w+$/, '')}`, credit?.by, credit?.license].filter(Boolean).join(', '), { size: 9, color: QUIET, after: 2, keep: 0, link: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(file.replaceAll(' ', '_'))}` })
  }
  for (let n = last; n <= doc.getNumberOfPages(); n++) feet[n] = 'Sources'

  /* Now the page numbers are known */
  trip.places.forEach((spot, i) => {
    doc.setPage(contents[Math.floor(i / perPage)])
    const row = i % perPage
    if (row === 0) {
      doc.setFontSize(30)
      doc.setTextColor(INK)
      doc.text(i ? 'The places, continued' : 'The places', EDGE, TOP + 24)
    }
    const at = TOP + 58 + row * ROW
    doc.setFontSize(10)
    doc.setTextColor(QUIET)
    doc.text(String(i + 1), EDGE + 12, at, { align: 'right' })
    doc.text(plain(whenOf(spot)), EDGE + LINE - 34, at, { align: 'right' })
    doc.text(String(starts[i]), EDGE + LINE, at, { align: 'right' })
    doc.setFontSize(13)
    doc.setTextColor(INK)
    const [name, more] = doc.splitTextToSize(plain(spot.name), LINE - 150)
    doc.text(more ? `${name}…` : name, EDGE + 22, at)
    doc.link(EDGE, at - 13, LINE, ROW, { pageNumber: starts[i] })
  })
  for (let n = 2; n <= doc.getNumberOfPages(); n++) {
    doc.setPage(n)
    doc.setFontSize(9)
    doc.setTextColor(QUIET)
    doc.text(feet[n] ?? title, EDGE, HEIGHT - 28)
    doc.text(String(n), WIDTH - EDGE, HEIGHT - 28, { align: 'right' })
  }

  return {
    blob: doc.output('blob'),
    name: `Strambo ${title.normalize('NFD').replace(/[^ -~]/g, '')}.pdf`,
    pages: doc.getNumberOfPages(),
    missing: chapters.filter((chapter) => !chapter.whole).length,
  }
}

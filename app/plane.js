// Low poly airliners for the close-up maps: the shape follows the aircraft, the paint follows the airline.
// Lengths are in metres. x points forward from the nose tip (so the plane lies at x < 0), y to the right, z up.

/* length, span, body (width of the fuselage), fin (height above it), sweep (degrees), engines on each side,
   nacelle (width), tip: 'raked', 'blend' (curves up), 'split' (up and down), 'fence' or 'plain' */
const wide = { sweep: 33, engines: 1, tip: 'blend' }
const narrow = { sweep: 27, engines: 1, tip: 'blend' }
const TYPES = {
  A19N: { ...narrow, length: 33.8, span: 35.8, body: 3.95, fin: 6, nacelle: 2.6 },
  A20N: { ...narrow, length: 37.6, span: 35.8, body: 3.95, fin: 6, nacelle: 2.6 },
  A21N: { ...narrow, length: 44.5, span: 35.8, body: 3.95, fin: 6, nacelle: 2.6 },
  A320: { ...narrow, length: 37.6, span: 35.8, body: 3.95, fin: 6, nacelle: 2.3 },
  A321: { ...narrow, length: 44.5, span: 35.8, body: 3.95, fin: 6, nacelle: 2.3 },
  B738: { ...narrow, length: 39.5, span: 35.8, body: 3.76, fin: 7, nacelle: 2.1 },
  B38M: { ...narrow, length: 39.5, span: 35.9, body: 3.76, fin: 7, nacelle: 2.4, tip: 'split' },
  B39M: { ...narrow, length: 42.2, span: 35.9, body: 3.76, fin: 7, nacelle: 2.4, tip: 'split' },
  B752: { ...narrow, length: 47.3, span: 38, body: 3.76, fin: 7.6, nacelle: 2.7 },
  B763: { ...wide, length: 54.9, span: 47.6, body: 5.03, fin: 8.6, nacelle: 3 },
  A332: { ...wide, length: 58.8, span: 60.3, body: 5.64, fin: 9.2, nacelle: 3.2 },
  A333: { ...wide, length: 63.7, span: 60.3, body: 5.64, fin: 8.6, nacelle: 3.2 },
  A338: { ...wide, length: 58.8, span: 64, body: 5.64, fin: 9.2, nacelle: 3.6 },
  A339: { ...wide, length: 63.7, span: 64, body: 5.64, fin: 8.6, nacelle: 3.6 },
  A359: { ...wide, length: 66.8, span: 64.8, body: 5.96, fin: 9.2, nacelle: 3.9 },
  A35K: { ...wide, length: 73.8, span: 64.8, body: 5.96, fin: 9.2, nacelle: 3.9 },
  A388: { ...wide, length: 72.7, span: 79.8, body: 7.5, fin: 13.6, nacelle: 3.7, engines: 2, tip: 'fence' },
  B744: { ...wide, sweep: 39, length: 70.7, span: 64.4, body: 6.5, fin: 10, nacelle: 2.8, engines: 2 },
  B772: { ...wide, length: 63.7, span: 60.9, body: 6.2, fin: 9.6, nacelle: 3.9, tip: 'plain' },
  B77L: { ...wide, length: 63.7, span: 64.8, body: 6.2, fin: 9.6, nacelle: 4.1, tip: 'raked' },
  B77W: { ...wide, length: 73.9, span: 64.8, body: 6.2, fin: 9.6, nacelle: 4.1, tip: 'raked' },
  B773: { ...wide, length: 73.9, span: 60.9, body: 6.2, fin: 9.6, nacelle: 3.9, tip: 'plain' },
  B788: { ...wide, length: 56.7, span: 60.1, body: 5.8, fin: 8.8, nacelle: 3.7, tip: 'raked' },
  B789: { ...wide, length: 62.8, span: 60.1, body: 5.8, fin: 8.8, nacelle: 3.7, tip: 'raked' },
  B78X: { ...wide, length: 68.3, span: 60.1, body: 5.8, fin: 8.8, nacelle: 3.7, tip: 'raked' },
}
export const typeOf = (code) => TYPES[code] ?? TYPES.B77W

/* The paint sheet: the fuselage unrolled on the upper half, the fin at the lower left, and a few plain colors.
   Measured on a sheet 2048 wide; the small maps use one half that size. */
const [SHEET, BODY] = [2048, 512]
const FIN = { x: 0, y: 536, width: 512, height: 480 } // a gap keeps its colors off the fuselage
const PLAIN = ['wing', 'engine', 'tip', 'dark', 'metal', 'tailplane']
const plainAt = (name) => [(560 + PLAIN.indexOf(name) * 128 + 64) / SHEET, (536 + 64) / 1024]

/* Each livery is our own simple drawing of the airline's colors, not a copy of its artwork */
const LIVERIES = {
  AI: { title: ['AIR INDIA', '#C8102E', '800'], belly: '#B5122B', rear: '#4B1B3D', engine: '#B5122B', tip: '#B5122B', fin(c) {
    fill(c, '#4B1B3D')
    for (const [i, color] of ['#C8102E', '#D9A441', '#C8102E', '#D9A441'].entries()) band(c, -0.1 + i * 0.3, 0.12, color, 0.55)
  } },
  EK: { title: ['Emirates', '#B8893B', '500', 'serif', 1.25], engine: '#F4F3F0', tip: '#D71921', fin(c) {
    fill(c, '#FFFFFF')
    wave(c, 0, 0.36, '#00843D')
    wave(c, 0.68, 1.3, '#1A1A1A')
    slant(c, 0.44, '#D71921')
  } },
  SQ: { title: ['SINGAPORE AIRLINES', '#14284B', '600', 'serif', 0.72], stripe: ['#14284B', '#C99A3C'], engine: '#F4F3F0', tip: '#14284B', fin(c) {
    fill(c, '#14284B')
    bird(c, '#D6A94A')
  } },
  ME: { title: ['MEA', '#0B3B75', '800', 'sans', 1.2], swash: '#1C5FA8', engine: '#FFFFFF', tip: '#D22630', fin(c) {
    fill(c, '#FFFFFF')
    band(c, 0.02, 0.13, '#D22630', 0)
    band(c, 0.87, 0.2, '#D22630', 0)
    cedar(c, '#2E8B57')
  } },
  CM: { title: ['CopaAirlines', '#0033A0', '700'], rear: '#0033A0', engine: '#FFFFFF', tip: '#0033A0', fin(c) {
    fill(c, '#0033A0')
    globe(c, '#D9B45B')
  } },
  LA: { title: ['LATAM', '#1B0088', '800', 'sans', 1.15], engine: '#1B0088', tip: '#ED1650', rear: '#1B0088', fin(c) {
    fill(c, '#1B0088')
    slant(c, 0.3, '#ED1650')
    band(c, 0.52, 0.09, '#ED1650', 0.5)
  } },
  BA: { title: ['BRITISH AIRWAYS', '#0B2265', '600', 'serif', 0.85], belly: '#0B2265', engine: '#0B2265', tip: '#0B2265', fin(c) {
    fill(c, '#0B2265')
    wave(c, 0, 0.3, '#FFFFFF')
    wave(c, 0.3, 0.5, '#CE1126')
    wave(c, 0.5, 0.62, '#FFFFFF')
  } },
  FI: { title: ['ICELANDAIR', '#001B71', '800', 'sans', 1.1], engine: '#001B71', tip: '#001B71', rear: '#001B71', fin(c) {
    fill(c, '#001B71')
    band(c, 0.3, 0.2, '#00A3E0', 0.45)
    band(c, 0.58, 0.12, '#FFFFFF', 0.45)
  } },
  TK: { title: ['TURKISH AIRLINES', '#23364F', '700', 'sans', 0.85], engine: '#F4F3F0', tip: '#C8102E', rear: '#C8102E', fin(c) {
    fill(c, '#C8102E')
    c.fillStyle = '#FFFFFF'
    c.beginPath()
    c.arc(300, 250, 118, 0, 7)
    c.fill()
    c.save()
    c.translate(300, 250)
    c.scale(0.62, 0.62)
    c.translate(-300, -250)
    bird(c, '#C8102E')
    c.restore()
  } },
}
const HOUSE = { title: ['', '#2F5FC4', '600'], belly: '#2F5FC4', rear: '#2F5FC4', engine: '#2F5FC4', tip: '#2F5FC4', fin(c) { fill(c, '#2F5FC4') } }

/* Shapes on the fin, which is drawn 512 by 512 with its leading edge on the left */
function fill(c, color) { c.fillStyle = color; c.fillRect(0, 0, 512, 512) }
function band(c, from, size, color, lean) { // across the fin, `lean` makes it climb
  c.fillStyle = color
  c.beginPath()
  const [y, h, rise] = [from * 512, size * 512, lean * 512]
  c.moveTo(0, y + rise / 2); c.lineTo(512, y - rise / 2); c.lineTo(512, y + h - rise / 2); c.lineTo(0, y + h + rise / 2)
  c.fill()
}
function slant(c, width, color) { // along the leading edge
  c.fillStyle = color
  c.beginPath()
  c.moveTo(0, 0); c.lineTo(300 + width * 300, 0); c.quadraticCurveTo(200 + width * 260, 300, width * 380, 512); c.lineTo(0, 512)
  c.fill()
}
function wave(c, from, to, color) {
  c.fillStyle = color
  c.beginPath()
  const line = (at, back) => {
    const y = at * 512
    if (back) { c.lineTo(512, y - 40); c.bezierCurveTo(360, y - 90, 200, y + 90, 0, y + 30) } else { c.moveTo(0, y + 30); c.bezierCurveTo(200, y + 90, 360, y - 90, 512, y - 40) }
  }
  line(from, false)
  line(to, true)
  c.fill()
}
function bird(c, color) {
  c.fillStyle = color
  c.beginPath()
  c.moveTo(150, 400); c.quadraticCurveTo(250, 250, 440, 90); c.quadraticCurveTo(410, 220, 330, 290); c.lineTo(450, 260)
  c.quadraticCurveTo(380, 350, 270, 350); c.quadraticCurveTo(210, 370, 150, 400)
  c.fill()
}
function cedar(c, color) {
  c.fillStyle = color
  for (const [y, w] of [[130, 70], [200, 120], [275, 165], [350, 200]]) {
    c.beginPath()
    c.moveTo(310, y - 45); c.lineTo(310 + w, y + 35); c.lineTo(310 - w, y + 35)
    c.fill()
  }
  c.fillRect(294, 380, 32, 50)
}
function globe(c, color) {
  c.strokeStyle = color
  c.lineWidth = 13
  for (const r of [60, 125, 175]) { c.beginPath(); c.ellipse(320, 260, r, 175, 0, 0, 7); c.stroke() }
  for (const y of [-90, 0, 90]) { const w = Math.sqrt(175 ** 2 - y * y); c.beginPath(); c.moveTo(320 - w, 260 + y); c.lineTo(320 + w, 260 + y); c.stroke() }
}

/** Paints the sheet for an airline (its two-letter code) */
export function paint(airline, type, size = SHEET) {
  const look = LIVERIES[airline] ?? HOUSE
  const canvas = Object.assign(document.createElement('canvas'), { width: size, height: size / 2 })
  const c = canvas.getContext('2d')
  c.scale(size / SHEET, size / SHEET)
  c.fillStyle = '#FAFAF8'
  c.fillRect(0, 0, SHEET, BODY * 2)

  // Both sides, each drawn as you would see it: `at` counts from the nose, 0 is the top and 256 the bottom
  for (const right of [true, false]) {
    const shape = (color, points) => {
      c.fillStyle = color
      c.beginPath()
      for (const [at, down] of points) c.lineTo(at, right ? down : BODY - down)
      c.fill()
    }
    if (look.belly) shape(look.belly, [[60, 256], [260, 212], [620, 192], [1300, 188], [1560, 150], [1760, 70], [1900, 0], [2048, 0], [2048, 256]])
    if (look.swash) shape(look.swash, [[700, 256], [1150, 200], [1500, 110], [1750, 0], [2048, 0], [2048, 256]])
    if (look.rear) shape(look.rear, [[1420, 256], [1560, 190], [1700, 90], [1800, 0], [2048, 0], [2048, 256]])
    if (look.stripe) {
      shape(look.stripe[0], [[150, 176], [1900, 176], [1900, 186], [150, 186]])
      shape(look.stripe[1], [[150, 191], [1900, 191], [1900, 197], [150, 197]])
    }
    // Windows: the cockpit wraps around the nose, the cabin runs in one line
    shape('#23262E', [[62, 0], [104, 0], [112, 62], [84, 74], [62, 40]])
    for (const row of type.body > 7 ? [112, 158] : [140]) { // the A380 has two decks
      for (let at = 250; at < 1690; at += 21) if (Math.abs(at - 700) > 24 && Math.abs(at - 1180) > 24) shape('#4A4F5C', [[at, row], [at + 10, row], [at + 10, row + 15], [at, row + 15]])
    }

    const [title, color, weight, face = 'sans', scale = 1] = look.title
    if (!title) continue
    c.save()
    if (right) { c.translate(SHEET, 0); c.scale(-1, 1) } else { c.translate(0, BODY); c.scale(1, -1) }
    // The unrolled fuselage is stretched where the plane is long, so the letters are set to come out straight
    const stretch = (SHEET / type.length) / (BODY / (Math.PI * type.body))
    c.fillStyle = color
    c.font = `${weight} ${92 * scale}px ${face === 'serif' ? 'Newsreader, Georgia, serif' : 'Nunito, "Helvetica Neue", Arial, sans-serif'}`
    c.textBaseline = 'middle'
    const width = c.measureText(title).width * stretch
    c.translate(right ? SHEET - 270 - width : 270, type.body > 7 ? 62 : 86)
    c.scale(stretch, 1)
    c.strokeStyle = color
    c.lineWidth = 3
    c.fillText(title, 0, 0)
    c.strokeText(title, 0, 0)
    c.restore()
  }

  c.save()
  c.beginPath()
  c.rect(FIN.x, FIN.y, FIN.width, FIN.height)
  c.clip()
  c.translate(FIN.x, FIN.y)
  c.scale(FIN.width / 512, FIN.height / 512)
  look.fin(c)
  c.restore()
  const plain = { wing: '#DFE1E5', engine: look.engine, tip: look.tip, dark: '#2A2C33', metal: '#B9BCC4', tailplane: '#E8E9EC' }
  PLAIN.forEach((name, i) => {
    c.fillStyle = plain[name]
    c.fillRect(560 + i * 128, 536, 128, 128)
  })
  return canvas
}

/** The shape as triangles: five numbers a corner, x y z and its place on the paint sheet */
export function shapeOf(type) {
  const { length, span, body, fin, sweep, engines, nacelle, tip } = type
  const out = []
  const R = body / 2
  const push = (point, uv) => out.push(point[0] + length * 0.47, point[1], point[2], uv[0], uv[1]) // turns about the wing
  const triangle = (a, b, c, uv) => { for (const p of [a, b, c]) push(p, typeof uv === 'function' ? uv(p) : uv) }
  const quad = (a, b, c, d, uv) => { triangle(a, b, c, uv); triangle(a, c, d, uv) }

  /* Fuselage: rings of twelve corners, [part of the length, size, height] */
  const SIDES = 12
  const rings = [[0, 0.04, -0.3], [0.012, 0.36, -0.24], [0.04, 0.7, -0.13], [0.08, 0.93, -0.03], [0.13, 1, 0], [0.4, 1, 0], [0.68, 1, 0], [0.79, 0.88, 0.11], [0.89, 0.58, 0.38], [0.965, 0.27, 0.6], [1, 0.08, 0.7]]
  const corner = ([at, size, up], i) => {
    const angle = (i / SIDES) * 2 * Math.PI
    return { p: [-at * length, Math.sin(angle) * R * size, (Math.cos(angle) * size * 1.06 + up) * R], uv: [at, (2 + (i / SIDES) * (BODY - 4)) / 1024] }
  }
  for (let n = 1; n < rings.length; n++) {
    for (let i = 0; i < SIDES; i++) {
      const [a, b, c, d] = [corner(rings[n - 1], i), corner(rings[n], i), corner(rings[n], i + 1), corner(rings[n - 1], i + 1)]
      for (const { p, uv } of [a, b, c, a, c, d]) push(p, uv)
    }
  }

  /* Wings and tailplane: slices from the root outwards, [out, leading edge, chord, height, thickness] */
  const surface = (slices, side, colors) => {
    const slice = ([y, x, chord, z, thick]) => [[x, y * side, z], [x - chord * 0.35, y * side, z + thick], [x - chord, y * side, z], [x - chord * 0.35, y * side, z - thick * 0.6]]
    for (let n = 1; n < slices.length; n++) {
      const [a, b] = [slice(slices[n - 1]), slice(slices[n])]
      const uv = plainAt(colors[n - 1])
      for (let i = 0; i < 4; i++) quad(a[i], b[i], b[(i + 1) % 4], a[(i + 1) % 4], uv)
      if (n === slices.length - 1) quad(...b, uv)
    }
  }
  const half = span / 2
  const lean = Math.tan((sweep * Math.PI) / 180)
  const root = -length * 0.335 // where the leading edge meets the middle of the body
  const chord = span * 0.215
  const rise = 0.09
  const edge = (y) => root - y * lean
  const low = -R * 0.55
  for (const side of [1, -1]) {
    const main = tip === 'raked' ? 0.9 : 0.955
    const wing = [
      [0, root, chord * 1.08, low, R * 0.28],
      [half * 0.33, edge(half * 0.33), chord * 0.62, low + half * 0.33 * rise, R * 0.17],
      [half * main, edge(half * main), chord * 0.25, low + half * main * rise, R * 0.06],
    ]
    const colors = ['wing', 'wing']
    const end = wing.at(-1)
    if (tip === 'raked') { wing.push([half, edge(half) - span * 0.035, chord * 0.05, end[3] + half * 0.022, 0.05]); colors.push('wing') }
    if (tip === 'plain') { wing.push([half, edge(half), chord * 0.2, end[3] + half * 0.005, 0.08]); colors.push('wing') }
    surface(wing, side, colors)
    if (tip === 'blend' || tip === 'split' || tip === 'fence') {
      const y = end[0]
      const flat = (up, out2, back) => { // a thin blade that stands up from the wing's end
        const [a, b] = [[end[1], y * side, end[3]], [end[1] - end[2], y * side, end[3]]]
        const [c, d] = [[end[1] - end[2] - back, (y + out2) * side, end[3] + up], [end[1] - end[2] * 0.5 - back, (y + out2) * side, end[3] + up]]
        quad(a, b, c, d, plainAt('tip'))
      }
      const tall = span * (tip === 'fence' ? 0.018 : 0.062)
      flat(tall, half * (tip === 'fence' ? 0.005 : 0.045), span * 0.025)
      if (tip !== 'blend') flat(-tall * 0.6, half * 0.03, span * 0.02)
    }
    const back = -length * 0.875
    const reach = half * 0.345
    surface([[0, back, chord * 0.42, R * 0.42, R * 0.13], [reach, back - reach * lean * 1.08, chord * 0.17, R * 0.42 + reach * 0.1, R * 0.04]], side, ['tailplane'])

    /* Engines hang ahead of the wing */
    for (let n = 0; n < engines; n++) {
      const y = half * (engines === 1 ? 0.31 : [0.34, 0.62][n])
      const r = nacelle / 2
      const front = edge(y) + nacelle * 0.95
      const z = low + y * rise - r * 1.2
      const circle = (x, size) => Array.from({ length: 10 }, (_, i) => [x, y * side + Math.sin((i * Math.PI) / 5) * r * size, z + Math.cos((i * Math.PI) / 5) * r * size])
      const parts = [[circle(front, 0.86), circle(front - r * 0.3, 1), 'metal'], [circle(front - r * 0.3, 1), circle(front - r * 2.3, 0.98), 'engine'], [circle(front - r * 2.3, 0.98), circle(front - r * 3.3, 0.62), 'engine'], [circle(front - r * 3.2, 0.5), circle(front - r * 4.1, 0.22), 'metal']]
      for (const [a, b, color] of parts) for (let i = 0; i < 10; i++) quad(a[i], b[i], b[(i + 1) % 10], a[(i + 1) % 10], plainAt(color))
      const mouth = circle(front - 0.02, 0.84)
      for (let i = 0; i < 10; i++) triangle([front - r * 0.5, y * side, z], mouth[i], mouth[(i + 1) % 10], plainAt('dark'))
      const under = low + y * rise
      for (const off of [-0.12, 0.12]) quad([front - r * 0.9, (y + off * r) * side, z + r * 0.9], [front - r * 4, (y + off * r) * side, z + r * 0.4], [front - r * 4.6, (y + off * r) * side, under], [edge(y) - 0.2, (y + off * r) * side, under + 0.1], plainAt('wing'))
    }
  }

  /* Fin: painted on both sides */
  const foot = R * 0.72
  const [lead, deep, top, small] = [-length * 0.805, chord * 0.66, fin, chord * 0.27]
  const drop = top * 0.98
  const at = ([x, , z]) => {
    const across = (lead - x) / (drop + small)
    return [(FIN.x + 4 + Math.min(1, Math.max(0, across)) * (FIN.width - 8)) / SHEET, (FIN.y + 4 + (1 - Math.min(1, Math.max(0, (z - foot) / top))) * (FIN.height - 8)) / 1024]
  }
  const thick = R * 0.09
  for (const side of [1, -1]) {
    const p = (x, y, z) => [x, y * side, z]
    const [a, b, c] = [p(lead, 0, foot), p(lead - deep * 0.4, thick, foot), p(lead - deep, 0, foot)]
    const [d, e, f] = [p(lead - drop, 0, foot + top), p(lead - drop - small * 0.4, thick * 0.5, foot + top), p(lead - drop - small, 0, foot + top)]
    quad(a, b, e, d, at)
    quad(b, c, f, e, at)
  }
  return new Float32Array(out)
}

/* Drawing it on the map */
const VERTEX = `#version 300 es
  precision highp float;
  in vec3 place;
  in vec2 sheet;
  uniform mat4 view;    // from metres around the plane to the screen
  uniform mat3 turn;    // heading, and a little roll
  uniform float height; // how high it flies
  uniform vec2 fall;    // where its shadow falls, for each metre of height
  uniform bool shadow;
  out vec2 at;
  out vec3 spot;
  void main() {
    vec3 here = turn * place + vec3(0.0, 0.0, height);
    if (shadow) here = vec3(here.xy + fall * here.z, 0.0);
    spot = here;
    at = sheet;
    gl_Position = view * vec4(here, 1.0);
    if (shadow) gl_Position.z = 0.0; // one depth, so that overlapping parts darken the ground only once
  }`
const FRAGMENT = `#version 300 es
  precision highp float;
  in vec2 at;
  in vec3 spot;
  uniform sampler2D colors;
  uniform vec3 eye;
  uniform bool shadow;
  uniform float dim;
  out vec4 color;
  void main() {
    if (shadow) { color = vec4(0.0, 0.0, 0.0, 0.2); return; }
    // Every triangle is flat, which gives the low poly look
    vec3 out_ = normalize(cross(dFdx(spot), dFdy(spot)));
    if (dot(out_, eye) < 0.0) out_ = -out_;
    float light = 0.66 + 0.4 * max(0.0, dot(out_, normalize(vec3(-0.45, 0.25, 0.85))));
    color = vec4(min(vec3(1.0), texture(colors, at).rgb * light) * dim, 1.0);
  }`

const multiply = (a, b) => { // 4 by 4, columns first
  const out = new Array(16)
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) out[c * 4 + r] = a[r] * b[c * 4] + a[r + 4] * b[c * 4 + 1] + a[r + 8] * b[c * 4 + 2] + a[r + 12] * b[c * 4 + 3]
  return out
}

/** Holds one plane for a WebGL2 context */
export class PlaneModel {
  constructor(gl, { airline, aircraft, sheet = SHEET }) {
    this.gl = gl
    this.type = typeOf(aircraft)
    const program = gl.createProgram()
    for (const [kind, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
      const shader = gl.createShader(kind)
      gl.shaderSource(shader, source)
      gl.compileShader(shader)
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader))
      gl.attachShader(program, shader)
    }
    gl.linkProgram(program)
    this.program = program
    this.uniform = Object.fromEntries(['view', 'turn', 'height', 'fall', 'shadow', 'colors', 'eye', 'dim'].map((name) => [name, gl.getUniformLocation(program, name)]))

    const data = shapeOf(this.type)
    this.count = data.length / 5
    this.array = gl.createVertexArray()
    this.buffer = gl.createBuffer()
    gl.bindVertexArray(this.array)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW)
    for (const [name, size, offset] of [['place', 3, 0], ['sheet', 2, 12]]) {
      const where = gl.getAttribLocation(program, name)
      gl.enableVertexAttribArray(where)
      gl.vertexAttribPointer(where, size, gl.FLOAT, false, 20, offset)
    }
    gl.bindVertexArray(null)

    this.texture = gl.createTexture()
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.texture)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, paint(airline, this.type, sheet))
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    const sharp = gl.getExtension('EXT_texture_filter_anisotropic')
    if (sharp) gl.texParameteri(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 8)
  }

  /** view: metres east, south and up of the plane's point on the ground, to the screen. heading in degrees. */
  draw({ view, heading, eye, height, dim = 1, roll = 0 }) {
    const { gl, uniform } = this
    const [a, b] = [(heading * Math.PI) / 180, (roll * Math.PI) / 180]
    const [forward, right] = [[Math.sin(a), -Math.cos(a)], [Math.cos(a), Math.sin(a)]]
    gl.useProgram(this.program)
    gl.bindVertexArray(this.array)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.texture)
    gl.uniform1i(uniform.colors, 0)
    gl.uniformMatrix4fv(uniform.view, false, new Float32Array(view))
    gl.uniformMatrix3fv(uniform.turn, false, [...forward, 0, right[0] * Math.cos(b), right[1] * Math.cos(b), -Math.sin(b), right[0] * Math.sin(b), right[1] * Math.sin(b), Math.cos(b)])
    gl.uniform1f(uniform.height, height)
    gl.uniform2f(uniform.fall, 0.35, 0.3)
    gl.uniform3fv(uniform.eye, eye)
    gl.uniform1f(uniform.dim, dim)
    gl.disable(gl.CULL_FACE)
    gl.disable(gl.STENCIL_TEST)
    gl.enable(gl.DEPTH_TEST)
    gl.depthMask(true)
    gl.depthRange(0, 1)
    gl.depthFunc(gl.LESS)
    gl.enable(gl.BLEND)
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    for (const shadow of [1, 0]) {
      gl.clearDepth(1)
      gl.clear(gl.DEPTH_BUFFER_BIT)
      gl.uniform1i(uniform.shadow, shadow)
      gl.drawArrays(gl.TRIANGLES, 0, this.count)
    }
    gl.bindVertexArray(null)
  }

  remove() {
    this.gl.deleteTexture(this.texture)
    this.gl.deleteBuffer(this.buffer)
    this.gl.deleteVertexArray(this.array)
    this.gl.deleteProgram(this.program)
  }
}

/** A map layer with one plane. set({ at: [lon, lat], heading }) moves it. `width` is its length as a part of the map's width. */
export function planeLayer(maplibre, id, look, width) {
  let map
  let model
  let spot = null
  return {
    id,
    type: 'custom',
    renderingMode: '3d',
    onAdd(owner, gl) {
      map = owner
      model = new PlaneModel(gl, look)
    },
    onRemove() { model?.remove() },
    set(next) {
      spot = next
      map?.triggerRepaint()
    },
    render(gl, { defaultProjectionData }) {
      if (!spot || !model) return
      const { x, y } = maplibre.MercatorCoordinate.fromLngLat(spot.at)
      const metre = maplibre.MercatorCoordinate.fromLngLat(spot.at).meterInMercatorCoordinateUnits()
      const across = 40075016.7 * Math.cos((spot.at[1] * Math.PI) / 180) / (512 * 2 ** map.getZoom()) // metres in a pixel
      const large = (across * map.getContainer().clientWidth * width()) / model.type.length // it flies far larger than life
      const unit = metre * large
      const [pitch, bearing] = [map.getPitch(), map.getBearing()].map((degrees) => (degrees * Math.PI) / 180)
      model.draw({
        view: multiply(Array.from(defaultProjectionData.mainMatrix), [unit, 0, 0, 0, 0, unit, 0, 0, 0, 0, unit, 0, x, y, 0, 1]),
        heading: spot.heading,
        eye: [-Math.sin(bearing) * Math.sin(pitch), Math.cos(bearing) * Math.sin(pitch), Math.cos(pitch)],
        height: model.type.length * 0.22,
      })
    },
  }
}

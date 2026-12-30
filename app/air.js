// What stands up from the map: the route through the air, and the pins that point at the places on the ground.
// Every frame both are projected here, on the globe as well as on the flat map close by, and drawn on a layer of their own.
import { cumulativeKm, pointAtKm } from './geo.js'

const CRUISE = 11000 // metres: how high the route really runs. Seen from far away it is lifted more, or you could not tell
const CLIMB_KM = 200 // the way up, and the way down
const EARTH = 6371008.8
const AROUND = 2 * Math.PI * EARTH
const HEAD = 0.27 // the radius of a pin's head, as a part of the pin's height
const BEAD = 15 // pixels: how tall a pin is while a neighbour takes its room
const CELL = 128 // pixels for each drawing on the sheet
const GRID = 8
const rad = (degrees) => (degrees * Math.PI) / 180
const smooth = (from, to, value) => {
  const part = Math.min(1, Math.max(0, (value - from) / (to - from)))
  return part * part * (3 - 2 * part)
}
const times = (m, x, y, z, w) => [0, 1, 2, 3].map((r) => m[r] * x + m[r + 4] * y + m[r + 8] * z + m[r + 12] * w)
const mix = (a, b, t) => a.map((value, i) => value + (b[i] - value) * t)
const unit = (v) => { const l = Math.hypot(...v) || 1; return v.map((n) => n / l) }
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

/** Metres in a pixel at the middle of the map */
const metresAt = (map) => (AROUND * Math.cos(rad(map.getCenter().lat))) / (512 * 2 ** map.getZoom())

/** How high the route runs, and over how many km it climbs. Seen from further out both grow. `least` is in pixels. */
export function liftOf(map, least = 0, cruise = CRUISE, climb = CLIMB_KM) {
  const metre = metresAt(map)
  const across = metre * map.getContainer().clientWidth
  return { metres: Math.max(cruise, least * metre, across * 0.16), climb: Math.max(climb, (across / 1000) * 0.28) }
}
/** The part of that height it has reached at a point of the route */
export const climbed = (km, total, climb) => {
  const way = Math.min(climb, total / 2) || 1
  return Math.sin((Math.min(1, Math.max(0, Math.min(km, total - km) / way)) * Math.PI) / 2)
}

/** Where a point at some height comes out on the screen, whether the map is a globe, flat, or halfway */
function projector(map, { mainMatrix, fallbackMatrix, projectionTransition: round, clippingPlane }) {
  const { lng, lat: middle } = map.getCenter()
  const up = 1 / (AROUND * Math.cos(rad(middle))) // metres to the flat map's units
  const flat = round > 0 ? fallbackMatrix : mainMatrix
  const camera = round > 0 ? clippingPlane.slice(0, 3).map((n) => n / -clippingPlane[3]) : null
  const ready = ([lon, lat]) => {
    const [a, b] = [rad(lon), rad(lat)]
    return {
      ball: [Math.sin(a) * Math.cos(b), Math.sin(b), Math.cos(a) * Math.cos(b)],
      x: (lon + 180) / 360,
      y: 0.5 - Math.log(Math.tan(Math.PI / 4 + b / 2)) / (2 * Math.PI),
      a, b,
    }
  }
  const near = (x) => x + Math.round((lng + 180) / 360 - x)
  return {
    ready,
    point({ ball, x, y }, metres) {
      const plain = round < 1 ? times(flat, near(x), y, metres * up, 1) : null
      if (!round) return plain
      const far = 1 + metres / EARTH
      const globe = times(mainMatrix, ball[0] * far, ball[1] * far, ball[2] * far, 1)
      return plain ? mix(plain, globe, round) : globe
    },
    /** A metre east, south and up from a point, then the point itself, as the columns of a matrix */
    frame(spot, metres) {
      const { a, b, ball } = spot
      const here = 1 / (AROUND * Math.cos(b))
      const plain = round < 1 ? [times(flat, here, 0, 0, 0), times(flat, 0, here, 0, 0), times(flat, 0, 0, up, 0)] : null
      const globe = round > 0 ? [
        [Math.cos(a), 0, -Math.sin(a)],
        [Math.sin(a) * Math.sin(b), -Math.cos(b), Math.cos(a) * Math.sin(b)],
        ball,
      ].map((v) => times(mainMatrix, v[0] / EARTH, v[1] / EARTH, v[2] / EARTH, 0)) : null
      const columns = plain && globe ? plain.map((column, i) => mix(column, globe[i], round)) : plain ?? globe
      return [...columns, this.point(spot, metres)]
    },
    /** Behind the globe */
    hidden({ ball }, metres) {
      if (!camera || round < 1) return false
      const p = ball.map((n) => n * (1 + metres / EARTH))
      if (dot(p, camera) >= 1) return false
      const way = p.map((n, i) => n - camera[i])
      const t = Math.min(1, Math.max(0, -dot(camera, way) / dot(way, way)))
      return Math.hypot(...camera.map((n, i) => n + way[i] * t)) < 1
    },
  }
}

function build(gl, vertex, fragment) {
  const program = gl.createProgram()
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type)
    gl.shaderSource(shader, `#version 300 es\nprecision highp float;\n${source}`)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader))
    gl.attachShader(program, shader)
  }
  gl.linkProgram(program)
  const names = Array.from({ length: gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) }, (_, i) => gl.getActiveUniform(program, i).name)
  return { program, uniform: Object.fromEntries(names.map((name) => [name, gl.getUniformLocation(program, name)])) }
}

function holder(gl, program, sizes) {
  const array = gl.createVertexArray()
  const buffer = gl.createBuffer()
  const stride = Object.values(sizes).reduce((sum, size) => sum + size, 0) * 4
  let offset = 0
  gl.bindVertexArray(array)
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  for (const [name, size] of Object.entries(sizes)) {
    const where = gl.getAttribLocation(program, name)
    gl.enableVertexAttribArray(where)
    gl.vertexAttribPointer(where, size, gl.FLOAT, false, stride, offset)
    offset += size * 4
  }
  gl.bindVertexArray(null)
  return { array, buffer }
}

/* The route: a band that always faces you, shaded like a tube */
const BAND_VERTEX = `
  in vec2 at; in vec2 side; in vec2 look; // side: across in pixels, half the width. look: strength, which paint
  out vec2 edge; out vec2 kind;
  void main() { edge = side; kind = look; gl_Position = vec4(at, 0.0, 1.0); }`
const BAND_FRAGMENT = `
  in vec2 edge; in vec2 kind;
  uniform vec3 flown, ahead;
  uniform float rim; // the white edge, as a part of half the width
  out vec4 color;
  void main() {
    float away = abs(edge.x);
    float core = edge.y * (1.0 - rim);
    float round_ = clamp(edge.x / max(core, 0.01), -1.0, 1.0);
    vec3 paint = mix(ahead, flown, step(0.5, kind.y));
    paint = mix(paint * 0.84, min(vec3(1.0), paint * 1.12 + 0.06), smoothstep(-0.9, 0.5, round_));
    vec3 all = mix(paint, vec3(1.0), rim > 0.0 ? smoothstep(core - 0.5, core + 0.5, away) : 0.0);
    float strength = kind.x * (1.0 - smoothstep(edge.y - 0.5, edge.y + 0.5, away));
    color = vec4(all * strength, strength);
  }`

/* The pins: a ball that runs down into a point */
const PIN_VERTEX = `
  in vec3 place; in vec3 normal;
  uniform mat4 view;
  uniform bool shadow;
  out vec3 spot; out vec3 out_;
  void main() {
    spot = place; out_ = normal;
    gl_Position = view * vec4(shadow ? vec3(place.xy + vec2(-0.5, -0.42) * place.z, 0.0) : place, 1.0);
    gl_Position.z = 0.0;
  }`
const PIN_FRAGMENT = `
  in vec3 spot; in vec3 out_;
  uniform bool shadow, drawn;
  uniform vec3 eye, right, upward, body;
  uniform vec2 cell;
  uniform float strength;
  uniform sampler2D sheet;
  out vec4 color;
  void main() {
    if (shadow) { color = vec4(0.0, 0.0, 0.0, 0.26 * strength); return; }
    vec3 n = normalize(out_);
    vec3 to = normalize(eye - spot);
    vec3 sun = normalize(vec3(0.35, 0.45, 0.85));
    float light = 0.62 + 0.46 * max(0.0, dot(n, sun));
    vec3 paint = body;
    // The face looks at you from wherever you are: a white ring with the drawing in it
    vec3 ball = (spot - vec3(0.0, 0.0, ${(1 - HEAD).toFixed(3)})) / ${HEAD.toFixed(3)};
    vec2 face = vec2(dot(ball, right), dot(ball, upward));
    float out2 = length(face);
    float soft = fwidth(out2) + 0.001;
    float front = step(0.0, dot(ball, to));
    paint = mix(paint, vec3(1.0), front * smoothstep(0.76 - soft, 0.76 + soft, out2) * (1.0 - smoothstep(0.92 - soft, 0.92 + soft, out2)));
    if (drawn && front > 0.0 && out2 < 0.76) {
      vec2 at = clamp(face / 0.72, -1.0, 1.0) * vec2(0.5, -0.5) + 0.5;
      paint = mix(paint, vec3(1.0), texture(sheet, (cell + at) / ${GRID}.0).a);
      light = mix(light, 1.0, 0.45);
    }
    float shine = pow(max(0.0, dot(reflect(-sun, n), to)), 40.0) * 0.45;
    color = vec4(min(vec3(1.0), paint * light + shine) * strength, strength);
  }`

// The outline goes from the point along a cone onto the ball, and around it
function pinShape() {
  const middle = 1 - HEAD
  const touch = Math.asin(HEAD / middle) // where the cone meets the ball
  const outline = [[0, 0, Math.cos(touch), -Math.sin(touch)]]
  for (let i = 0; i <= 14; i++) {
    const angle = -touch + ((Math.PI / 2 + touch) * i) / 14
    outline.push([Math.cos(angle) * HEAD, middle + Math.sin(angle) * HEAD, Math.cos(angle), Math.sin(angle)])
  }
  const around = 28
  const corner = ([r, z, nr, nz], i) => {
    const a = (i / around) * 2 * Math.PI
    return [Math.cos(a) * r, Math.sin(a) * r, z, Math.cos(a) * nr, Math.sin(a) * nr, nz]
  }
  const data = []
  for (let k = 0; k + 1 < outline.length; k++) for (let i = 0; i < around; i++) {
    const [a, b, c, d] = [corner(outline[k], i), corner(outline[k], i + 1), corner(outline[k + 1], i + 1), corner(outline[k + 1], i)]
    data.push(...a, ...b, ...c, ...a, ...c, ...d)
  }
  return new Float32Array(data)
}

let drawings
/** The white drawings for the faces of the pins, side by side on one sheet */
async function sheetOf(stamps) {
  drawings ??= fetch(new URL('../data/doodles.svg', import.meta.url)).then((response) => response.text()).then((text) => new DOMParser().parseFromString(text, 'image/svg+xml'))
  drawings.catch(() => { drawings = null })
  const doc = await drawings
  const canvas = Object.assign(document.createElement('canvas'), { width: CELL * GRID, height: CELL * GRID })
  const c = canvas.getContext('2d')
  await Promise.all(stamps.map(async (stamp, i) => {
    const symbol = doc.getElementById(stamp)
    if (!symbol) return
    const inside = [...symbol.children].filter(({ localName }) => localName !== 'metadata').map((child) => new XMLSerializer().serializeToString(child)).join('').replace(/stroke-width="1\.6"/g, 'stroke-width="2.4"')
    const image = new Image()
    image.src = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${CELL}" height="${CELL}" viewBox="-3 -3 54 54" color="#fff">${inside}</svg>`)}`
    await image.decode()
    c.drawImage(image, (i % GRID) * CELL, Math.floor(i / GRID) * CELL, CELL, CELL)
  }))
  return canvas
}

const color = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)

/**
 * A map layer with a route in the air and pins on the ground.
 * look(): { flown, ahead, body, rim } with colors as #RRGGBB, `rim` for a white edge. lift(): see liftOf().
 * route(line), move(km), pins([{ coord, stamp, size, element }]): `size` is the height in pixels, and `element` is kept on
 * the pin's head with --drop, the pixels from there down to its point.
 * Without move() all of the route has the color `flown`.
 */
export function airLayer(id, { look, lift, width = 4.5 }) {
  let map, gl, band, pin, bandAt, pinAt, corners, texture
  let line = [], cum = [], spots = null, total = 0, km = null
  let pins = [], stamps = [], drawn = false
  const place = (element, [x, y], shown) => {
    element.style.visibility = shown ? '' : 'hidden'
    if (shown) element.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`
  }
  async function paint() {
    const wanted = [...new Set(pins.map((one) => one.stamp))].slice(0, GRID * GRID)
    if (drawn && wanted.every((stamp) => stamps.includes(stamp))) return
    const canvas = await sheetOf(wanted)
    if (!gl || !texture) return
    stamps = wanted
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    drawn = true
    map.triggerRepaint()
  }

  function drawRoute(view, screen, middle) {
    const { metres, climb, base } = lift()
    const ground = (coord) => (map.getTerrain() ? map.queryTerrainElevation(coord) ?? 0 : 0)
    const [first, last] = base === undefined ? [ground(line[0]), ground(line.at(-1))] : [base, base]
    const heightAt = (at) => first + (last - first) * (at / total) + metres * climbed(at, total, climb)
    spots ??= line.map(view.ready)
    const data = []
    let strip = []
    const flush = () => {
      for (let i = 0; i + 1 < strip.length; i++) {
        const [a, b] = [strip[i], strip[i + 1]]
        const corner = (p, side) => [((p.x + p.nx * side * (p.half + 1)) / screen[0]) * 2 - 1, 1 - ((p.y + p.ny * side * (p.half + 1)) / screen[1]) * 2, side * (p.half + 1), p.half, p.strength, a.paint]
        data.push(...corner(a, -1), ...corner(a, 1), ...corner(b, 1), ...corner(a, -1), ...corner(b, 1), ...corner(b, -1))
      }
    }
    const finish = () => {
      strip.forEach((p, i) => {
        const [a, b] = [strip[Math.max(0, i - 1)], strip[Math.min(strip.length - 1, i + 1)]]
        const run = Math.hypot(b.x - a.x, b.y - a.y) || 1
        p.nx = -(b.y - a.y) / run
        p.ny = (b.x - a.x) / run
      })
      flush()
      strip = []
    }
    const close = middle * 0.04 // nearer than this is beside or behind you
    const add = (clip, paint, strength, half, always) => {
      const [x, y] = [(clip[0] / clip[3] * 0.5 + 0.5) * screen[0], (0.5 - clip[1] / clip[3] * 0.5) * screen[1]]
      const before = strip.at(-1)
      if (before && !always && Math.hypot(x - before.x, y - before.y) < 3) return
      const near = middle / clip[3]
      strip.push({ x, y, paint, strength: strength * smooth(0.02, 0.1, near), half: half * Math.min(1.5, Math.max(0.4, near ** 0.6)) })
    }
    let past = null
    const pass = (spot, at, paint, always) => {
      const height = heightAt(at)
      const clip = view.point(spot, height)
      const seen = !view.hidden(spot, height)
      const front = clip[3] > close
      if (past && front !== past.front) { // cut where it goes past the camera
        const edge = mix(past.clip, clip, (close - past.clip[3]) / (clip[3] - past.clip[3]))
        add(edge, past.paint, 1, width / 2, true)
        if (!front) finish()
      }
      if (front) add(clip, paint, seen ? 1 : 0, width / 2, always || (past && past.seen !== seen))
      past = { clip, front, seen, paint }
    }
    const now = km === null ? null : { at: km, coord: pointAtKm(line, km, cum) }
    let passed = false
    spots.forEach((spot, i) => {
      if (now && !passed && cum[i] >= now.at) {
        passed = true
        now.spot = view.ready(now.coord)
        pass(now.spot, now.at, 0, true)
      }
      pass(spot, cum[i], !passed ? 1 : 0, i === 0 || i === spots.length - 1)
    })
    if (strip.length) finish()

    if (!data.length) return
    const { flown, ahead, rim } = look()
    gl.useProgram(band.program)
    gl.bindVertexArray(bandAt.array)
    gl.bindBuffer(gl.ARRAY_BUFFER, bandAt.buffer)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.DYNAMIC_DRAW)
    gl.uniform3fv(band.uniform.flown, color(flown))
    gl.uniform3fv(band.uniform.ahead, color(ahead))
    gl.uniform1f(band.uniform.rim, rim ? 0.3 : 0)
    gl.disable(gl.CULL_FACE)
    gl.drawArrays(gl.TRIANGLES, 0, data.length / 6)
  }

  function drawPins(view, screen, middle) {
    const metre = metresAt(map)
    const all = pins.map((one) => {
      const floor = map.getTerrain() ? map.queryTerrainElevation(one.coord) ?? 0 : 0
      const spot = (one.spot ??= view.ready(one.coord))
      const frame = view.frame(spot, floor)
      return { one, frame, far: frame[3][3], shown: frame[3][3] > middle * 0.04 && !view.hidden(spot, floor) }
    }).sort((a, b) => (a.one.front ?? 0) - (b.one.front ?? 0) || b.far - a.far) // the nearest last, over the others
    // Where they crowd, some stand tall and the ones between them stay small until you come closer
    const standing = []
    for (const { one, frame: [, , , tip], shown } of [...all].sort((a, b) => (b.one.front ?? 0) - (a.one.front ?? 0) || a.one.turn - b.one.turn)) {
      const [x, y] = [(tip[0] / tip[3]) * 0.5 * screen[0], (tip[1] / tip[3]) * 0.5 * screen[1]]
      const room = one.size * HEAD * 2
      one.tall = !shown || Boolean(one.front) || standing.every((other) => Math.hypot(other.x - x, other.y - y) > (room + other.room) / 2)
      if (one.tall && shown) standing.push({ x, y, room })
      one.goal = one.tall ? one.size : BEAD
    }
    let moving = false
    gl.useProgram(pin.program)
    gl.bindVertexArray(pinAt.array)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.uniform1i(pin.uniform.sheet, 0)
    gl.uniform3fv(pin.uniform.body, color(look().body))
    gl.enable(gl.CULL_FACE)
    gl.frontFace(gl.CCW)
    for (const [order, { one, frame, far, shown }] of all.entries()) {
      one.now ??= one.goal
      if (Math.abs(one.goal - one.now) > 0.3) {
        one.now += (one.goal - one.now) * 0.2
        moving = true
      } else one.now = one.goal
      const near = middle / far
      const strength = shown ? smooth(0.03, 0.12, near) : 0
      if (strength < 0.05) {
        if (one.element) place(one.element, [0, 0], false)
        continue
      }
      const tall = (one.now * metre * Math.min(1.35, Math.max(0.6, near))) / near // metres
      const [east, south, up, tip] = frame
      const matrix = [...east.map((n) => n * tall), ...south.map((n) => n * tall), ...up.map((n) => n * tall), ...tip]
      // Where the camera is, seen from the pin: the point that has no place on the screen
      const rows = [0, 1, 3].map((r) => [matrix[r], matrix[r + 4], matrix[r + 8]])
      const [a, b, c] = [cross(rows[1], rows[2]), cross(rows[2], rows[0]), cross(rows[0], rows[1])]
      const size = dot(rows[0], a)
      const eye = [0, 1, 2].map((i) => -(a[i] * tip[0] + b[i] * tip[1] + c[i] * tip[3]) / size)
      const head = times(matrix, 0, 0, 1 - HEAD, 1)
      const to = unit([eye[0], eye[1], eye[2] - (1 - HEAD)])
      const across = rows[0].map((n, i) => n * head[3] - rows[2][i] * head[0])
      const right = unit(across.map((n, i) => n - to[i] * dot(across, to)))
      const upward = unit(rows[1].map((n, i) => n * head[3] - rows[2][i] * head[1] ).map((n, i, v) => n - to[i] * dot(v, to)))
      gl.uniformMatrix4fv(pin.uniform.view, false, new Float32Array(matrix))
      gl.uniform3fv(pin.uniform.eye, eye)
      gl.uniform3fv(pin.uniform.right, right)
      gl.uniform3fv(pin.uniform.upward, upward)
      gl.uniform1f(pin.uniform.strength, strength)
      const cell = stamps.indexOf(one.stamp)
      gl.uniform1i(pin.uniform.drawn, drawn && cell >= 0 && one.now > BEAD * 1.4 ? 1 : 0)
      gl.uniform2f(pin.uniform.cell, cell % GRID, Math.floor(cell / GRID))
      for (const shadow of [1, 0]) {
        gl.uniform1i(pin.uniform.shadow, shadow)
        gl.cullFace(gl.FRONT)
        gl.drawArrays(gl.TRIANGLES, 0, corners)
      }
      if (!one.element) continue
      const on = (clip) => [(clip[0] / clip[3] * 0.5 + 0.5) * screen[0], (0.5 - clip[1] / clip[3] * 0.5) * screen[1]]
      const [top, foot] = [on(head), on(tip)]
      const radius = one.now * HEAD * Math.min(1.35, Math.max(0.6, near))
      place(one.element, top, true)
      one.element.style.setProperty('--drop', `${Math.max(radius, foot[1] - top[1]).toFixed(1)}px`)
      one.element.style.setProperty('--head', `${(radius * 2).toFixed(1)}px`)
      one.element.style.zIndex = one.tall ? order + 100 : order
      one.element.classList.toggle('bead', !one.tall)
    }
    gl.disable(gl.CULL_FACE)
    if (moving) map.triggerRepaint()
  }

  return {
    id,
    type: 'custom',
    renderingMode: '3d',
    onAdd(owner, context) {
      map = owner
      gl = context
      band = build(gl, BAND_VERTEX, BAND_FRAGMENT)
      pin = build(gl, PIN_VERTEX, PIN_FRAGMENT)
      bandAt = holder(gl, band.program, { at: 2, side: 2, look: 2 })
      pinAt = holder(gl, pin.program, { place: 3, normal: 3 })
      const shape = pinShape()
      corners = shape.length / 6
      gl.bindBuffer(gl.ARRAY_BUFFER, pinAt.buffer)
      gl.bufferData(gl.ARRAY_BUFFER, shape, gl.STATIC_DRAW)
      texture = gl.createTexture()
      if (pins.length) paint().catch((error) => console.warn('No drawings on the pins:', error.message))
    },
    onRemove() {
      for (const { program } of [band, pin]) gl.deleteProgram(program)
      for (const { array, buffer } of [bandAt, pinAt]) { gl.deleteVertexArray(array); gl.deleteBuffer(buffer) }
      gl.deleteTexture(texture)
      texture = null
      drawn = false
    },
    route(points) {
      line = points ?? []
      cum = cumulativeKm(line)
      total = cum.at(-1)
      spots = null
      km = null
      map?.triggerRepaint()
    },
    move(next) {
      km = next
      map?.triggerRepaint()
    },
    pins(next) {
      pins = next
      // Every eighth pin gets its room first, then every fourth and so on, so that the tall ones spread along the route
      pins.forEach((one, i) => { one.turn = [8, 4, 2, 1].findIndex((step) => i % step === 0) * 1000 + i })
      if (gl && texture) paint().catch((error) => console.warn('No drawings on the pins:', error.message))
      map?.triggerRepaint()
    },
    render(_, { defaultProjectionData }) {
      const { clientWidth, clientHeight } = map.getContainer()
      if (!clientWidth) return
      const view = projector(map, defaultProjectionData)
      const screen = [clientWidth, clientHeight]
      const { lng, lat } = map.getCenter()
      const middle = view.point(view.ready([lng, lat]), 0)[3]
      gl.disable(gl.DEPTH_TEST)
      gl.disable(gl.STENCIL_TEST)
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      if (line.length > 1) drawRoute(view, screen, middle)
      if (pins.length) drawPins(view, screen, middle)
      gl.bindVertexArray(null)
    },
  }
}

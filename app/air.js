// The route through the air, at its real height. Every frame it is projected here, on the globe as well as
// on the flat map close by, and drawn on a layer of its own.
import { cumulativeKm, pointAtKm } from './geo.js'

const CRUISE = 11000 // metres
const CLIMB_KM = 200 // the way up, and the way down
const EARTH = 6371008.8
const AROUND = 2 * Math.PI * EARTH
const rad = (degrees) => (degrees * Math.PI) / 180
const smooth = (from, to, value) => {
  const part = Math.min(1, Math.max(0, (value - from) / (to - from)))
  return part * part * (3 - 2 * part)
}
const times = (m, x, y, z, w) => [0, 1, 2, 3].map((r) => m[r] * x + m[r + 4] * y + m[r + 8] * z + m[r + 12] * w)
const mix = (a, b, t) => a.map((value, i) => value + (b[i] - value) * t)
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

/** Metres in a pixel at the middle of the map */
export const metresAt = (map, zoom = map.getZoom()) => (AROUND * Math.cos(rad(map.getCenter().lat))) / (512 * 2 ** zoom)

/** How high the route runs in metres, and over how many km it climbs: as in real life, however far you zoom out */
export const REAL = { metres: CRUISE, climb: CLIMB_KM }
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

const color = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)

/**
 * A map layer with a route in the air. look(): { flown, ahead, rim } with colors as #RRGGBB, `rim` for a white edge.
 * lift(): see REAL. route(line) sets it, and move(km) says how far the plane is. Without move() all of it has the color `flown`.
 */
export function airLayer(id, { look, lift, width = 4.5 }) {
  let map, gl, band, bandAt
  let line = [], cum = [], spots = null, total = 0, km = null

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

  return {
    id,
    type: 'custom',
    renderingMode: '3d',
    onAdd(owner, context) {
      map = owner
      gl = context
      band = build(gl, BAND_VERTEX, BAND_FRAGMENT)
      bandAt = holder(gl, band.program, { at: 2, side: 2, look: 2 })
    },
    onRemove() {
      gl.deleteProgram(band.program)
      gl.deleteVertexArray(bandAt.array)
      gl.deleteBuffer(bandAt.buffer)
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
      gl.bindVertexArray(null)
    },
  }
}

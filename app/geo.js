// Geo helpers. Coordinates are [lon, lat] (GeoJSON order) everywhere.

export const EARTH_KM = 6371.0088
const toRad = (d) => (d * Math.PI) / 180
const toDeg = (r) => (r * 180) / Math.PI

export function haversineKm([lon1, lat1], [lon2, lat2]) {
  const dLat = toRad(lat2 - lat1)
  const dLon = toRad(lon2 - lon1)
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(a)))
}

export function bearingDeg([lon1, lat1], [lon2, lat2]) {
  const φ1 = toRad(lat1), φ2 = toRad(lat2), Δλ = toRad(lon2 - lon1)
  const y = Math.sin(Δλ) * Math.cos(φ2)
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ)
  return (toDeg(Math.atan2(y, x)) + 360) % 360
}

/** Points along the great circle from a to b, about every `stepKm`. */
export function greatCircle(a, b, stepKm = 10) {
  const d = haversineKm(a, b) / EARTH_KM
  if (d === 0) return [a, b]
  const steps = Math.max(2, Math.ceil((d * EARTH_KM) / stepKm))
  const [λ1, φ1] = a.map(toRad)
  const [λ2, φ2] = b.map(toRad)
  const pts = []
  for (let i = 0; i <= steps; i++) {
    const f = i / steps
    const A = Math.sin((1 - f) * d) / Math.sin(d)
    const B = Math.sin(f * d) / Math.sin(d)
    const x = A * Math.cos(φ1) * Math.cos(λ1) + B * Math.cos(φ2) * Math.cos(λ2)
    const y = A * Math.cos(φ1) * Math.sin(λ1) + B * Math.cos(φ2) * Math.sin(λ2)
    const z = A * Math.sin(φ1) + B * Math.sin(φ2)
    pts.push([round(toDeg(Math.atan2(y, x))), round(toDeg(Math.atan2(z, Math.hypot(x, y))))])
  }
  return pts
}

/** The line of a trip: the path a plane flew when it is known, otherwise the shortest one. */
export function tripLine({ from, to, path }) {
  if (!path) return greatCircle(from, to)
  // Run it from airport to airport, and fill the gaps where nothing tracked the plane
  const stops = [...path]
  if (haversineKm(from, stops[0]) > 3) stops.unshift(from)
  if (haversineKm(stops.at(-1), to) > 3) stops.push(to)
  return stops.slice(1).flatMap((stop, i) => greatCircle(stops[i], stop).slice(i ? 1 : 0))
}

const UNTRACKED_KM = 150
/** The stretches of a flown path where nothing tracked the plane: [[from, to], ...] */
export function gapsIn(path) {
  return (path ?? []).slice(1).map((point, i) => [path[i], point]).filter(([a, b]) => haversineKm(a, b) > UNTRACKED_KM)
}

export function cumulativeKm(line) {
  const acc = [0]
  for (let i = 1; i < line.length; i++) acc.push(acc[i - 1] + haversineKm(line[i - 1], line[i]))
  return acc
}

export function lengthKm(line) {
  const c = cumulativeKm(line)
  return c[c.length - 1]
}

/** Point `km` along the line (linear interpolation between vertices). */
export function pointAtKm(line, km, cum = cumulativeKm(line)) {
  if (km <= 0) return line[0]
  for (let i = 1; i < line.length; i++) {
    if (cum[i] >= km) {
      const t = (km - cum[i - 1]) / (cum[i] - cum[i - 1] || 1)
      const [x1, y1] = line[i - 1], [x2, y2] = line[i]
      const dx = ((x2 - x1 + 540) % 360) - 180 // the short way round, also across the date line
      return [round(((x1 + dx * t + 540) % 360) - 180), round(y1 + (y2 - y1) * t)]
    }
  }
  return line[line.length - 1]
}

/** Evenly spaced sample points every `spacingKm`, always including both ends. */
export function samplePoints(line, spacingKm) {
  const cum = cumulativeKm(line)
  const total = cum[cum.length - 1]
  const n = Math.max(1, Math.ceil(total / spacingKm))
  const out = []
  for (let i = 0; i <= n; i++) {
    const km = (total * i) / n
    out.push({ km, coord: pointAtKm(line, km, cum) })
  }
  return out
}

/**
 * Where a point sits relative to a line.
 * Returns distanceKm (cross-track, to the nearest segment), alongKm (distance
 * down the route of the closest approach) and side ('left' | 'right' as seen
 * facing the direction of travel).
 */
export function locateOnLine(line, point, cum = cumulativeKm(line)) {
  let best = { distanceKm: Infinity, alongKm: 0, side: 'left' }
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i], b = line[i + 1]
    const segKm = cum[i + 1] - cum[i]
    if (segKm === 0) continue
    const dap = haversineKm(a, point) / EARTH_KM
    const θ13 = toRad(bearingDeg(a, point))
    const θ12 = toRad(bearingDeg(a, b))
    const xt = Math.asin(Math.sin(dap) * Math.sin(θ13 - θ12)) // signed, + = right
    const at = Math.acos(Math.min(1, Math.max(-1, Math.cos(dap) / Math.cos(xt)))) * Math.sign(Math.cos(θ13 - θ12)) * EARTH_KM
    let dist, along
    if (at < 0) { dist = dap * EARTH_KM; along = cum[i] }
    else if (at > segKm) { dist = haversineKm(b, point); along = cum[i + 1] }
    else { dist = Math.abs(xt) * EARTH_KM; along = cum[i] + at }
    if (dist < best.distanceKm) best = { distanceKm: dist, alongKm: along, side: xt >= 0 ? 'right' : 'left' }
  }
  return best
}

/** Douglas-Peucker style thinning by distance, for shipping a lighter polyline. */
export function simplify(line, toleranceKm = 2) {
  if (line.length <= 2) return line
  const keep = new Uint8Array(line.length)
  keep[0] = keep[line.length - 1] = 1
  const stack = [[0, line.length - 1]]
  while (stack.length) {
    const [s, e] = stack.pop()
    let maxD = 0, idx = -1
    const seg = [line[s], line[e]]
    for (let i = s + 1; i < e; i++) {
      const d = locateOnLine(seg, line[i]).distanceKm
      if (d > maxD) { maxD = d; idx = i }
    }
    if (maxD > toleranceKm && idx > 0) {
      keep[idx] = 1
      stack.push([s, idx], [idx, e])
    }
  }
  return line.filter((_, i) => keep[i])
}

function round(v) {
  return Math.round(v * 1e5) / 1e5
}

/** The line in two sets: the parts that were tracked, and the parts between them that are a guess */
export function trackedParts(line, path) {
  const same = (a, b) => Math.abs(a[0] - b[0]) < 0.002 && Math.abs(a[1] - b[1]) < 0.002
  const gaps = gapsIn(path)
  const tracked = []
  let from = 0
  for (const [a, b] of gaps) {
    const start = line.findIndex((point, i) => i >= from && same(point, a))
    const end = line.findIndex((point, i) => i > start && same(point, b))
    if (start < 0 || end < 0) continue
    tracked.push(line.slice(from, start + 1))
    from = end
  }
  tracked.push(line.slice(from))
  return { tracked: tracked.filter((part) => part.length > 1), guessed: gaps.map(([a, b]) => greatCircle(a, b)) }
}

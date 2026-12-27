// Asks the flight service (see flight-service/) for the path a flight really flew
export const SERVICE = 'https://strambo-me.anshuman-rai-sharma.workers.dev'

const PATIENCE = 60000 // the service waits for its turn when many ask at once

/** { flight }, or { flight, from, to } for one leg of it. Gives null when no path is known. */
export async function realPath(query) {
  if (!SERVICE) return null
  const response = await fetch(`${SERVICE}/?${new URLSearchParams(query)}`, { signal: AbortSignal.timeout(PATIENCE) })
  const answer = await response.json()
  if (response.ok) return answer
  if (response.status === 404 || response.status === 400) return null
  throw new Error(answer.error)
}

/** Airline flights that are in the air now: [{ flight, from, to, off, on }], with IATA codes and times */
export async function currentFlights() {
  if (!SERVICE) return []
  const response = await fetch(`${SERVICE}/?current=1`, { signal: AbortSignal.timeout(PATIENCE) })
  return response.ok ? (await response.json()).flights : []
}

/** The flights between two airports, nonstop first: [{ minutes, wait, segments: [{ flight, airline, from, to, out, in, zones, minutes }] }] */
export async function flightOptions(from, to) {
  if (!SERVICE || !from.icao || !to.icao) return []
  const response = await fetch(`${SERVICE}/?${new URLSearchParams({ options: 1, from: from.icao, to: to.icao })}`, { signal: AbortSignal.timeout(PATIENCE) })
  const answer = await response.json()
  if (response.ok) return answer.options
  if (response.status === 404 || response.status === 400) return []
  throw new Error(answer.error)
}

let names
export async function airlineName(code) {
  names ??= fetch(new URL('../data/airlines.json', import.meta.url)).then((r) => r.json()).catch(() => { names = null; return {} })
  return (await names)[code] ?? code
}

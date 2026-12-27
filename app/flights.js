// Asks the flight service (see flight-service/) for the path a flight really flew
export const SERVICE = '' // its address, such as https://strambo-flights.example.workers.dev

/** { flight } or { from, to } with ICAO codes. Gives null when no path is known. */
export async function realPath(query) {
  if (!SERVICE) return null
  const response = await fetch(`${SERVICE}/?${new URLSearchParams(query)}`, { signal: AbortSignal.timeout(20000) })
  const answer = await response.json()
  if (response.ok) return answer
  if (response.status === 404 || response.status === 400) return null
  throw new Error(answer.error)
}

/** Airline flights that are in the air now: [{ flight, from, to, off, on }], with IATA codes and times */
export async function currentFlights() {
  if (!SERVICE) return []
  const response = await fetch(`${SERVICE}/?current=1`, { signal: AbortSignal.timeout(20000) })
  return response.ok ? (await response.json()).flights : []
}

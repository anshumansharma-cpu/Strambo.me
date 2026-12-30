// One paragraph with the most interesting things about a place, written by a model in flight-service/
import { SERVICE } from './flights.js'

const asked = new Map() // one question for each place at a time

/** Adds `summary` to the place. Gives the status of the answer, or 0 without a connection. */
export function addSummary(place) {
  if (!asked.has(place.title)) asked.set(place.title, ask(place.title).finally(() => asked.delete(place.title)))
  return asked.get(place.title).then(({ status, summary }) => {
    if (summary) place.summary = summary
    return status
  })
}

async function ask(title) {
  try {
    const response = await fetch(`${SERVICE}/?${new URLSearchParams({ summary: title })}`, { signal: AbortSignal.timeout(20000) })
    return { status: response.status, summary: response.ok ? (await response.json()).summary : null }
  } catch { return { status: 0 } }
}

/** The summaries of a whole flight, one after the other, to read without wifi. Calls onEach after each new one. */
export async function addSummaries(places, onEach) {
  for (const place of places) {
    if (place.summary) continue
    const status = await addSummary(place)
    if (place.summary) { if (onEach(place) === false) return }
    else if ([0, 429, 503].includes(status)) return // used up for today, or no connection
  }
}

// What someone typed under "What do you love?", turned into subjects and into words to look for.
// A model in flight-service/ reads it. Without an answer from there, the words themselves have to do.
import { SERVICE } from './flights.js'
import { LIKES } from './likes.js'
import { samplePoints, cumulativeKm } from './geo.js'

const SMALL = new Set('a an and any are about all around as at be big by can cool do for from fun get give good great have i in interesting into is it its just kind like lot lots love me more my of on one ones or other over places place please really see show some something somewhere sort stuff such that the their them there these things thing think this those to up very want was what where which with would you your'.split(' '))
const singular = (word) => (/(ss|us|is)$/.test(word) ? word : word.replace(/ies$/, 'y').replace(/(ch|sh|x)es$/, '$1').replace(/s$/, ''))
const tokens = (text) => text.toLowerCase().match(/[\p{L}\p{N}'-]+/gu) ?? []

/** { text, subjects: ['castles', ...], words: ['dinosaur', ...] }, or null when nothing was typed */
export async function readWish(text) {
  text = text.replace(/\s+/g, ' ').trim()
  if (!text) return null
  try {
    const response = await fetch(`${SERVICE}/?${new URLSearchParams({ wish: text })}`, { signal: AbortSignal.timeout(12000) })
    if (response.ok) {
      const { subjects, words } = await response.json()
      // With words to look for, a whole subject only counts when it was named: Indian boarding schools are not all forts and prisons
      const named = plainWish(text).subjects
      if (subjects.length || words.length) return { text, subjects: words.length ? subjects.filter((key) => named.includes(key)) : subjects, words }
    }
  } catch (error) { console.warn('Reading the words as they are:', error.message) }
  return plainWish(text)
}

export function plainWish(text) {
  // "boarding schools and castles" are two things to look for
  const words = [...new Set(text.split(/[,;.!?/&+]|\b(?:and|or|with)\b/i).map((part) => tokens(part).filter((word) => !SMALL.has(word)).map(singular).slice(0, 3).join(' ')).filter((part) => part.length > 2))]
  const subjects = Object.entries(LIKES).filter(([, { label }]) => tokens(label).map(singular).some((word) => words.includes(word))).map(([key]) => key)
  return { text, subjects, words: words.slice(0, 8) }
}

/** Whether a name or a fact has one of the words, as a whole word or its plural */
export function finder(words) {
  if (!words.length) return () => false
  const any = words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/y$/, '(?:y|ie)')).join('|')
  const test = new RegExp(`(?<![\\p{L}\\p{N}])(?:${any})(?:e?s)?(?![\\p{L}\\p{N}])`, 'iu')
  return (text) => test.test(text)
}

const MOST_CIRCLES = 24 // searches for one flight
const HITS = 40 // of each. After that the words are only mentioned in passing

/** Asks Wikipedia which articles near the route are about the words: Map of title -> how high it was on the list, from 0 */
export async function searchAlong(line, words, reachKm) {
  const found = new Map()
  found.missed = false // whether some of the questions went without an answer
  if (!words.length) return found
  const km = cumulativeKm(line).at(-1)
  const step = Math.max(200, km / MOST_CIRCLES)
  const radius = Math.ceil(Math.hypot(step / 2, reachKm) + 10)
  const spots = samplePoints(line, step).map(({ coord }) => coord)
  const wanted = words.map((word) => `"${word.replaceAll('"', '')}"${word.includes(' ') ? '~3' : ''}`) // up to 3 words in between
    .reduce((all, word) => (all.length + word.length > 220 ? all : all ? `${all} OR ${word}` : word), '') // Wikipedia takes 300 letters
  const until = AbortSignal.timeout(12000)
  const next = async () => {
    for (let spot; (spot = spots.shift());) {
      try {
        const query = new URLSearchParams({ action: 'query', list: 'search', format: 'json', formatversion: '2', origin: '*', srprop: '', srlimit: HITS,
          srsearch: `nearcoord:${radius}km,${spot[1].toFixed(3)},${spot[0].toFixed(3)} ${wanted}` })
        const response = await fetch(`https://en.wikipedia.org/w/api.php?${query}`, { signal: until })
        if (!response.ok) { spots.length = 0; found.missed = true; return } // too many questions for now
        const { query: result } = await response.json()
        result?.search?.forEach(({ title }, rank) => found.set(title, Math.min(rank, found.get(title) ?? rank)))
      } catch { found.missed = true; return }
    }
  }
  await Promise.all([next(), next(), next()])
  return found
}

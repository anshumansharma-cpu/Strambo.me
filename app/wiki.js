// Which Wikipedia an article is in. A title that starts with a language, such as "de:Burg Eltz", is in that one,
// the way Wikipedia itself writes it, and every other title is in the English one.
const LANGUAGE = /^([a-z]{2,3}):(?=.)/

/** { lang, host, name } of the article */
export function wikiOf(title) {
  const lang = title.match(LANGUAGE)?.[1] ?? 'en'
  return { lang, host: `https://${lang}.wikipedia.org`, name: title.replace(LANGUAGE, '') }
}

/** The title of another article in the same Wikipedia */
export const beside = (title, name) => (title.match(LANGUAGE)?.[0] ?? '') + name

const ALEMANNIC = 'als' // means Albanian everywhere else
const NAMES = new Intl.DisplayNames(['en'], { type: 'language' })
/** "German", or null for an article in English */
export function foreign(title) {
  const { lang } = wikiOf(title)
  if (lang === ALEMANNIC) return 'Alemannic German'
  try { return lang === 'en' ? null : NAMES.of(lang) } catch { return null }
}

export const articleLink = (title) => {
  const { host, name } = wikiOf(title)
  return `${host}/wiki/${encodeURIComponent(name.replaceAll(' ', '_'))}`
}

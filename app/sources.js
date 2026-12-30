// Where a place is from when it has no Wikipedia article. Its words and its photo then come with the list of places.
const COMMONS = 'https://upload.wikimedia.org/wikipedia/commons/thumb/'
const page = (site) => (name) => `https://${site}/${encodeURIComponent(name.replaceAll(' ', '_'))}`

export const SOURCES = {
  lists: { name: 'Wikipedia', link: (place) => page('en.wikipedia.org/wiki')(place.page), license: ['CC BY-SA', 'https://creativecommons.org/licenses/by-sa/4.0/'] },
  wikivoyage: { name: 'Wikivoyage', link: (place) => page('en.wikivoyage.org/wiki')(place.page), license: ['CC BY-SA', 'https://creativecommons.org/licenses/by-sa/4.0/'] },
  registers: { name: 'Wikidata', link: (place) => `https://www.wikidata.org/wiki/${place.id}`, license: ['CC0', 'https://creativecommons.org/publicdomain/zero/1.0/'], none: 'It stands on an official heritage register, but nobody has written about it yet.' },
  wikidata: { name: 'Wikidata', link: (place) => `https://www.wikidata.org/wiki/${place.id}`, license: ['CC0', 'https://creativecommons.org/publicdomain/zero/1.0/'], none: 'Nobody has written about it yet.' },
  openstreetmap: { name: 'OpenStreetMap', link: (place) => `https://www.openstreetmap.org/${place.page}`, license: ['ODbL', 'https://www.openstreetmap.org/copyright'] },
  pleiades: { name: 'Pleiades', link: (place) => `https://pleiades.stoa.org/places/${place.page}`, license: ['CC BY', 'https://creativecommons.org/licenses/by/3.0/'] },
  buildings: { name: 'Buildings of Ireland', link: (place) => `https://www.buildingsofireland.ie/niah/search.jsp?type=record&county=${place.page.replace('/', '&regno=')}`, license: ['CC BY', 'https://creativecommons.org/licenses/by/4.0/'] },
  monuments: { name: 'the Archaeological Survey of Ireland', link: (place) => `https://heritagedata.maps.arcgis.com/apps/webappviewer/index.html?id=0c9eb9575b544081b0d296436d8f60f8&query=18a4b61b268-layer-9%2CSMRS%2C${place.page}`, license: ['CC BY', 'https://creativecommons.org/licenses/by/4.0/'] },
  plaques: { name: 'Open Plaques', link: (place) => `https://openplaques.org/plaques/${place.page}`, license: ['public domain', 'https://opendatacommons.org/licenses/pddl/1-0/'] },
}

/** Gives a place from one of these its words and photo, so that nothing has to be looked up */
export function fillIn(place) {
  const source = SOURCES[place.source]
  if (!source) return place
  place.about = place.says ? place.says[0].toUpperCase() + place.says.slice(1) : ''
  place.long = place.words || [place.about && `${place.about}.`, source.none].filter(Boolean).join(' ')
  place.teaser = place.words ? place.words.match(/^.{40,200}?[.!?](?= |$)/)?.[0] ?? place.words.slice(0, 160).replace(/\s+\S*$/, '…') : place.about
  if (place.file) {
    const name = encodeURIComponent(place.file.slice(3))
    const size = (width) => `${COMMONS}${place.file[0]}/${place.file.slice(0, 2)}/${name}/${width}px-${name}`
    place.photo = size(960)
    place.photos = [{ src: size(960), small: size(500), caption: '' }]
  } else place.photos = []
  return place
}

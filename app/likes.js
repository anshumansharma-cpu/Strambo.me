// What people can pick, which Wikidata classes that covers, and the doodle that stands for it.
// The order matters: the first one that fits a place names it and draws its stamp.
export const LIKES = {
  battlefields: { label: 'Battlefields', kind: 'Battlefield', stamp: 'troy', classes: [178561, 188055, 2001676, 645883] },
  ruins: { label: 'Ancient ruins', kind: 'Ancient site', stamp: 'ephesus', classes: [839954, 15661340, 109607] },
  volcanoes: { label: 'Volcanoes', kind: 'Volcano', stamp: 'pamukkale', classes: [8072, 212057] },
  castles: { label: 'Castles', kind: 'Castle', stamp: 'st-hilarion', classes: [23413, 57821, 1785071] },
  palaces: { label: 'Palaces', kind: 'Palace', stamp: 'tarnovo', classes: [16560] },
  churches: { label: 'Churches', kind: 'Church', stamp: 'milan', classes: [2977, 163687, 16970] },
  monasteries: { label: 'Monasteries', kind: 'Monastery', stamp: 'athos', classes: [44613, 160742] },
  mosques: { label: 'Mosques', kind: 'Mosque', stamp: 'bosphorus', classes: [32815] },
  lighthouses: { label: 'Lighthouses', kind: 'Lighthouse', stamp: 'dover', classes: [39715] },
  mountains: { label: 'Mountains', kind: 'Mountain', stamp: 'montblanc', classes: [8502, 207326, 46831, 133056, 35666] },
  lakes: { label: 'Lakes', kind: 'Lake', stamp: 'balaton', classes: [23397, 131681] },
  islands: { label: 'Islands', kind: 'Island', stamp: 'byblos', classes: [23442, 185113, 39594, 37901] },
  rivers: { label: 'Rivers and falls', kind: 'River', stamp: 'goksu', classes: [4022, 34038, 150784] },
  parks: { label: 'Wild parks', kind: 'Nature', stamp: 'karpas', classes: [46169, 179049, 473972] },
  villages: { label: 'Tiny villages', kind: 'Village', stamp: 'rothenburg', classes: [532, 1529096] },
}

// Places that have a doodle of their own, by Wikidata id
const OWN = {
  Q22647: 'troy', Q47611: 'ephesus', Q583: 'montblanc', Q105893254: 'pamukkale', Q7428276: 'pamukkale',
  Q1722: 'dubrovnik', Q18068: 'milan', Q34713: 'salzburg', Q156258: 'ohrid', Q6383: 'balaton', Q130321: 'athos',
  Q173532: 'byblos', Q12994: 'bruges', Q79857: 'konya', Q153494: 'rothenburg', Q1891: 'bologna', Q35958: 'bosphorus',
  Q192522: 'catalhoyuk', Q754785: 'dover', Q173474: 'tarnovo', Q207376: 'irongates', Q217125: 'iznik',
}
const OTHER = { town: 'bruges', other: 'dubrovnik' }
const TOWNS = new Set([5119, 1549591, 515, 1637706, 200250, 3957, 486972, 484170, 747074, 262166, 42744322, 70208, 2039348, 2074737, 667509, 493522, 1093829, 15284, 1115575, 1187811])

const numbers = (classes) => classes.map((id) => Number(id.slice(1)))
const first = (ids) => Object.values(LIKES).find((like) => like.classes.some((id) => ids.includes(id)))

export function kindOf(classes) {
  const ids = numbers(classes)
  return first(ids)?.kind ?? (ids.some((id) => TOWNS.has(id)) ? 'Town' : 'Place')
}

export function stampFor(qid, classes) {
  const ids = numbers(classes)
  return OWN[qid] ?? first(ids)?.stamp ?? (ids.some((id) => TOWNS.has(id)) ? OTHER.town : OTHER.other)
}

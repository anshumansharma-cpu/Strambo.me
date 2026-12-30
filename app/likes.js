// What a place can be about, in words and with the doodle that stands for it. tools/places/build.py says which kinds
// of places in Wikidata belong to each. The ones with a label are what people can pick.
export const SUBJECTS = {
  battlefields: { label: 'Battlefields', kind: 'Battlefield', stamp: 'troy' },
  ruins: { label: 'Ancient ruins', kind: 'Ancient site', stamp: 'ephesus' },
  ghosttowns: { label: 'Ghost towns', kind: 'Ghost town', stamp: 'catalhoyuk' },
  wrecks: { label: 'Ships and wrecks', kind: 'Ship or wreck', stamp: 'bosphorus' },
  volcanoes: { label: 'Volcanoes', kind: 'Volcano', stamp: 'pamukkale' },
  castles: { label: 'Castles', kind: 'Castle', stamp: 'st-hilarion' },
  palaces: { label: 'Palaces', kind: 'Palace', stamp: 'tarnovo' },
  churches: { label: 'Churches', kind: 'Church', stamp: 'milan' },
  monasteries: { label: 'Monasteries', kind: 'Monastery', stamp: 'athos' },
  mosques: { label: 'Mosques', kind: 'Mosque', stamp: 'bosphorus' },
  temples: { label: 'Temples', kind: 'Temple', stamp: 'ephesus' },
  graves: { label: 'Tombs', kind: 'Tomb', stamp: 'konya' },
  lighthouses: { label: 'Lighthouses', kind: 'Lighthouse', stamp: 'dover' },
  mines: { label: 'Mines', kind: 'Mine', stamp: 'catalhoyuk' },
  mills: { label: 'Mills and factories', kind: 'Mill or factory', stamp: 'rothenburg' },
  bridges: { label: 'Bridges and dams', kind: 'Bridge or dam', stamp: 'irongates' },
  railways: { label: 'Railways', kind: 'Railway', stamp: 'irongates' },
  science: { label: 'Science and space', kind: 'Science', stamp: 'montblanc' },
  historic: { label: 'Forts, camps and prisons', kind: 'Historic site', stamp: 'troy' },
  monuments: { label: 'Monuments', kind: 'Monument', stamp: 'troy' },
  museums: { label: 'Museums and theaters', kind: 'Museum or theater', stamp: 'milan' },
  mountains: { label: 'Mountains', kind: 'Mountain', stamp: 'montblanc' },
  caves: { label: 'Caves and rocks', kind: 'Rock', stamp: 'pamukkale' },
  lakes: { label: 'Lakes', kind: 'Lake', stamp: 'balaton' },
  islands: { label: 'Islands and coasts', kind: 'Island or coast', stamp: 'byblos' },
  rivers: { label: 'Rivers and falls', kind: 'River', stamp: 'goksu' },
  parks: { label: 'Wild parks', kind: 'Nature', stamp: 'karpas' },
  villages: { label: 'Tiny villages', kind: 'Village', stamp: 'rothenburg' },
  towns: { kind: 'Town', stamp: 'bruges' },
  buildings: { kind: 'Building', stamp: 'dubrovnik' },
}
export const LIKES = Object.fromEntries(Object.entries(SUBJECTS).filter(([, { label }]) => label))

// Places that have a doodle of their own, by Wikidata id
const OWN = {
  Q22647: 'troy', Q47611: 'ephesus', Q583: 'montblanc', Q105893254: 'pamukkale', Q7428276: 'pamukkale',
  Q1722: 'dubrovnik', Q18068: 'milan', Q34713: 'salzburg', Q156258: 'ohrid', Q6383: 'balaton', Q130321: 'athos',
  Q173532: 'byblos', Q12994: 'bruges', Q79857: 'konya', Q153494: 'rothenburg', Q1891: 'bologna', Q35958: 'bosphorus',
  Q192522: 'catalhoyuk', Q754785: 'dover', Q173474: 'tarnovo', Q207376: 'irongates', Q217125: 'iznik',
}

/** Both take the subjects of a place, the one that fits best first */
export const kindOf = ([first]) => SUBJECTS[first]?.kind ?? 'Place'
export const stampFor = (qid, [first]) => OWN[qid] ?? SUBJECTS[first]?.stamp ?? 'dubrovnik'

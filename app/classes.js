// Wikidata class (P31 "instance of") -> Strambo tags and a weight.
// Weight scales notability: >1 for things that make a good story from the
// window (castles, battles, volcanoes), <1 for generic municipalities.
// Unknown classes get DEFAULT. EXCLUDE drops the item entirely.

export const DEFAULT = { tags: ['other'], w: 0.75 }

const C = (w, ...tags) => ({ w, tags })

export const CLASSES = {
  // Settlements
  Q5119: C(1.1, 'city'), // capital
  Q1549591: C(1.0, 'city'), // big city
  Q515: C(1.0, 'city'), // city
  Q1637706: C(1.0, 'city'), // city with millions
  Q200250: C(1.0, 'city'), // metropolis
  Q3957: C(0.8, 'city'), // town
  Q486972: C(0.6, 'city'), // human settlement
  Q532: C(0.5, 'city'), // village
  Q484170: C(0.55, 'city'), // commune of France
  Q747074: C(0.55, 'city'), // comune of Italy
  Q262166: C(0.55, 'city'), // municipality of Germany
  Q42744322: C(0.75, 'city'), // urban municipality of Germany
  Q70208: C(0.55, 'city'), // municipality of Switzerland
  Q2039348: C(0.55, 'city'), // municipality of the Netherlands
  Q2074737: C(0.55, 'city'), // municipality of Spain
  Q1529096: C(0.45, 'city'), // village in Turkey
  Q667509: C(0.55, 'city'), // municipality of Austria
  Q493522: C(0.55, 'city'), // municipality of Belgium
  Q1093829: C(0.75, 'city'), // city in the United States
  Q15284: C(0.5, 'city'), // municipality
  Q1115575: C(0.6, 'city'), // civil parish
  Q1187811: C(0.65, 'city'), // college town

  // History, war, architecture, religion
  Q178561: C(1.3, 'history', 'war'), // battle
  Q188055: C(1.2, 'history', 'war'), // siege
  Q2001676: C(1.1, 'history', 'war'), // offensive
  Q645883: C(1.1, 'history', 'war'), // military operation
  Q23413: C(1.2, 'history', 'architecture'), // castle
  Q57821: C(1.15, 'history', 'architecture', 'war'), // fortification
  Q1785071: C(1.1, 'history', 'war'), // fort
  Q16560: C(1.1, 'architecture', 'history'), // palace
  Q2977: C(1.15, 'architecture', 'religion'), // cathedral
  Q163687: C(1.0, 'architecture', 'religion'), // basilica
  Q16970: C(0.8, 'architecture', 'religion'), // church building
  Q44613: C(1.05, 'religion', 'history'), // monastery
  Q160742: C(1.05, 'religion', 'history'), // abbey
  Q32815: C(1.0, 'religion', 'architecture'), // mosque
  Q839954: C(1.25, 'history'), // archaeological site
  Q15661340: C(1.25, 'history'), // ancient city
  Q109607: C(1.1, 'history'), // ruins
  Q4989906: C(0.85, 'history'), // monument
  Q5003624: C(0.85, 'history', 'war'), // memorial
  Q11303: C(0.9, 'architecture'), // skyscraper
  Q12280: C(0.85, 'architecture'), // bridge
  Q39715: C(0.8, 'architecture'), // lighthouse
  Q33506: C(0.85, 'culture'), // museum
  Q207694: C(0.85, 'culture'), // art museum
  Q1081138: C(0.9, 'history'), // historic site
  Q74047: C(1.15, 'history'), // ghost town
  Q852190: C(1.15, 'history', 'water'), // shipwreck
  Q820477: C(0.95, 'history'), // mine

  // Landscape, nature, water
  Q8502: C(1.1, 'landscape'), // mountain
  Q207326: C(1.1, 'landscape'), // summit
  Q8072: C(1.3, 'landscape', 'science'), // volcano
  Q212057: C(1.3, 'landscape', 'science'), // stratovolcano
  Q55818: C(1.3, 'landscape', 'science'), // impact crater
  Q46831: C(1.0, 'landscape'), // mountain range
  Q35666: C(1.2, 'landscape', 'nature'), // glacier
  Q150784: C(1.2, 'landscape'), // canyon
  Q39816: C(1.0, 'landscape'), // valley
  Q133056: C(1.0, 'landscape'), // mountain pass
  Q23397: C(1.0, 'water', 'landscape'), // lake
  Q131681: C(0.9, 'water'), // reservoir
  Q4022: C(0.75, 'water'), // river
  Q34038: C(1.0, 'water', 'nature'), // waterfall
  Q23442: C(1.05, 'water', 'landscape'), // island
  Q39594: C(0.9, 'water'), // bay
  Q37901: C(1.15, 'water', 'history'), // strait
  Q165: C(0.9, 'water'), // sea
  Q40080: C(0.85, 'water', 'landscape'), // beach
  Q185113: C(1.0, 'landscape'), // cape
  Q46169: C(1.1, 'nature'), // national park
  Q179049: C(0.9, 'nature'), // nature reserve
  Q473972: C(0.9, 'nature'), // protected area
  Q12323: C(0.95, 'science'), // dam
  Q134447: C(0.9, 'science'), // nuclear power plant
}

export const EXCLUDE = new Set([
  'Q1248784', // airport
  'Q644371', // international airport
  'Q55488', // railway station
  'Q4830453', // business
  'Q6881511', // enterprise
  'Q891723', // public company
  'Q476028', // association football club
  'Q27686', // hotel
  'Q16917', // hospital
  'Q3914', // school
  'Q9842', // primary school
  'Q34442', // road
  'Q46622', // controlled-access highway
  'Q79007', // street
  'Q174782', // square
  'Q22698', // park (urban)
  'Q13406463', // Wikimedia list article
  'Q4167410', // disambiguation page
  'Q5', // human
  'Q34770', // language
  'Q1288568', // modern language
  'Q33742', // natural language
  'Q41710', // ethnic group
  'Q1802963', // mansion (usually private, many tiny ones)
  'Q123705', // neighbourhood
  'Q2983893', // quarter
])

export const WORLD_HERITAGE = 'Q9259'

export function classify(instanceIds) {
  if (instanceIds.some((q) => EXCLUDE.has(q))) return null
  let best = null
  const tags = new Set()
  for (const q of instanceIds) {
    const c = CLASSES[q]
    if (!c) continue
    c.tags.forEach((t) => tags.add(t))
    if (!best || c.w > best.w) best = c
  }
  if (!best) return { ...DEFAULT, tags: [...DEFAULT.tags] }
  return { w: best.w, tags: [...tags] }
}

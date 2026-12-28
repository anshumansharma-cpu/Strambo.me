// Which sentence about a place is worth telling. Wikipedia opens with what a place is; this looks for what is odd about it.

const ODD = [
  [/\b(only|never|no one|nobody|nowhere|unlike|despite|although|even though|instead|rather than|except)\b/i, 2],
  [/\b(oldest|largest|smallest|longest|shortest|tallest|deepest|highest|lowest|northernmost|southernmost|driest|wettest|coldest|hottest|first|last|earliest|record)\b/i, 1.5],
  [/\b(secret|hidden|ghost|haunted|legend|myth|curse|treasure|pirates?|smugglers?|smuggling|stolen|stole|robbed|heist|hoax|mistaken|mistakenly|accident(al|ally)?|forgotten|mysterious|mystery|disappeared|vanished|unexplained)\b/i, 2.5],
  [/\b(abandoned|deserted|uninhabited|submerged|flooded|drowned|buried|destroyed|burned|burnt|collapsed|rebuilt|swallowed|sank|exiled?|escaped|besieged|banned|outlawed|refused|rebel|revolt)\b/i, 1.5],
  [/\b(moved|relocated|renamed|bounced|swapped|traded|sold|bought|won|lost|bet|disputed|claimed|seceded|declared|independent)\b/i, 1],
  [/\b(before|until|after|because|so that|but|while|yet|once|nearly|almost|more than|fewer than|every year|each year|still)\b/i, 0.8],
  [/\b(gold|silver|meteorite|dinosaurs?|fossils?|mammoths?|whales?|elephants?|camels?|bears?|wolves|cats?|dogs?|goats?|monkeys?|giant|volcano|eruption|earthquake|spies|spy|nuclear|rocket|ufo|film|filmed|festival|monks?|kings?|queen|emperor|tomb|skull|bones|mummies)\b/i, 1],
  [/\b1\d{3}\b|\bBC\b/, 0.6],
  [/["“]/, 0.4],
]
const DULL = [
  [/^\W*(the )?[^,.]{0,60}\b(is|was|are) (a|an|the|one of the)\b[^.]{0,50}\b(city|town|village|commune|municipality|settlement|county seat|capital|district|community|river|lake|mountain|island|region|province|metropolis|suburb|place|port|castle|church|building|museum|bridge)\b/i, 3.5],
  [/\b(is|are|lies|sits) (located|situated|bordered|divided|part of|served|home to)\b|\blocated (in|on|at|about|near)\b/i, 2.5],
  [/\b(population|census|inhabitants|households|median|per cent|percent|demographics|GDP|economy|tourists?|tourism|unemployment)\b/i, 2],
  [/\b(km2|sq mi|square (miles|kilomet)|metres above|meters above|above sea level|coordinates|UTC|climate|Köppen|precipitation|temperature|km\/h|mph)\b/i, 2.5],
  [/\b(airport|railway station|highway|motorway|bus|metro line|university|league|football|stadium|championship|hospital|headquarters|company|companies|airline)\b/i, 1.5],
  [/\b(municipality|administrative|arrondissement|sister cit|twinned|mayor|council|zip code|postal)\b/i, 1.5],
  [/\b(also known as|is known as|known for|named after|the name|etymology|derives? from|pronounced|spelled|see also)\b/i, 1],
  [/\b(world heritage|heritage (site|list)|inducted|listed (as|by|on)|protected area|studies|researchers|TV|television|episode|series|video game|season|hypothesi[sz]ed|Minist(ry|er)|venue|formation)\b/i, 1.5],
  [/\b(murder(ed|s)?|rap(ed?|ist)|suicides?|genocide|massacre[ds]?|sexual|child abuse|terroris[mt]|plane crash|crashed|hijack\w*)\b/i, 6], // not on a plane
]
// A sentence that leans on the one before it does not stand alone
const LEANS = /^\W*(he|she|they|his|her|their|these|those|this|that|such|there|here|however|moreover|furthermore|additionally|in addition|also|another|others|both|as a result|therefore|thus|then|later|meanwhile|similarly|for example|the (former|latter|company|game|film|book|song|team|author|report|study|name|city|town))\b/i

/** How odd a sentence is: 0 is dull, 4 and up is worth telling */
export function oddness(sentence) {
  let score = 0
  for (const [words, worth] of ODD) if (words.test(sentence)) score += worth
  for (const [words, cost] of DULL) if (words.test(sentence)) score -= cost
  return score
}

/** The most surprising sentence of a text that makes sense alone, or null when nothing stands out */
export function factIn(paragraphs, name) {
  const base = name.replace(/\s*[,(].*$/, '')
  const words = base.split(/[\s-]+/).filter((word) => word.length > 3)
  let best = null
  paragraphs.forEach((paragraph, at) => {
    for (const { segment } of sentences(paragraph)) {
      const text = segment.trim()
      if (text.length < 60 || text.length > 260 || LEANS.test(text) || !/^["“]?[\p{Lu}\d]/u.test(text) || !/[.!]["”)]?$/.test(text)) continue
      if ((text.match(/;/g) ?? []).length || (text.match(/,/g) ?? []).length > 5 || /[ˈːəʁɛɔʊʃʒθðŋ]|\[|\bISBN\b/.test(text)) continue
      const named = text.includes(base) || words.some((word) => text.includes(word))
      const score = oddness(text) + (named ? 2 : 0) - Math.min(1, at * 0.02)
      if (!best || score > best.score) best = { text, score }
    }
  })
  return best && best.score >= 3.5 ? best.text : null
}

function sentences(text) {
  if (!('Segmenter' in Intl)) return text.split(/(?<=[.!?])\s+(?=[\p{Lu}"“])/u).map((segment) => ({ segment }))
  // It splits after abbreviations now and then, so those go back together
  const out = []
  for (const { segment } of new Intl.Segmenter('en', { granularity: 'sentence' }).segment(text)) {
    if (out.length && /(\b(St|Mt|Dr|Mr|Mrs|Ms|ca|c|cf|No|vs|Jr|Sr|Lt|Col|Gen|Capt|Ft)|\b\p{Lu})\.\s*$/u.test(out.at(-1).segment)) out.at(-1).segment += segment
    else out.push({ segment })
  }
  return out
}

/** The same for an article in blocks (see article.js) */
export function factInArticle(blocks, name) {
  const paragraphs = blocks.filter((block) => block.type === 'p').map((block) => block.parts.map((part) => (typeof part === 'string' ? part : part[0])).join(''))
  return factIn(paragraphs, name)
}

"""Builds data/facts.json.gz: surprising facts about places, from Wikipedia's "Did you know" archive.

Wikipedia's editors have picked a handful of surprising facts from new articles every day since 2004, many of them
about places that few people look up. This keeps the ones about something with a spot on the map.

    python3 tools/facts/build.py <folder>

The folder keeps what was downloaded, so that a stopped run can go on. Text: Wikipedia, CC BY-SA 4.0.
"""
import datetime, gzip, html, json, pathlib, re, sys, time, urllib.error, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor

ROOT = pathlib.Path(__file__).resolve().parents[2]
FOLDER = pathlib.Path(sys.argv[1])
AGENT = {'User-Agent': 'StramboPlaces/1.0 (https://strambo.me)'}
MONTHS = 'January February March April May June July August September October November December'.split()
LONGEST = 240
# Not something to read on a plane
GRIM_TITLE = re.compile(r'\b(murders?|killings?|deaths?|disappearance|shootings?|assassination|execution|lynching|bombings?|attacks?|massacres?|crash|collision|hijacking|kidnapping|riots?|genocide|rape|Flight \w*\d+)\b', re.I)
GRIM = re.compile(r"\b(murder(ed|er|ers|s)?|rap(e|ed|ist)|suicides?|hanged himself|hanged herself|sexual\w*|sex|porn\w*|genital\w*|bras|breasts?|penis\w*|vagina\w*|lynch\w*|child abuse|paedophil\w*|terroris[mt]s?|hijack\w*|missing (child|girl|boy|woman)\w*|crashed|air crash|plane crash|decapitat\w*|genocide|famine|severed heads?|buried people alive|(were|people) killed)\b", re.I)
STALE = re.compile(r'\b(scheduled to|is expected to|are expected to|will be|is planned|are planned|upcoming|currently|is \d+ years old|this year|last year|today|to be (?:demolished|built|completed))\b', re.I)


def get(url, data=None, headers={}):
    for attempt in range(6):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, data, {**AGENT, **headers}), timeout=70) as answer:
                return answer.read().decode()
        except urllib.error.HTTPError as error:
            if error.code == 404:
                return ''
            time.sleep(int(error.headers.get('retry-after') or 0) or 20 * (attempt + 1))
        except OSError:
            time.sleep(10 * (attempt + 1))
    raise SystemExit(f'No answer from {url[:80]}')


def archive():
    """The text of every month of the archive"""
    (FOLDER / 'raw').mkdir(parents=True, exist_ok=True)
    now = datetime.date.today()
    months = [f'{year}/{month}' for year in range(now.year, 2003, -1) for number, month in enumerate(MONTHS, 1) if (year, number) < (now.year, now.month)]
    file = lambda month: FOLDER / 'raw' / f"{month.replace('/', '-')}.txt"
    waiting = [month for month in months if not file(month).exists()]
    for start in range(0, len(waiting), 12):
        pages = '\n'.join(f'Wikipedia:Did you know archive/{month}' for month in waiting[start:start + 12])
        form = urllib.parse.urlencode({'title': 'Special:Export', 'pages': pages, 'curonly': '1'}).encode()
        for page in re.findall(r'<page>.*?</page>', get('https://en.wikipedia.org/w/index.php', form), re.S):
            title, text = re.search(r'<title>[^<]*archive/([^<]+)</title>', page), re.search(r'<text[^>]*>(.*?)</text>', page, re.S)
            if title and text:
                file(title[1]).write_text(html.unescape(text[1]))
        time.sleep(6)
    for month in months:
        if file(month).exists():
            yield file(month).read_text()


TEMPLATES = [
    (r"\{\{`s\}\}|\{\{'s\}\}|\{\{`\}\}s", '’s'), (r"\{\{`\}\}|\{\{'\}\}", '’'), (r"('{3,5})'s\b", r'\1’s'), (r'\{\{-\?\}\}', ''), (r'\{\{(?:nbsp|space|spaces)\}\}', ' '),
    (r'\{\{(?:snd|spnd|spaced ndash|ndash|en dash)\}\}', ' – '), (r'\{\{(?:mdash|em dash)\}\}', '—'),
    (r'\{\{(?:nowrap|nobr|nobreak|nbsp|abbr|small|sic|as of|circa|c\.|ill|interlanguage link|USS|HMS|SS|ship|lang\|[\w-]+|transl\|\w+|transliteration\|\w+|native name\|\w+)\|([^{}|]*)[^{}]*\}\}', r'\1'),
    (r'\{\{(?:convert|cvt)\|([\d.,]+)\|([\w ]+)[^{}]*\}\}', r'\1 \2'), (r'\{\{(?:US\$|USD)\|([^{}|]*)[^{}]*\}\}', r'$\1'),
    (r'\{\{(?:£|GBP)\|([^{}|]*)[^{}]*\}\}', r'£\1'), (r'\{\{(?:frac)\|(\d+)\|(\d+)\}\}', r'\1/\2'),
]


def clean(text):
    text = re.sub(r'<!--.*?-->|<ref.*?(?:/>|</ref>)|</?\w[^>]*>', '', text)
    for pattern, new in TEMPLATES:
        text = re.sub(pattern, new, text, flags=re.I)
    # Notes that only make sense beside the picture on Wikipedia's front page
    text = re.sub(r"\s*(?:''+)?\((?:[^()]*\b)?(?:pictured|shown|illustrated|depicted|seen|example|audio|video|featured|(?:diploma|image|photo|map|logo|poster|building|site|view)\s\w+)\b[^()]*\)(?:''+)?", '', text, flags=re.I)
    text = re.sub(r'\[\[(?:[^\[\]|]*\|)?([^\[\]|]*)\]\]', r'\1', text)
    text = re.sub(r'\[https?:\S+ ([^\]]*)\]', r'\1', text)
    text = html.unescape(re.sub(r"'{2,5}", '', text)).replace('\u00a0', ' ').replace('\u200b', '').replace('’', "'")
    return re.sub(r'\s+([,.;:?])', r'\1', re.sub(r'\s+', ' ', text)).strip()


def hooks(page):
    """[title of the article, fact]"""
    joking = False
    for line in page.splitlines():
        if line.startswith('=='):
            joking = bool(re.search(r'\b1 April\b|\bApril 1\b', line))
        match = re.match(r'\*+\s*(?:\.{2,4}|…)\s*(?:that\b)(.*)', line)
        if not match or joking:
            continue
        body = match.group(1)
        # The article is the link in bold, or the link around the words in bold
        bold = re.findall(r"'''+\s*(?:\{\{[^{}]*\|)?\[\[([^\[\]|#]+)", body) + re.findall(r"\[\[([^\[\]|#]+)\|'''", body)
        fact = clean(body)
        fact = re.sub(r'\s*\?\s*$', '', fact).lstrip(' ,')
        if not bold or not 40 <= len(fact) <= LONGEST or re.search(r'[{}\[\]|]|\?', fact) or GRIM.search(fact) or STALE.search(fact):
            continue
        fact = fact[0].upper() + fact[1:]
        for title in dict.fromkeys(bold):
            title = html.unescape(title).replace('_', ' ').strip()
            if not GRIM_TITLE.search(title) and not re.match(r'(?:File|Image|Category|Wikipedia|WP|:)', title):
                yield title[0].upper() + title[1:], fact.rstrip('.') + ('' if fact.endswith(('.', '!', '."')) else '.')


def places(titles):
    """title: [qid, lon, lat, sitelinks, classes, heritage] for the articles about something with a spot on the map"""
    file = FOLDER / 'places.json'
    known = json.loads(file.read_text()) if file.exists() else {}
    waiting = [title for title in titles if title not in known]
    def look(batch):
        values = ' '.join(json.dumps(title, ensure_ascii=False) + '@en' for title in batch)
        query = f'''SELECT ?t ?i (SAMPLE(?p) AS ?c) (SAMPLE(?n) AS ?l) (GROUP_CONCAT(DISTINCT STRAFTER(STR(?k), "entity/Q")) AS ?ks) (GROUP_CONCAT(DISTINCT STRAFTER(STR(?h), "entity/")) AS ?hs) WHERE {{
          VALUES ?t {{ {values} }}
          ?a schema:name ?t ; schema:isPartOf <https://en.wikipedia.org/> ; schema:about ?i .
          ?i wdt:P625 ?p ; wikibase:sitelinks ?n .
          OPTIONAL {{ ?i wdt:P31 ?k }} OPTIONAL {{ ?i wdt:P1435 ?h }}
        }} GROUP BY ?t ?i'''
        answer = json.loads(get('https://query.wikidata.org/sparql', urllib.parse.urlencode({'query': query}).encode(), {'Accept': 'application/sparql-results+json'}))
        found = {}
        for row in answer['results']['bindings']:
            point = re.match(r'Point\((\S+) (\S+)\)', row['c']['value'])
            if point:
                found[row['t']['value']] = [int(row['i']['value'].rsplit('/Q')[-1]), round(float(point[1]), 4), round(float(point[2]), 4), int(row['l']['value']),
                                            [int(k) for k in row.get('ks', {}).get('value', '').split() if k.isdigit()], int('Q9259' in row.get('hs', {}).get('value', '').split())]
        return {title: found.get(title) for title in batch}

    batches = [waiting[start:start + 250] for start in range(0, len(waiting), 250)]
    with ThreadPoolExecutor(4) as pool:  # Wikidata allows five at a time
        for number, found in enumerate(pool.map(look, batches), 1):
            known.update(found)
            if number % 10 == 0 or number == len(batches):
                file.write_text(json.dumps(known, ensure_ascii=False))
                print(number, 'of', len(batches), sum(1 for place in known.values() if place), 'places', flush=True)
    return known


if __name__ == '__main__':
    facts = {}
    for page in archive():
        for title, fact in hooks(page):
            facts.setdefault(title, fact)
    print(len(facts), 'facts', flush=True)
    known = places(list(facts))
    rows, seen = [], set()
    for title, fact in facts.items():
        place = known.get(title)
        # One fact can come with two articles, and the first is enough
        if place and place[0] not in seen and place[3] < 200:
            seen.add(place[0])
            rows.append([*place, title, fact])
    data = json.dumps({'source': 'Wikipedia, Did you know archive, CC BY-SA 4.0', 'fields': ['qid', 'lon', 'lat', 'sitelinks', 'instances', 'worldHeritage', 'title', 'fact'], 'items': rows}, ensure_ascii=False, separators=(',', ':'))
    (ROOT / 'data/facts.json.gz').write_bytes(gzip.compress(data.encode(), 9, mtime=0))
    print(len(rows), 'facts about places')

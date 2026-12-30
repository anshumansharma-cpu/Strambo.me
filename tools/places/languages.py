"""Adds places that have an article in another Wikipedia, but none in the English one.

First put three files for each language from https://dumps.wikimedia.org/<language>wiki/latest/ in the folder, as
<language>-geo_tags.sql.gz, <language>-page.sql.gz and <language>-page_props.sql.gz (6 GB for all of them).

    python3 tools/places/languages.py /tmp/places
"""
import glob
import json
import os
import re
import subprocess
import sys
from http.client import HTTPException
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor

from pull import AT_ONCE, ask

QUOTED = rb"'((?:[^'\\]|\\.)*)'"
READ = 4000  # bytes of article source, more than for an English one: a summary needs something to sum up
# Letters that take two or three bytes each
WIDE = {**dict.fromkeys('ru uk bg sr mk be el he ar fa hy ur kk ky tt ba cv mn'.split(), 1.7), **dict.fromkeys('ja zh ko th hi ka ta ml bn te mr kn si my km'.split(), 2.0)}


def rows(file, pattern):
    unzip = subprocess.Popen(['zcat', file], stdout=subprocess.PIPE)
    find = re.compile(pattern).match
    for line in unzip.stdout:
        found = find(line)
        if found:
            yield found.groups()
    if unzip.wait():
        raise SystemExit(f'{file} is not complete')


def text(raw):
    return re.sub(rb'\\(.)', rb'\1', raw).decode('utf-8', 'replace')


def one(job):
    folder, lang = job
    file = lambda table: os.path.join(folder, f'{lang}-{table}.sql.gz')
    spots = {int(page): (float(lon), float(lat)) for page, lat, lon in rows(file('geo_tags'), rb"\(\d+,(\d+),'earth',1,(-?[\d.]+),(-?[\d.]+),")
             if -90 < float(lat) < 90 and -180 <= float(lon) < 180}
    ids = {int(page): text(q) for page, q in rows(file('page_props'), rb"\((\d+),'wikibase_item'," + QUOTED) if int(page) in spots}
    floor = READ * WIDE.get(lang, 1)
    out = []
    for page, title, length in rows(file('page'), rb"\((\d+),0," + QUOTED + rb",0,\d,[\d.e-]+,'\d+',(?:'\d+'|NULL),\d+,(\d+),"):
        page = int(page)
        if page in ids and int(length) >= floor:
            out.append([ids[page], *spots[page], text(title).replace('_', ' '), int(int(length) / WIDE.get(lang, 1))])
    return lang, len(spots), out


def main(folder):
    first = os.path.join(folder, 'articles.json')
    found = json.load(open(first)) if os.path.exists(first) else {}  # each place once, in the language with the longest article
    langs = [] if found else sorted({os.path.basename(name).split('-')[0] for name in glob.glob(os.path.join(folder, '*-geo_tags.sql.gz'))} - {'enwiki'})
    with ProcessPoolExecutor() as pool:
        for lang, spots, places in pool.map(one, [(folder, lang) for lang in langs]):
            print(lang, spots, 'with coordinates,', len(places), 'long enough', flush=True)
            for qid, lon, lat, title, length in places:
                if qid not in found or found[qid][4] < length:
                    found[qid] = [lang, lon, lat, title, length]
    with open(first, 'w') as out:
        json.dump(found, out, ensure_ascii=False)
    have = {row[0] for name in glob.glob(os.path.join(folder, 'boxes', '*.json')) for row in json.load(open(name))}
    found = {q: place for q, place in found.items() if q not in have and not by_robot(*place)}
    print(len(found), 'places without an English article', flush=True)

    # What Wikidata knows about them, in parts that stay in the folder: [English name, a few words, kinds, languages, heritage]
    os.makedirs(os.path.join(folder, 'languages'), exist_ok=True)
    known = {}
    for name in glob.glob(os.path.join(folder, 'languages', '*.json')):
        known.update(json.load(open(name)))
    for q in found.keys() & known.keys():
        found[q] = found[q][:5] + known[q]
    todo = sorted(found.keys() - known.keys(), key=lambda q: -found[q][4])
    print(len(todo), 'to look up', flush=True)

    def patient(query):
        for left in range(4, 0, -1):
            try:
                return ask(query)
            except (OSError, HTTPException, ValueError):  # cut off or too slow this time
                if left == 1:
                    raise

    def look(start):
        batch = todo[start:start + 400]
        file = os.path.join(folder, 'languages', f'{batch[0]}.json')
        told = {q: ['', '', [], 1, []] for q in batch}
        values = 'VALUES ?i { %s }' % ' '.join('wd:' + q for q in batch)
        value = lambda row, key: row.get(key, {}).get('value', '')
        for row in patient(f'SELECT ?i ?n ?k ?h WHERE {{ {values} ?i wikibase:sitelinks ?n . OPTIONAL {{ ?i wdt:P31 ?k }} OPTIONAL {{ ?i wdt:P1435 ?h }} }}'):
            place = told[value(row, 'i').split('/')[-1]]
            place[3] = int(value(row, 'n'))
            for at, key in ((2, 'k'), (4, 'h')):
                kind = value(row, key).split('/')[-1]
                if kind and kind not in place[at]:
                    place[at].append(kind)
        labels = {}
        for row in patient(f'SELECT ?i ?l ?d WHERE {{ {values} {{ ?i rdfs:label ?l . FILTER(LANG(?l) IN ("en", "mul", "de", "fr", "es", "nl", "pl")) }} UNION {{ ?i schema:description ?d . FILTER(LANG(?d) = "en") }} }}'):
            q = value(row, 'i').split('/')[-1]
            if 'd' in row:
                told[q][1] = value(row, 'd')
            else:
                labels.setdefault(q, {})[row['l']['xml:lang']] = value(row, 'l')
        for q, names in labels.items():
            told[q][0] = next(names[key] for key in ('en', 'mul', 'de', 'fr', 'es', 'nl', 'pl') if key in names)
        with open(file, 'w') as out:
            json.dump(told, out, ensure_ascii=False)
        return told
    done = 0
    with ThreadPoolExecutor(AT_ONCE) as pool:
        for told in pool.map(look, range(0, len(todo), 400)):
            for q, more in told.items():
                found[q] += more
            done += 1
            if done % 100 == 0:
                print(done * 400, flush=True)
    with open(os.path.join(folder, 'languages.json'), 'w') as out:
        json.dump(found, out, ensure_ascii=False)


# Robots wrote about every lake and hamlet of the world in some Wikipedias: only numbers, and nothing to tell
HOME = {'sr': (13, 40, 24, 48), 'sv': (4, 54, 32, 71), 'vi': (102, 8, 110, 24), 'tt': (46, 53, 55, 57), 'uz': (55, 37, 74, 46), 'ms': (95, -5, 120, 8), 'kk': (46, 40, 88, 56),
        'ky': (69, 39, 81, 44), 'ba': (53, 51, 60, 57), 'cv': (45, 54, 49, 57), 'ur': (60, 23, 78, 37), 'ast': (-9.5, 41, -2, 45), 'lmo': (8, 44, 12, 47), 'nn': (4, 57, 32, 81), 'te': (0, 0, 0, 0)}


def by_robot(lang, lon, lat, title, length):
    if lang not in HOME:
        return False
    west, south, east, north = HOME[lang]
    return length < 6000 or not (west < lon < east and south < lat < north)


if __name__ == '__main__':
    main(sys.argv[1])

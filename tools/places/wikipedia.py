"""Adds what Wikidata does not know: articles that carry their own coordinates, and how long every article is.

Run it after pull.py, with the same folder. First put these files from https://dumps.wikimedia.org/enwiki/latest/
in it (3 GB): enwiki-latest-geo_tags.sql.gz, enwiki-latest-page.sql.gz and enwiki-latest-page_props.sql.gz

    python3 tools/places/wikipedia.py /tmp/places
"""
import glob
import json
import os
import re
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor

from pull import AT_ONCE, ask

QUOTED = rb"'((?:[^'\\]|\\.)*)'"


def rows(folder, table, pattern):
    unzip = subprocess.Popen(['zcat', os.path.join(folder, f'enwiki-latest-{table}.sql.gz')], stdout=subprocess.PIPE)
    find = re.compile(pattern).match
    for line in unzip.stdout:
        found = find(line)
        if found:
            yield found.groups()
    if unzip.wait():
        raise SystemExit(f'The {table} file is not complete')


def text(raw):
    return re.sub(rb'\\(.)', rb'\1', raw).decode('utf-8', 'replace')


def main(folder):
    boxes = os.path.join(folder, 'boxes')
    have, titles = set(), set()
    for name in glob.glob(os.path.join(boxes, '*.json')):
        if not name.endswith('wikipedia.json'):
            for row in json.load(open(name)):
                have.add(row[0])
                titles.add(row[3])
    print(len(have), 'from Wikidata', flush=True)

    spots = {int(page): (float(lon), float(lat)) for page, lat, lon in rows(folder, 'geo_tags', rb"\(\d+,(\d+),'earth',1,(-?[\d.]+),(-?[\d.]+),")
             if -90 <= float(lat) <= 90 and -180 <= float(lon) <= 180}
    lengths, extra = {}, {}
    for page, title, length in rows(folder, 'page', rb"\((\d+),0," + QUOTED + rb",0,\d,[\d.e-]+,'\d+',(?:'\d+'|NULL),\d+,(\d+),"):
        title = text(title).replace('_', ' ')
        if title in titles:
            lengths[title] = int(length)
        elif int(page) in spots:
            lengths[title] = int(length)
            extra[int(page)] = title
    print(len(spots), 'articles with coordinates,', len(extra), 'not matched by title', flush=True)
    with open(os.path.join(folder, 'lengths.json'), 'w') as out:
        json.dump(lengths, out)

    ids = {text(q): int(page) for page, q in rows(folder, 'page_props', rb"\((\d+),'wikibase_item'," + QUOTED) if int(page) in extra}
    todo = sorted(set(ids) - have)
    print(len(todo), 'that Wikidata has no place for', flush=True)

    def look(batch):
        found = {q: [q, 'Point(%s %s)' % spots[ids[q]], 1, extra[ids[q]], [], []] for q in batch}
        for row in ask('SELECT ?i ?n ?k ?h WHERE { VALUES ?i { %s } ?i wikibase:sitelinks ?n . OPTIONAL { ?i wdt:P31 ?k } OPTIONAL { ?i wdt:P1435 ?h } }' % ' '.join('wd:' + q for q in batch)):
            place = found[row['i']['value'].split('/')[-1]]
            place[2] = int(row['n']['value'])
            for key, at in (('k', 4), ('h', 5)):
                value = row.get(key, {}).get('value', '').split('/')[-1]
                if value and value not in place[at]:
                    place[at].append(value)
        return list(found.values())
    with ThreadPoolExecutor(AT_ONCE) as pool:
        places = [place for batch in pool.map(look, [todo[i:i + 400] for i in range(0, len(todo), 400)]) for place in batch]
    with open(os.path.join(boxes, 'wikipedia.json'), 'w') as out:
        json.dump(places, out)


if __name__ == '__main__':
    main(sys.argv[1])

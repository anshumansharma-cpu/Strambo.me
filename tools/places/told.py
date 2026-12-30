"""Adds places from open lists that have a story of their own: ancient places from Pleiades, written by historians,
what is written on plaques and roadside markers, from Open Plaques, and Ireland's inventories (run ireland.py first).

First put these in the folder: places.csv (data/gis/ in the file at https://zenodo.org/records/14828116) as pleiades.csv,
and the CSV of all plaques from https://openplaques.org/data as plaques.csv

    python3 tools/places/told.py /tmp/places
"""
import csv
import html
import json
import os
import re
import sys

csv.field_size_limit(10 ** 9)
MOST = 1500  # letters


def tidy(text):
    text = html.unescape(re.sub(r'<[^>]+>', ' ', text))
    text = re.sub(r'\s+([,.;:])', r'\1', re.sub(r'\s+', ' ', text)).strip()
    return text if len(text) <= MOST else re.sub(r'\s\S*$', '…', text[:MOST])


def table(folder, name):
    file = os.path.join(folder, name)
    return csv.DictReader(open(file, encoding='utf-8-sig')) if os.path.exists(file) else []


def ancient(folder):
    for row in table(folder, 'pleiades.csv'):
        words = row['description']
        if row['location_precision'] != 'precise' or len(words) < 80 or 'BAtlas' in words or re.search(r'unlocated|Barrington', words, re.I):
            continue
        if re.search(r'\b(river|region|people|tribe|tribus|sea|gulf|mountains|province|road|via)\b', words[:70] + ' ' + row['title'], re.I):  # too large to have one spot
            continue
        more = tidy(row['details'])
        if len(more) > 60 and 'Barrington' not in more and more not in words:
            words += ' ' + more
        name = re.split(r'[/;(]', row['title'])[0].strip()
        if name in ('Schloss', 'Burg'):
            continue
        yield [row['id'], float(row['representative_longitude']), float(row['representative_latitude']), name, '', tidy(words)]


def plaques(folder):
    for row in table(folder, 'plaques.csv'):
        words = tidy(row['inscription'])
        if not row['latitude'] or not row['longitude'] or row['language'] not in ('English', '') or len(words) < 140 or re.search(r'loving memory|this (bench|seat|tree)', words, re.I):
            continue
        name = re.sub(r'\s+(\w+ )?plaque$', '', row['title'])
        if '№' in name or len(name) > 60:
            first = re.match(r'([^.:!?]{4,45})[.:!?] ', words)  # markers open with their title
            name = first[1] if first else row['lead_subject_name'] or f"Marker in {row['area'].split(',')[0]}"
        if name.isupper():
            name = name.title().replace("'S", "'s")
        if re.match(re.escape(name) + r'[.:!?] \S.{80}', words, re.I):  # no need to say it twice
            words = words[len(name) + 2:]
        yield [row['id'], float(row['longitude']), float(row['latitude']), name[:70], row['area'], words]


def lines(folder, name):
    file = os.path.join(folder, name)
    return map(json.loads, open(file)) if os.path.exists(file) else []


def buildings(folder):
    for row in lines(folder, 'buildings.jsonl'):
        name = (row['NAME'] or '').strip()
        words = tidy(row['APPRAISAL'])
        county = re.search(r'county=(\w+)', row['WEBSITE_LINK'] or '')
        if not name or not row['LATITUDE'] or len(words) < 200 or not county:
            continue
        town = (row['TOWN'] or row['TOWNLAND'].split(',')[0].title() if row['TOWN'] or row['TOWNLAND'] else '').strip()
        kind = (row['ORIGINAL_TYPE'] or 'building').split('/')[0]
        # Hardly anywhere else has this many, so the ones of only regional importance stay in the background
        yield [f"{county[1]}/{row['REG_NO']}", row['LONGITUDE'], row['LATITUDE'], name, f"{kind} in {', '.join(filter(None, (town, 'County ' + row['COUNTY'].title())))}", words, int(row['RATING'] not in ('National', 'International'))]


DULL = re.compile(r'Ringfort|Enclosure|Fulacht|Hut site|Earthwork|Structure|Field|Burnt|Excavation|Burial|House - indet|Road|Midden|Designed|Graveslab|Architectural|Ring-ditch|Barrow|Building|Kiln|Redundant|Mound|Habitation|Pit|Furnace', re.I)


def monuments(folder):
    for row in lines(folder, 'monuments.jsonl'):
        kind = row['MONUMENT_CLASS'] or ''
        words = tidy(re.split(r'Compiled by|Date of upload|The (?:above|following) description', row['WEB_NOTES'] or '')[0])
        if DULL.match(kind) or len(words) < 300 or not row['LATITUDE']:
            continue
        kind = re.sub(r'(.*) - (unclassified|indeterminate.*)$', r'\1', kind)
        kind = re.sub(r'^(Castle|Ritual site|Megalithic tomb|Mill) - (.*)$', r'\2', kind)
        yield [row['SMRS'], row['LONGITUDE'], row['LATITUDE'], f"{kind[0].upper() + kind[1:]}, {(row['TOWNLAND'] or row['COUNTY']).split(',')[0].title()}", f"County {row['COUNTY'].title()}", words, 1]


def main(folder):
    for name, find in (('ancient', ancient), ('plaques', plaques), ('buildings', buildings), ('monuments', monuments)):
        found = [row for row in find(folder) if -180 <= row[1] < 180 and -90 < row[2] < 90 and len(row[3]) > 2]
        with open(os.path.join(folder, name + '.json'), 'w') as out:
            json.dump(found, out, ensure_ascii=False)
        print(name, len(found))


if __name__ == '__main__':
    main(sys.argv[1])

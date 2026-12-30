"""Adds the sights that travellers describe in Wikivoyage: the ones with a spot on the map and a few sentences to read.

First put enwikivoyage-latest-pages-articles.xml.bz2 from https://dumps.wikimedia.org/enwikivoyage/latest/ in the folder.

    python3 tools/places/voyage.py /tmp/places
"""
import bz2
import html
import json
import os
import re
import sys

READ = 160  # letters. Below this it is an address and a price
START = re.compile(r'\{\{\s*(see|listing)\s*\|', re.I)
MARKUP = [(re.compile(p, re.S), to) for p, to in (
    (r'<!--.*?-->', ''), (r'<ref[^>]*/>|<ref.*?</ref>', ''), (r'\[\[(?:File|Image):[^\]]*\]\]', ''), (r'\[\[[^\]|]*\|([^\]]*)\]\]', r'\1'),
    (r'\[\[([^\]]*)\]\]', r'\1'), (r'\[(?:https?:)?//\S+\s+([^\]]*)\]', r'\1'), (r'\[(?:https?:)?//\S+\]', ''),
    (r'\{\{\s*(?:km|mi|m|ft|feet|kilometers?|miles?)\s*\|([^|}]*)[^}]*\}\}', None), (r'\{\{\s*(?:lang|native name)\s*\|[^|}]*\|([^|}]*)[^}]*\}\}', r'\1'),
    (r'\{\{[^{}]*\}\}', ''), (r'<[^>]+>', ' '), (r"'{2,}", ''), (r'\s+', ' '), (r' ([,.;:)])', r'\1'), (r'\( ?\)', ''))]


def plain(text):
    text = html.unescape(text)
    for find, to in MARKUP:
        text = find.sub(to if to is not None else lambda m: m[1] + ' ' + re.match(r'\{\{\s*(\w+)', m[0])[1], text)
    return text.strip()


def fields(text, start):
    """The named values of the template that starts here"""
    depth, links, at, parts, i = 0, 0, start, [], start
    while i < len(text):
        two = text[i:i + 2]
        if two in ('{{', '}}', '[[', ']]'):
            if two == '{{': depth += 1
            elif two == '}}':
                depth -= 1
                if not depth:
                    parts.append(text[at:i])
                    break
            else: links += 1 if two == '[[' else -1
            i += 2
            continue
        if text[i] == '|' and depth == 1 and links <= 0:
            parts.append(text[at:i])
            at = i + 1
        i += 1
    else:
        return {}
    return {key.strip().lower(): value.strip() for key, eq, value in (part.partition('=') for part in parts[1:]) if eq}


def listings(file):
    title, page = '', []
    for line in bz2.open(file, 'rt', encoding='utf-8'):
        if '<title>' in line:
            title, page = html.unescape(re.search(r'<title>(.*)</title>', line)[1]), []
        elif '</page>' in line:
            text = html.unescape(''.join(page))
            if ':' not in title:
                for found in START.finditer(text):
                    values = fields(text, found.start())
                    if found[1].lower() == 'see' or values.get('type', '').lower() == 'see':
                        yield title, values
        else:
            page.append(line)


def main(folder):
    out, seen = [], set()
    for page, values in listings(os.path.join(folder, 'enwikivoyage-latest-pages-articles.xml.bz2')):
        name, words = plain(values.get('name', '')), plain(values.get('content', '') or values.get('description', ''))
        try:
            lat, lon = float(values.get('lat', '')), float(values.get('long', ''))
        except ValueError:
            continue
        key = (name, round(lat, 2), round(lon, 2))
        if len(words) < READ or not 2 < len(name) < 90 or key in seen or not (-90 < lat < 90 and -180 <= lon < 180) or not (lat or lon):
            continue
        seen.add(key)
        qid = values.get('wikidata', '')
        out.append([qid if re.fullmatch(r'Q\d+', qid) else '', lon, lat, name, page, values.get('wikipedia', ''), words])
    with open(os.path.join(folder, 'voyage.json'), 'w') as file:
        json.dump(out, file, ensure_ascii=False)
    print(len(out), 'sights,', sum(1 for row in out if row[0]), 'known to Wikidata')


if __name__ == '__main__':
    main(sys.argv[1])

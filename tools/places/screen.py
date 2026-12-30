"""Writes the sources in data/places/index.json into the page, under "It finds the places", so it names only what is there.

    python3 tools/places/screen.py
"""
import json
import os
import re

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
GUIDES = {'wikivoyage': 'Wikivoyage', 'wikidata': 'Wikidata', 'openstreetmap': 'OpenStreetMap', 'pleiades': 'Pleiades, ancient places', 'plaques': 'Open Plaques'}
INVENTORIES = {'buildings': 'Buildings of Ireland', 'monuments': 'Archaeological Survey of Ireland'}
LANGUAGES = dict(pair.split(':') for pair in '''ar:Arabic az:Azerbaijani be:Belarusian bg:Bulgarian bs:Bosnian ca:Catalan cs:Czech da:Danish de:German el:Greek es:Spanish et:Estonian
eu:Basque fa:Persian fi:Finnish fr:French gl:Galician he:Hebrew hi:Hindi hr:Croatian hu:Hungarian hy:Armenian id:Indonesian is:Icelandic it:Italian ja:Japanese ka:Georgian ko:Korean lt:Lithuanian
lv:Latvian mk:Macedonian nl:Dutch no:Norwegian pl:Polish pt:Portuguese ro:Romanian ru:Russian sk:Slovak sl:Slovenian sq:Albanian sr:Serbian sv:Swedish th:Thai tr:Turkish uk:Ukrainian zh:Chinese
ast:Asturian lb:Luxembourgish nn:Nynorsk cy:Welsh eo:Esperanto la:Latin ta:Tamil ml:Malayalam bn:Bengali ur:Urdu kk:Kazakh uz:Uzbek vi:Vietnamese ms:Malay oc:Occitan br:Breton ga:Irish fy:Frisian af:Afrikaans sw:Swahili ky:Kyrgyz tt:Tatar als:Alemannic bar:Bavarian szl:Silesian nds:Low_German hsb:Sorbian te:Telugu mr:Marathi kn:Kannada si:Sinhala my:Burmese km:Khmer mn:Mongolian fo:Faroese sco:Scots an:Aragonese sc:Sardinian scn:Sicilian vec:Venetian lmo:Lombard pms:Piedmontese ba:Bashkir cv:Chuvash'''.split())


def about(count):
    """12,345 as 12,000: the numbers go out of date a little every day"""
    size = 10 ** max(0, len(str(count)) - 2)
    return f'{count // size * size:,}'


def short(count):
    """12,345 as 12k, so that all of them fit on one screen"""
    count = int(about(count).replace(',', ''))
    return f'{count / 1e6:.1f}m' if count >= 1e6 else f'{count / 1e3:g}k' if count >= 1000 else str(count)


def main():
    folder = os.path.join(ROOT, 'data', 'places')
    index, quiet = (json.load(open(os.path.join(folder, name, 'index.json'))) for name in ('', 'quiet'))
    sources = index['sources']
    groups = [
        ('Encyclopedias', [('Wikipedia in ' + name, n) if i == 0 else (name, n) for i, (name, n) in enumerate([('English', sources['wikipedia'])] + sorted(((LANGUAGES[key].replace('_', ' '), n) for key, n in sources.get('languages', {}).items()), key=lambda pair: -pair[1]))] + ([('Wikipedia’s own lists', sources['lists'])] if sources.get('lists') else [])),
        ('Guides and maps', sorted(((label, sources[key]) for key, label in GUIDES.items() if sources.get(key)), key=lambda pair: -pair[1])),
        ('Heritage registers', sorted([*index['registers'].items(), *((label, sources[key]) for key, label in INVENTORIES.items() if sources.get(key))], key=lambda pair: -pair[1])),
    ]
    html = ''.join(f'\n              <h4>{title}</h4>\n              <ul>' + ' '.join(f'<li>{name} <b{" class=few" if n < 1000 else ""}>{short(n)}</b></li>' for name, n in items) + '</ul>' for title, items in groups if items)
    file = os.path.join(ROOT, 'index.html')
    page = open(file).read()
    page, found = re.subn(r'(<div class="sources">).*?(\n            </div>)', lambda m: m[1] + html + m[2], page, flags=re.S)
    page, told = re.subn(r'sorts through [\d,]+ places', f"sorts through {about(index['count'] + quiet['count'])} places", page)
    assert found == told == 1
    with open(file, 'w') as out:
        out.write(page)


if __name__ == '__main__':
    main()

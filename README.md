# Strambo.me

The Strambo web app: say where you are flying, see the places below, and read about them. The first screen shows real flights over real places, so it works without a flight too. Plain HTML, CSS and JavaScript with no build step, served by GitHub Pages from `main`.

- `index.html`, `style.css`: the page. The first screen is a bar with the questions along the top, the map, and a panel that asks where you are flying and then shows the flights to choose from, what you love, the list of places or one place. The answers and demonstrations are below it
- `app/`: the web app (`app.js` runs it, `worker.js` picks the places, `start.js` and `closeup.js` make the close-up maps on the first screen, `plane.js` models and paints the airliners on them, `ask.js` completes the cities you type, `tripmap.js` is the map of your flight down to the streets, `basemap.js` the views on its menu, `map.js` draws the globe with the flight list and the route without a connection, `wikipedia.js` fetches the short stories, `summary.js` asks for the paragraph about a place, `photos.js` the photos in a place's card and over the whole screen, `wish.js` reads what someone types under "What do you love?" and looks for it on Wikipedia along the route, `facts.js` finds the most surprising sentence about a place, `article.js` and `reader.js` the whole articles with their links, `preview.js` the short summary beside a link, `pdf.js` makes the PDF of a flight)
- `library/`: the buttons, map pieces and illustrations the look is built from, to copy from. Open strambo.me/library/ to see them all. The site itself does not load them
- `flight-service/`: the small service that holds the FlightAware key and gives the path a flight really flew; `wrangler.jsonc` is its Cloudflare setup
- `app/settings.js`: how close the first maps are, their tilt and more. Open strambo.me/?tune to try values with sliders
- `data/`: `featured.json` with the flights on the first screen (usual take-off in minutes after midnight UTC, and the places they pass), airports (OurAirports), airline names (Wikidata), every place with an English Wikipedia article, tiny ones too (`places/`, from Wikidata and Wikipedia, cut into tiles so that a flight loads only the ones along its route; `index.json` says where each tile is), 18,397 surprising facts about places (`facts.json.gz`, from Wikipedia's "Did you know" archive, CC BY-SA 4.0; `tools/facts/build.py` makes it), country outlines (Natural Earth), the doodle stamps
- `vendor/`: `geo-map.js` (d3-geo and topojson-client, bundled) jsPDF for the PDF, and MapLibre GL for the zoomable maps. Those use map tiles from OpenFreeMap, hills from AWS Terrain Tiles and satellite photos from Esri World Imagery (free for sites without income, with credits on the map and a free ArcGIS developer account)
- `fonts/`: Newsreader (SIL Open Font License) for the PDF
- `sw.js`: keeps the page and your flight working without wifi

## Preview

The app needs a local server, so opening `index.html` from the folder is not enough:

```
python3 -m http.server 8000
```

Then open http://localhost:8000.

## The list of places

Places are labelled by what they are about and never ranked, because what is interesting differs from person to person. `app/score.js` picks per flight: what you love first, then a mix of subjects, of known and unknown places, spread along the route. A town gives way to a place with a story beside it (`story`), and the places in `ALWAYS` are shown whenever a route passes them. The labels are `SUBJECTS` in `tools/places/build.py` and `app/likes.js`; keep the two in step. To refresh the list:

```
python3 tools/places/pull.py /tmp/places        # about an hour, goes on where it stopped
python3 tools/places/wikipedia.py /tmp/places   # needs three files from dumps.wikimedia.org, see the top of the script
python3 tools/places/voyage.py /tmp/places      # sights from Wikivoyage, needs one more file
python3 tools/places/registers.py /tmp/places   # listed monuments without an article, about an hour
python3 tools/places/registers.py /tmp/places rest  # other places in Wikidata with a photo and no article
python3 tools/places/languages.py /tmp/places   # articles in other languages, needs 6 GB of files and an hour
python3 tools/places/lists.py /tmp/places       # places described only in Wikipedia's list pages, see the top of the script
python3 tools/places/ireland.py /tmp/places     # Ireland's buildings and archaeology, for told.py
python3 tools/places/told.py /tmp/places        # ancient places (Pleiades) and plaques (Open Plaques), needs two files, and Ireland
python3 tools/places/osm.py /tmp/places         # historic things in OpenStreetMap with a description, reads the whole 96 GB map, needs osmium-tool
python3 tools/places/build.py /tmp/places
python3 tools/places/screen.py                  # names the sources and their numbers on the page
```

Places with little to read are in `data/places/quiet/`: short articles (`SHORT`), schools, stations, roads and companies, and listed monuments with a photo but no article. They load only when someone typed what they want to see or when a long stretch would stay empty. Left out altogether: whole regions, lists, contests, clubs, elections and crashes. `app/sources.js` shows the places that have no Wikipedia article.

## Changing it

- The maps open in the Window seat view (`window` in `app/basemap.js`): satellite photos over 3D mountains with haze and sky. In every view the flight map is flat from far away and leans back over 3D mountains as you zoom in. `seat` (how far it leans in Window seat), `lean` (in the other views) and `height` (how tall the mountains are) are in `app/settings.js`, with sliders at strambo.me/?tune. A device that draws under 12 frames a second gets flat ground.
- The look is flat like a printed poster: ink, cream and one purple, one serif (Newsreader), square corners, no shadows.
- The page is dark until someone picks light with the moon button. The colors of both are at the top of `style.css`; the ground colors of the maps are `DARK` and `LIGHT` in `app/basemap.js`.
- Raise the number in `style.css?v=N` in `index.html` with every CSS change.
- Raise `VERSION` in `sw.js` when you add or remove a file, and `strambo-data-15` there when something in `data/` changes.

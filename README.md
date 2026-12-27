# Strambo.me

The Strambo web app: type in a flight, see the places below it, and read each story as you pass over. Plain HTML, CSS and JavaScript with no build step, served by GitHub Pages from `main`.

- `index.html`, `style.css`: the page. The first screen is the questions on the left, the map, and a panel that shows the flight form, the flights to choose from, what you love, the list of places or one place. The answers and demonstrations are below it
- `app/`: the web app (`app.js` runs it, `worker.js` picks the places, `map.js` draws the route, `wikipedia.js` fetches the stories)
- `flight-service/`: the small service that holds the FlightAware key and gives the path a flight really flew; `wrangler.jsonc` is its Cloudflare setup
- `data/`: airports (OurAirports), airline names (Wikidata), 148,509 places (Wikidata), country outlines (Natural Earth), the doodle stamps
- `vendor/geo-map.js`: d3-geo and topojson-client, bundled
- `sw.js`: keeps the page and your flight working without wifi

## Preview

The app needs a local server, so opening `index.html` from the folder is not enough:

```
python3 -m http.server 8000
```

Then open http://localhost:8000.

## Changing it

- Raise the number in `style.css?v=N` in `index.html` with every CSS change.
- Raise `VERSION` in `sw.js` when you add or remove a file, and `strambo-data-2` there when something in `data/` changes.

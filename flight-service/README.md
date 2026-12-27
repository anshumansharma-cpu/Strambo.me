# Strambo flight service

A small Cloudflare Worker that holds the FlightAware AeroAPI key and gives strambo.me the path a flight really flew. The key never goes in this repository or in the website.

Cloudflare is connected to this repository and deploys it on every push to `main`, using `wrangler.jsonc` in the top folder. The key is the secret `AEROAPI_KEY` in the Worker's settings on Cloudflare. The website finds the service through `SERVICE` in `app/flights.js`.

It only answers strambo.me, keeps each answer for 12 hours, and stops for the month at `MONTHLY_BUDGET_USD`. A flight number costs about $0.017 to look up and a pair of airports about $0.062. The list of current flights is looked up at most every three hours, for $0.005.

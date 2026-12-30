# Strambo flight service

A small Cloudflare Worker that holds the FlightAware AeroAPI key and gives strambo.me the path a flight really flew. The key never goes in this repository or in the website.

Cloudflare is connected to this repository and deploys it on every push to `main`, using `wrangler.jsonc` in the top folder. The key is the secret `AEROAPI_KEY` in the Worker's settings on Cloudflare. The website finds the service through `SERVICE` in `app/flights.js`.

It only answers strambo.me, keeps each answer for 12 hours, and stops for the month at `MONTHLY_BUDGET_USD`. The list of flights between two airports costs $0.05 to look up, and the path of each flight about $0.017. The list of current flights is looked up at most every three hours, for $0.005.

The flights on the first screen are looked up once every ten days, so they cost about $0.60 a month however many people visit.

It also writes the short paragraph about each place (`src/summary.js`), with a model on Cloudflare Workers AI. That needs no key. Each summary is made from the Wikipedia article once and then kept for half a year for everyone. At most `SUMMARIES_A_DAY` new ones are made a day, which stays within the 10,000 neurons Workers AI gives for free.

# Vacation Map

A vacation-planning map app: one main location (home base) connected to your destinations by curvy arrows on an OpenStreetMap map. Click a destination to see route distance and driving time, main attractions, photos, and links. Everything is editable in the app, and the map can be exported as a PNG image.

# Demo
https://road-trippin-six.vercel.app/

## Run it

```powershell
npm install
npm run dev
```

Open http://localhost:5173.

Production build: `npm run build`, then `npm run preview` to serve the static `dist/` output.

## Features

- **Map** — Leaflet + react-leaflet with OpenStreetMap tiles. The green star is the main location; red pins are destinations.
- **Curvy arrows** — decorative bezier curves drawn from the main location to each destination in an SVG overlay that stays anchored through pan and zoom. The selected destination's arrow is highlighted blue.
- **Display modes** — a toolbar button group switches between curved arrows, actual road routes (OSRM geometry, fetched once per destination and cached; dashed straight line while loading or when routing is unavailable), and points only.
- **Destination details** — click a destination (marker or sidebar list) to see:
  - Route length and driving time, fetched once per destination from the free [OSRM demo server](https://router.project-osrm.org) and cached. If the request fails, a straight-line estimate is shown instead and clearly labeled.
  - Main attractions, notes, a photo gallery (image URLs, click to enlarge), and links.
- **Home base** — the card at the top of Places (or its pin on the desktop map) opens the base's own things to do, notes, photos and links; Edit changes them along with its name and location. The ✨ button on Places researches the home base first, for things to do on the days spent there, and then every destination; in the review, *Add* saves a find to the base or to that destination.
- **Editing** — add/edit/delete destinations and edit the main location entirely in the UI, including "📍 Pick on map": while picking, the cities and towns in view (villages too once zoomed in) appear as selectable name pills — choosing one fills in the name and its coordinates; clicking any other spot sets just the coordinates. The **Name** field also searches as you type: from the second letter on it lists matching places (towns, beaches, addresses…), those around your home base first, and picking one fills in the name and coordinates. Ignore the list to keep a name of your own.
- **Persistence** — data seeds from [public/data/vacation-data.json](public/data/vacation-data.json) on first load and is kept in your browser's localStorage, so the app opens instantly and works offline. Signed in to an account (see [Accounts and cloud sync](#accounts-and-cloud-sync-mongodb)), every change is also saved to MongoDB and follows the account to other devices; signed out, edits stay in the browser only. *Export data* downloads a JSON backup; to make your edits the new defaults, replace `public/data/vacation-data.json` with the exported file. *Import data* loads a previously exported JSON; *Reset* clears the app — it deletes every place, the trip and the home base (after asking), keeping only the language. The seed file is not touched by a reset: it stays as the first-load data and as a fixture for testing, and can be brought back any time with *Import data*.
- **Aspect ratio & orientation** — toolbar icon buttons constrain the map to 16:9, 4:3, or 1:1 in landscape or portrait (or free-fill). The map letterboxes to that shape, so image exports come out in exactly the chosen ratio.
- **Export map as image** — downloads the current map view (tiles, arrows, markers, attribution) as a 2x-resolution PNG.

## Accounts and cloud sync (MongoDB)

The app works without an account: the map then lives in the browser only. Under *Settings → Account* a traveller can create an account (email and password, or *Continue with Google*) and sign in. From then on the whole map — home base, places, photos, visit log and trip — is saved to that account and follows it to every device that signs in. Each account has its own map; nobody else's is reachable.

- **Signing up** takes the map that is on the device into the new account.
- **Signing in** on another device brings the account's map there. If that device has a map of its own that no account holds, the app asks before replacing it.
- **Signing out** removes the map from the device; it stays in the account.
- The map is saved as a whole and the last save wins: a device picks up changes from the others when it is opened or refocused, and uploads its own a second after each edit (or once it is back online).

The browser never talks to MongoDB directly. Two Vercel Functions hold the connection string: [api/auth.ts](api/auth.ts) (accounts and sessions) and [api/data.ts](api/data.ts) (one document per account in `maps`). They use the `users`, `sessions` and `maps` collections of the `vacation_map` database (override the name with `MONGODB_DB`).

- **Local** — put the connection string in `MONGODB_URI`, either in `.env` or by keeping the `atlas-credentials.env` file from the Atlas onboarding in the project root (both are git-ignored). `npm run dev` and `npm run preview` then serve `/api/auth` and `/api/data` themselves.
- **Vercel** — add `MONGODB_URI` under *Project Settings → Environment Variables* and redeploy; the files in `api/` are deployed as Functions automatically. Atlas must accept connections from Vercel (*Network Access* → allow `0.0.0.0/0`, or use the Atlas–Vercel integration).
- **No database** — `/api/auth` answers 501, the app notices, hides the Account section and keeps working from localStorage alone.

**Google sign-in** is off until `GOOGLE_CLIENT_ID` is set next to `MONGODB_URI`. In the [Google Cloud console](https://console.cloud.google.com/apis/credentials) create an OAuth client ID of type *Web application* and list every origin the app is served from under *Authorised JavaScript origins* (`https://road-trippin-six.vercel.app`, `http://localhost:5173`). No client secret is needed: the app only receives an ID token, and `api/auth.ts` checks Google's signature on it.

How accounts are kept:

- Passwords are stored as salted scrypt hashes, at least 8 characters. After 5 wrong passwords in a row an account pauses for a minute, doubling up to 16.
- A session lasts 60 days from its last use. The browser holds it in an `HttpOnly`, `SameSite=Lax` cookie the page cannot read; the database holds only its SHA-256.
- One account per email address, with one way in. An address that signed up with a password can't be taken over by a Google sign-in for the same address, or the other way round.
- There is no email service behind this, so addresses are not verified and **a forgotten password can't be reset** (short of editing the `users` collection by hand). There is no "delete my account" yet either.

Before accounts, each browser had a random *sync code* naming its map. Those documents are still in `maps` but are no longer served. A browser or phone that used one keeps its map on the device, and signing up from it moves that map into the account.

## Android app

[android/](android/) holds a native Android version of the mobile layout (Kotlin, Jetpack Compose). It reads and writes the same data and talks to the same `/api/auth` and `/api/data`, so a phone and a browser signed in to the same account share one map. Its strings, seed data and expected logic results are generated from this app's sources; see [android/README.md](android/README.md) for building it and for what to regenerate after a change here.

## Project layout

```
public/data/vacation-data.json   seed data (replace with an exported file to change defaults)
src/types/models.ts              data model (MainLocation, Destination, RouteInfo, …)
src/store/mapDataStore.ts        zustand store + localStorage persistence
src/store/cloudSync.ts           the signed-in account; keeps the store and the account's MongoDB copy in step
src/services/accountService.ts   client for /api/auth
src/services/cloudDataService.ts client for /api/data
api/auth.ts                      Vercel Function: accounts, sign-in (password or Google), sessions
api/data.ts                      Vercel Function: reads/writes the signed-in account's map in MongoDB
api/_shared.ts                   what the two share: database connection, session lookup
src/services/osrmService.ts      OSRM routing fetch + straight-line fallback
src/services/photonService.ts    city/town names around the map view, place search by name (Photon geocoder), cached
src/services/geo.ts              haversine distance, bezier control-point math
src/services/geminiService.ts    AI research of a place, day-trip suggestions, translation (Gemini)
src/services/fallbackModels.ts   free Groq and OpenRouter models, asked when Gemini can't answer
src/services/localSources.ts     the local guides and magazines research reads, by topic and region
src/services/firecrawlService.ts searches those sites for a place (Firecrawl) and trims the pages for the research prompt
src/services/placesApi.ts        the Google Places requests (key, timeout, pause after a refusal)
src/services/placesVenueService.ts the best-rated bars and restaurants at a place (Google Places), for the research prompt
src/services/placesPhotoService.ts photos of researched places from Google Places, when nothing free has one
src/services/nameMatch.ts        whether two spellings name the same place (captions, Google listings)
src/components/map/              MapView, markers, CurvedArrowsOverlay
src/components/panels/           detail panel, edit forms, photo gallery, links
src/components/controls/         image export, JSON import/export, destination list
```

## Notes

- The OSM tile layer sets `crossOrigin="anonymous"` — required so the PNG export can rasterize tiles without tainting the canvas. Keep it if you change tile providers.
- The OSRM public demo server is free and unauthenticated; routes are fetched only when a destination is first opened and then cached in the data (including through export/import), to keep usage minimal.
- The town names offered while picking a location come from the free [Photon](https://photon.komoot.io) geocoder (OpenStreetMap data). It is only queried while picking, answers are cached for the session, and it returns at most 50 places per request, nearest the map centre first — zoom in to see more. Greek names are the local OSM names; Photon itself only translates to English.
- The place search in a form's Name field uses the same geocoder: one request after a short pause in typing (not per keystroke), at most 8 matches, cached for the session. What you type is sent to photon.komoot.io, together with the home base's position rounded to about a kilometre so nearby places rank first.
- AI research of a place first searches a fixed list of Greek local guides, city magazines and blogs ([src/services/localSources.ts](src/services/localSources.ts), described in [docs/firecrawl-sources.md](docs/firecrawl-sources.md)) through [Firecrawl](https://www.firecrawl.dev)'s search, and hands what those pages say to Gemini together with the question. Gemini is asked only once the searches have ended: each has up to a minute, and one refused for the rate limit is asked once more. Up to two searches per place, for the traveller's two most important interests; each sends the place's name to api.firecrawl.dev and costs about 5 Firecrawl credits. It works without a key at a low rate; set `FIRECRAWL_API_KEY` in `.env` for more (the key is sent from the browser, like the Gemini one). Places outside Greece, and any search that fails, are researched from the model's own knowledge as before. A result that used the guides shows "With tips from local guides", and those sights link to the article they come from. A sight's photo is one the guides captioned with its name (a bar's photo under «Kubrick»), else its Wikipedia article's or a Commons photo of that name, else one from Google Places when `PLACES_API_KEY` is in `.env` ([src/services/placesPhotoService.ts](src/services/placesPhotoService.ts)), else none: the card then shows an icon for the kind of place. Guide photos are shown from the publication's own site, credited to the article; Google photos carry "Google Maps" and their author on the photo, as Google requires. Google is asked only for the sights still without a photo: a Text Search and a Place Photo request each, with 1,000 photos a month free. It needs billing on the Google Cloud project, since a Maps demo key finds the places but returns no photos. The key ends up in the browser, so restrict it to the app's sites and to Places API (New).
- With `PLACES_API_KEY` set, research of a place for the nightlife (or friends) and food interests also asks Google Places for its bars and restaurants ([src/services/placesVenueService.ts](src/services/placesVenueService.ts)): one Text Search per kind, run alongside the Firecrawl searches. Open venues within 5 km of the base (10 km of a day-trip place) with at least 4.3 stars from 30 reviews are kept, ranked by rating weighted by number of reviews, eight per kind, and listed in the prompt; Gemini picks from them for its bars and restaurants instead of naming a street, and those sights link to their Google Maps listing. These searches ask for ratings, which puts them in Google's Enterprise tier with a smaller free amount a month than the photo lookup. TripAdvisor is not used: its terms forbid scraping, and its Content API needs a partner agreement.
- When Gemini can't answer (quota used up, overloaded, or an answer that can't be read), research, day-trip suggestions and translation ask other models before waiting to try Gemini again. First an older Gemini model with the same key and its own quota, `gemini-3.1-flash-lite` (the 2.5 models are closed to new keys). Then free models elsewhere: Groq's `openai/gpt-oss-120b`, then `qwen/qwen3.8-27b`, then OpenRouter's `google/gemma-4-31b-it:free` and `nvidia/nemotron-3.5-super-vl:free` ([src/services/fallbackModels.ts](src/services/fallbackModels.ts)). Each provider is used only when its key is in `.env` (`GROQ_API_KEY`, `OPENROUTER_API_KEY`); the question, with the place and the excerpts from local guides, then goes to that provider, from the browser. Free limits: Groq about 1,000 requests a day per model and 8,000 tokens a minute; OpenRouter 50 requests a day across its free models. The Gemini key is still needed to turn AI on. The Android app does not do this.
- OSM attribution stays visible in exported images, as required by the [OSM tile usage policy](https://operations.osmfoundation.org/policies/tiles/).

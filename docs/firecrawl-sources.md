# Firecrawl sources for local place research (Greece)

Sites worth crawling for restaurants, family outings, nightlife and lesser-known places, as an alternative to TripAdvisor-style aggregators.

Checked on 2026-11-16: every site below loaded, and its `robots.txt` does not block Firecrawl's agent from the site root. Not checked: each site's terms of use, and how well Firecrawl extracts each page. Store facts (name, area, why it is recommended) with a link back, not the article text.

The app searches these sites when it researches a place: the same list, tagged by topic and region, is in [src/services/localSources.ts](../src/services/localSources.ts). Keep the two in step.

Language: **EL** = Greek only, **EN** = English, **EL+EN** = both.

## Food and restaurants

| Source | Start URLs | Lang | Good for |
|---|---|---|---|
| Athinorama | https://www.athinorama.gr/restaurants/ · https://www.athinorama.gr/restaurants/restaurants-reviews/ | EL | The reference Greek going-out guide. Critic reviews, yearly Greek Cuisine Awards (most winners are outside Athens). |
| Gastronomos (Kathimerini) | https://www.gastronomos.gr/exodos/ | EL | Tavernas, regional cooking, producers, food trips across the country. |
| LiFO | https://www.lifo.gr/guide/taste · https://www.lifo.gr/tropos-zois/gefsi | EL | New openings, neighbourhood spots, cheap eats, "best X in Athens" lists. |
| Athens Voice | https://www.athensvoice.gr/life/geusi/ | EL | Restaurant reviews and themed lists, Athens and some Thessaloniki. |
| Cantina (Proto Thema) | https://cantina.protothema.gr/category/exodos/ · https://cantina.protothema.gr/category/the-best/ | EL | Eating-out news and "best of" lists. The former Olive Magazine now redirects here. |
| FNL Guide | https://www.fnl-guide.com/ | EL+EN | Restaurant and bar awards by region, with price per person. Leans upscale. |
| Culinary Backstreets | https://culinarybackstreets.com/city-guides/athens | EN | Long pieces on single tavernas, bakeries and market stalls in Athens. Also sells food tours. |
| Greece Is (Kathimerini) | https://www.greece-is.com/destinations | EN | Regional features such as "family-run tavernas in Arcadia". Best English source for the mainland. |
| Travel.gr | https://www.travel.gr/category/food_and_drink | EL+EN | Restaurant lists per island and region. English edition under `/en/`. |
| NouPou | https://www.noupou.gr/food-drink/taverna/ · https://www.noupou.gr/food-drink/nees-afixeis/ | EL | Athens southern suburbs and the Riviera only (Glyfada, Voula, Vouliagmeni). Very local. |
| Insights Greece | https://insightsgreece.com/home/food-drink/ | EN | Up-to-date lists of new restaurants and bars, Athens and islands. |
| Athens Insider | https://www.athensinsider.com/category/food-drink/ | EN | Magazine for Athens residents: openings and reviews. |

## Family and kids

| Source | Start URLs | Lang | Good for |
|---|---|---|---|
| Kids Love Greece | https://www.kidslovegreece.com/location/athens-with-kids/ · https://www.kidslovegreece.com/location/crete-with-kids/ · https://www.kidslovegreece.com/location/peloponnese/ | EN | Largest Greece-only family site. Ideas tagged by region and by age group. Also sells tours. |
| Family Experiences Blog | https://familyexperiencesblog.com/guides-to-greece/ | EN | Greece-only family blog with guides per island (Evia, Hydra, Crete, Cyclades). |
| Mamakita | https://mamakita.gr/category/english/ | EL+EN | Family beaches and itineraries, strong on the Peloponnese. Also sells packages. |
| Infokids | https://www.infokids.gr/category/psychagogia/ | EL | Greek parents' portal: shows, outings, weekend ideas. |
| Elniplex | https://www.elniplex.com/category/%ce%b1%cf%84%ce%b6%ce%ad%ce%bd%cf%84%ce%b1/ | EL | Agenda of children's events, theatre and workshops. |
| NouPou Kids | https://www.noupou.gr/kids/ | EL | Kids' activities on the Athens Riviera. |
| This is Athens | https://www.thisisathens.org/activities/family | EN | Official city guide, written by local journalists. Family section is practical. |

## Nightlife, bars and live music

| Source | Start URLs | Lang | Good for |
|---|---|---|---|
| Athinorama | https://www.athinorama.gr/nightlife/ · https://www.athinorama.gr/nightlife/guide · https://www.athinorama.gr/clubbing/guide | EL | Venue directory for bars, live stages, bouzoukia and clubs. |
| LiFO Guide | https://www.lifo.gr/guide/nightlife | EL | New bars and what is on this week. |
| Athens Voice City Guide | https://www.athensvoice.gr/city-guide/nightlife/ | EL | Bar picks and listings. |
| deBóp | https://www.debop.gr/activities | EL | Athens events and outings calendar. |
| BitterBooze | https://www.bitterbooze.com/ | EL | Greek bar-trade magazine. Cocktail bars and bartenders across the country. |
| Avopolis | https://www.avopolis.gr/ | EL | Concerts and the live-music scene. |
| CultureNow | https://www.culturenow.gr/ | EL | Concert, theatre and festival listings nationwide. |
| This is Athens | https://www.thisisathens.org/nightlife/live-music · https://www.thisisathens.org/nightlife/bars | EN | Curated bars, rebetiko and live-music venues. |
| Why Athens | https://whyathens.com/bars-and-nightlife/ · https://whyathens.com/events/ | EN | Bars plus an events calendar in English. Also sells tours. |

## Destinations, villages, beaches, lesser-known places

| Source | Start URLs | Lang | Good for |
|---|---|---|---|
| Travel.gr | https://www.travel.gr/category/the_guides · https://www.travel.gr/category/experiences · https://www.travel.gr/all-locations | EL+EN | Full guides to places such as Drama, Skopelos, north Pelion. Written for Greek travellers. |
| Athinorama Travel | https://www.athinorama.gr/travel/ | EL | Weekend trips and village guides. |
| LiFO Travel | https://www.lifo.gr/tropos-zois/travel | EL | "48 hours in..." pieces on mainland regions. |
| Athens Voice Travel | https://www.athensvoice.gr/life/taxidia/ | EL | Domestic destinations and day trips. |
| Travelgo | https://www.travelgo.gr/destination/esoteriko · https://www.travelgo.gr/food | EL+EN | Domestic destinations, neighbourhood food walks. |
| Insights Greece | https://insightsgreece.com/curated-guides/ · https://insightsgreece.com/category/travel/ | EN | Small-place guides (one village or bay at a time). |
| Real Greek Experiences | https://realgreekexperiences.com/ | EN | Blog by an Athenian. Practical, covers quiet islands. |
| Dave's Travel Pages | https://www.davestravelpages.com/ | EN | Athens-based blogger. Very wide coverage of small islands. |
| Matt Barrett's guides | https://www.greecetravel.com/ · https://www.athensguide.com/ | EN | Opinionated, decades-old personal guides, named tavernas and bars. Check dates. |
| The Mediterranean Traveller | https://www.themediterraneantraveller.com/ | EN | "Local Secrets" interviews with residents, per island. |
| Greece Travel Secrets | https://www.greecetravelsecrets.com/ | EN | Guidebook authors' site, regional detail. |
| Atlas Obscura | https://www.atlasobscura.com/things-to-do/greece · https://www.atlasobscura.com/cool-places-to-eat/greece | EN | Odd and overlooked sights, with coordinates. |

## Regional

| Source | Start URLs | Lang | Good for |
|---|---|---|---|
| Parallaxi (Thessaloniki) | https://parallaximag.gr/thessaloniki-news/thessaloniki-allios · https://parallaximag.gr/agenda-parallaxi · https://parallaximag.gr/taxidi | EL | The city's free-press magazine: neighbourhood spots, agenda, trips in northern Greece. |
| Cityportal (Thessaloniki) | https://cityportal.gr/category/cityguide/ | EL | City guide and events. |
| Kulturosupa (Thessaloniki) | https://kulturosupa.gr/category/thessaloniki/ · https://kulturosupa.gr/category/ola-einai-dorean/ | EL | Culture listings, including a section of free events. |
| Thessaloniki Travel blog | https://blog.thessaloniki.travel/ | EN | Official blog, "like a local" tips. |
| CretanBeaches (Crete) | https://www.cretanbeaches.com/en/beaches-of-crete | EL+EN | Near-complete catalogue of Cretan beaches, gorges and villages, split by prefecture. |
| Explore Crete | https://www.explorecrete.com/beach · https://www.explorecrete.com/hiking | EN | Long-running local guide: regions, walks, beaches. |
| We Love Crete | https://www.we-love-crete.com/things-to-do-in-crete-greece-by-region.html | EN | Independent-traveller guide by region. |
| The Tiny Book (Crete) | https://www.thetinybook.com/ | EN | Blogger living in Crete: villages, food, areas to stay. |
| Incredible Crete | https://www.incrediblecrete.gr/ | EL+EN | Official regional site. Good for villages and trails. |
| AtCorfu (Corfu) | https://atcorfu.com/corfu-beaches/ · https://atcorfu.com/corfu-hidden-paradise-beaches/ | EN | Independent Corfu guide: beaches by type, per-village restaurants. |

## Outdoors and open data

| Source | Start URLs | Lang | Good for |
|---|---|---|---|
| Topoguide | https://www.topoguide.gr/ | EL+EN | Hiking routes with descriptions (Olympus, Zagori, islands). |
| Paths of Greece | https://pathsofgreece.gr/ | EL+EN | Waymarked trail networks per island or region. |
| Wikivoyage | https://en.wikivoyage.org/wiki/Greece | EN | Eat / Drink / See listings per town, licensed CC BY-SA. Use the MediaWiki API instead of crawling. |
| Like a Local Guide | https://likealocalguide.com/ | EN | Short tips submitted by residents. |

## Checked and left out

| Source | Why |
|---|---|
| Reddit (r/GreeceTravel, r/greece) | `robots.txt` blocks all crawlers. Needs the official API. |
| Resident Advisor (ra.co) | Returns 403 to automated requests. |
| Spotted by Locals | Good content (about 95 resident tips for Thessaloniki), but returns 403 to automated requests. |
| Greek Gastronomy Guide | Closed the connection on every request from here. Worth a retry through Firecrawl. |
| talcmag.gr, terrabook.com | Offline or parked. |
| mythicalpeloponnese.gr | Domain now redirects to a casino site. |
| TripAdvisor, Greeka, Discover Greece, Visit Greece | The standard material this list is meant to avoid. TripAdvisor's terms also forbid scraping; well-rated bars and restaurants come from Google Places instead (src/services/placesVenueService.ts). |
| Instagram, TikTok, Google Maps | Not crawlable under their terms. |

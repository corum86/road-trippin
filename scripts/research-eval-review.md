# Reviewing a research evaluation run

You are checking the output of `node scripts/research-eval.mjs` (a JSON file,
`research-eval.local.json` unless another name was given). It holds what the
trip planner's AI steps returned for a few kinds of traveller. Your job is to
find out, from the web, whether those results are real and whether they suit
the answers they were chosen for. You are not asked to change any code.

Judge only from what you can find: search for each item, open a source, and
keep its address as evidence. If two or three searches turn up nothing, say
"not found"; do not guess that a place exists because its name sounds right.
Search in the local language as well as in English (for Greece, the Greek
spelling of the name).

## What is in the file

- `home`, `startDate`: where the traveller stays and when the trip starts. The
  month matters: things closed in that month should not be suggested.
- `catalog`: the suggested day trips. Each has `styles`, `groups` and
  `mustHaves`, the tags the app ranks by.
- `profiles`: one per kind of traveller, with their `answers`, the `interests`
  those come to (most important first), the `ranked` suggestions, and
  `research`: for each of the top places, the `findings` (things to do), each
  with `fits`, the interests it is said to serve.

## What each interest and tag means

| Key | It is earned by |
| --- | --- |
| `family`, tag `kids` | something made for children: water park, big playground, adventure park, zoo or animal park, aquarium, shallow sandy beach, easy short walk, hands-on museum, boat or mini-train ride. A place that is merely safe for children does not count. |
| `couple` | sunset viewpoints, quiet coves, scenic strolls, wine bars, restaurants with a view, spas |
| `friends` | beach bars, boat hire and trips, rafting, karting, lively squares and bar streets |
| `relaxed` | organised beaches, cafés with a view, thermal springs, gentle strolls |
| `active` | marked hikes, rafting, kayaking, cycling, climbing, snorkelling, diving |
| `sightseeing` | landmarks, viewpoints, old quarters, castles |
| `culture` | archaeological sites, museums, monasteries and churches, historic quarters |
| `food` | a named, well-regarded restaurant or taverna, a winery, a food market, a bakery or sweet shop, a local speciality with where to try it |
| `nature` | gorges, waterfalls, lakes, rivers, forests, caves, wetlands |
| `beach` | a good beach for swimming, at the place itself |
| `nightlife` | named bars, clubs, live-music venues, streets that are busy at night |

## Checks

### A. The catalog (once per file)

For every entry:

1. **Real**: does the place exist, at about that location?
2. **Tags**: for each tag in `styles`, `groups` and `mustHaves`, is it earned by
   the table above? Mark each tag `valid`, `stretch` (possible there, but not
   what one would go for) or `wrong`.
3. **Missing tags**: a tag the place clearly earns but does not have. Only the
   clear cases.

### B. The ranking (per profile)

4. Looking at the whole catalog and the profile's `answers`, would a local
   agree that the top places in `ranked` are among the best in the catalog for
   this traveller? Name any place further down that clearly suits them better
   than one of the top places, and say which wrong or missing tag caused it.

### C. The findings (per profile, per researched place)

For every finding:

5. **Real**: does it exist? For a restaurant, bar or other business: is there
   evidence it was open within the last two years?
6. **Near**: is it at the place or within about 20 minutes' drive of it?
7. **Fit**: for each key in `fits`, is it earned by the table? `valid`,
   `stretch` or `wrong`.
8. **Season**: is it open and worth doing in the month of `startDate`?

Then for the place as a whole:

9. **Coverage**: for each of the profile's `interests`, is there at least one
   finding with a `valid` fit? If not, search for what the place has for that
   interest (for example "water park near <place>", "best restaurants
   <place>"). Report either "the place has nothing for it" (fine) or the
   specific thing that was missed.
10. **Balance**: are at least half of the findings a `valid` fit for some
    interest, with room left for the sights no visitor should miss?

## What to report

A summary table per profile and one for the catalog, then the failures.

- Catalog: places real / total; tags valid, stretch, wrong; missing tags.
- Per profile: findings real / total; near / total; fits valid, stretch,
  wrong; in season / total; interests covered / interests asked, with the
  missed things listed.
- Every item that is not real, not near, out of season, or has a `wrong` fit:
  the item, what is wrong, and the address of the evidence.
- The three changes that would improve the results most, as you see them (for
  example "restaurants in small villages are invented: ask for the area
  instead of a name").

The results are good enough when at least 95% of items are real, at least 85%
of fits and tags are `valid`, nothing is out of season, and no interest is
left uncovered where the place had something to offer. Say plainly whether
this run meets that.

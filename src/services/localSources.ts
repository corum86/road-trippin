import type { Interest, LatLng } from '../types/models';

// The local guides, city magazines and blogs that place research reads
// through Firecrawl (see firecrawlService), in place of the big aggregators.
// docs/firecrawl-sources.md has the same list with start pages, what each is
// good for and the sites that were checked and left out. Greece only for now.

export type SourceTopic = 'food' | 'family' | 'nightlife' | 'travel' | 'outdoors';

/** 'greece' = writes about the whole country; the others only about that city or island. */
export type SourceRegion = 'greece' | 'athens' | 'thessaloniki' | 'crete' | 'corfu';

export interface LocalSource {
  name: string;
  /** host name without "www." */
  domain: string;
  lang: 'el' | 'en' | 'el+en';
  /** what it is good for, strongest first */
  topics: SourceTopic[];
  region: SourceRegion;
}

export const LOCAL_SOURCES: readonly LocalSource[] = [
  // food and going out
  { name: 'Athinorama', domain: 'athinorama.gr', lang: 'el', topics: ['food', 'nightlife', 'travel'], region: 'greece' },
  { name: 'Gastronomos', domain: 'gastronomos.gr', lang: 'el', topics: ['food'], region: 'greece' },
  { name: 'LiFO', domain: 'lifo.gr', lang: 'el', topics: ['food', 'nightlife', 'travel'], region: 'greece' },
  { name: 'Athens Voice', domain: 'athensvoice.gr', lang: 'el', topics: ['food', 'nightlife', 'travel'], region: 'greece' },
  { name: 'Cantina', domain: 'cantina.protothema.gr', lang: 'el', topics: ['food'], region: 'greece' },
  { name: 'FNL Guide', domain: 'fnl-guide.com', lang: 'el+en', topics: ['food', 'nightlife'], region: 'greece' },
  { name: 'Culinary Backstreets', domain: 'culinarybackstreets.com', lang: 'en', topics: ['food'], region: 'athens' },
  { name: 'NouPou', domain: 'noupou.gr', lang: 'el', topics: ['food', 'family'], region: 'athens' },
  { name: 'Athens Insider', domain: 'athensinsider.com', lang: 'en', topics: ['food'], region: 'athens' },

  // family and kids
  { name: 'Kids Love Greece', domain: 'kidslovegreece.com', lang: 'en', topics: ['family'], region: 'greece' },
  { name: 'Family Experiences Blog', domain: 'familyexperiencesblog.com', lang: 'en', topics: ['family'], region: 'greece' },
  { name: 'Mamakita', domain: 'mamakita.gr', lang: 'el+en', topics: ['family'], region: 'greece' },
  { name: 'Infokids', domain: 'infokids.gr', lang: 'el', topics: ['family'], region: 'greece' },
  { name: 'Elniplex', domain: 'elniplex.com', lang: 'el', topics: ['family'], region: 'greece' },
  { name: 'This is Athens', domain: 'thisisathens.org', lang: 'en', topics: ['family', 'nightlife', 'travel'], region: 'athens' },

  // nightlife, bars and live music
  { name: 'deBóp', domain: 'debop.gr', lang: 'el', topics: ['nightlife'], region: 'athens' },
  { name: 'BitterBooze', domain: 'bitterbooze.com', lang: 'el', topics: ['nightlife'], region: 'greece' },
  { name: 'Avopolis', domain: 'avopolis.gr', lang: 'el', topics: ['nightlife'], region: 'greece' },
  { name: 'CultureNow', domain: 'culturenow.gr', lang: 'el', topics: ['nightlife'], region: 'greece' },
  { name: 'Why Athens', domain: 'whyathens.com', lang: 'en', topics: ['nightlife'], region: 'athens' },

  // destinations, villages, beaches, lesser-known places
  { name: 'Travel.gr', domain: 'travel.gr', lang: 'el+en', topics: ['travel', 'food'], region: 'greece' },
  { name: 'Greece Is', domain: 'greece-is.com', lang: 'en', topics: ['travel', 'food'], region: 'greece' },
  { name: 'Insights Greece', domain: 'insightsgreece.com', lang: 'en', topics: ['travel', 'food'], region: 'greece' },
  { name: 'Travelgo', domain: 'travelgo.gr', lang: 'el+en', topics: ['travel', 'food'], region: 'greece' },
  { name: 'Real Greek Experiences', domain: 'realgreekexperiences.com', lang: 'en', topics: ['travel'], region: 'greece' },
  { name: "Dave's Travel Pages", domain: 'davestravelpages.com', lang: 'en', topics: ['travel'], region: 'greece' },
  { name: "Matt Barrett's Greece Travel Guide", domain: 'greecetravel.com', lang: 'en', topics: ['travel', 'food'], region: 'greece' },
  { name: "Matt Barrett's Athens Guide", domain: 'athensguide.com', lang: 'en', topics: ['travel', 'food'], region: 'athens' },
  { name: 'The Mediterranean Traveller', domain: 'themediterraneantraveller.com', lang: 'en', topics: ['travel'], region: 'greece' },
  { name: 'Greece Travel Secrets', domain: 'greecetravelsecrets.com', lang: 'en', topics: ['travel'], region: 'greece' },
  { name: 'Atlas Obscura', domain: 'atlasobscura.com', lang: 'en', topics: ['travel'], region: 'greece' },
  { name: 'Wikivoyage', domain: 'en.wikivoyage.org', lang: 'en', topics: ['travel', 'food', 'nightlife'], region: 'greece' },
  { name: 'Like a Local Guide', domain: 'likealocalguide.com', lang: 'en', topics: ['travel', 'food'], region: 'greece' },

  // one city or island
  { name: 'Parallaxi', domain: 'parallaximag.gr', lang: 'el', topics: ['food', 'nightlife', 'travel'], region: 'thessaloniki' },
  { name: 'Cityportal', domain: 'cityportal.gr', lang: 'el', topics: ['nightlife', 'food', 'family'], region: 'thessaloniki' },
  { name: 'Kulturosupa', domain: 'kulturosupa.gr', lang: 'el', topics: ['nightlife'], region: 'thessaloniki' },
  { name: 'Thessaloniki Travel blog', domain: 'blog.thessaloniki.travel', lang: 'en', topics: ['travel', 'food'], region: 'thessaloniki' },
  { name: 'CretanBeaches', domain: 'cretanbeaches.com', lang: 'el+en', topics: ['travel', 'outdoors'], region: 'crete' },
  { name: 'Explore Crete', domain: 'explorecrete.com', lang: 'en', topics: ['travel', 'outdoors'], region: 'crete' },
  { name: 'We Love Crete', domain: 'we-love-crete.com', lang: 'en', topics: ['travel'], region: 'crete' },
  { name: 'The Tiny Book', domain: 'thetinybook.com', lang: 'en', topics: ['travel', 'food'], region: 'crete' },
  { name: 'Incredible Crete', domain: 'incrediblecrete.gr', lang: 'el+en', topics: ['travel', 'outdoors'], region: 'crete' },
  { name: 'AtCorfu', domain: 'atcorfu.com', lang: 'en', topics: ['travel', 'food'], region: 'corfu' },

  // outdoors
  { name: 'Topoguide', domain: 'topoguide.gr', lang: 'el+en', topics: ['outdoors'], region: 'greece' },
  { name: 'Paths of Greece', domain: 'pathsofgreece.gr', lang: 'el+en', topics: ['outdoors'], region: 'greece' },
];

// Rough boxes: a place just outside one only misses that city's or island's
// own sources, and still gets the country-wide ones.
const REGION_BOXES: Record<SourceRegion, { south: number; north: number; west: number; east: number }> = {
  greece: { south: 34.7, north: 41.8, west: 19.3, east: 29.7 },
  athens: { south: 37.6, north: 38.2, west: 23.4, east: 24.1 },
  thessaloniki: { south: 40.3, north: 40.9, west: 22.6, east: 23.4 },
  crete: { south: 34.7, north: 35.75, west: 23.4, east: 26.4 },
  corfu: { south: 39.35, north: 39.85, west: 19.6, east: 20.15 },
};

function covers(region: SourceRegion, at: LatLng): boolean {
  const box = REGION_BOXES[region];
  return at.lat >= box.south && at.lat <= box.north && at.lng >= box.west && at.lng <= box.east;
}

/** How many sites one search is limited to. */
export const MAX_SOURCES_PER_SEARCH = 14;

/**
 * The sources to search for a topic at a place, best first: the place's own
 * city or island sources on that topic, then the country-wide ones that
 * specialise in it, then those that also cover it. General travel sources
 * fill what room is left, since a topic alone can come to very few sites.
 * Empty for a place the list doesn't cover.
 */
export function sourcesFor(topic: SourceTopic, at: LatLng): LocalSource[] {
  const rank = (source: LocalSource): number => {
    const local = source.region !== 'greece';
    if (source.topics.includes(topic)) return local ? 0 : source.topics[0] === topic ? 1 : 2;
    return source.topics.includes('travel') ? (local ? 3 : 4) : Infinity;
  };
  return LOCAL_SOURCES.filter((source) => covers(source.region, at) && rank(source) < Infinity)
    .map((source, i) => ({ source, i }))
    .sort((a, b) => rank(a.source) - rank(b.source) || a.i - b.i)
    .slice(0, MAX_SOURCES_PER_SEARCH)
    .map((x) => x.source);
}

const INTEREST_TOPIC: Record<Interest, SourceTopic> = {
  food: 'food',
  family: 'family',
  nightlife: 'nightlife',
  friends: 'nightlife',
  active: 'outdoors',
  nature: 'outdoors',
  couple: 'travel',
  relaxed: 'travel',
  sightseeing: 'travel',
  culture: 'travel',
  beach: 'travel',
};

/**
 * The topics to search for a traveller's interests, most important first, at
 * most `max` of them. No interests: the place in general.
 */
export function topicsFor(interests: Interest[], max: number): SourceTopic[] {
  const topics = [...new Set(interests.map((interest) => INTEREST_TOPIC[interest]))];
  return (topics.length > 0 ? topics : ['travel' as const]).slice(0, max);
}

/** The listed source a page belongs to, if any. */
export function sourceOfUrl(url: string): LocalSource | undefined {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return undefined;
  }
  return LOCAL_SOURCES.find((source) => host === source.domain || host.endsWith(`.${source.domain}`));
}

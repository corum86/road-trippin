import type { Interest, LatLng } from '../types/models';
import type { ResearchPlace } from '../types/ai';
import { haversineDistanceMeters } from './geo';
import type { ResearchFocus } from './interests';
import { PLACES_SEARCH_URL, placesCall, placesKey } from './placesApi';

// The best-rated bars and restaurants at a place, from Google Places Text
// Search (https://developers.google.com/maps/documentation/places/web-service/text-search),
// handed to the research prompt next to the local guides' excerpts (see
// geminiService) so the model can name real venues instead of a "lively
// street". Guides cover the big cities well and small towns hardly at all;
// Google Maps has every town's bars with what visitors thought of them.
//
// One search per kind of venue the traveller's interests ask for, at most
// two. The rating fields put the search in Google's Enterprise tier (fewer
// free requests a month than the photo lookup's). Nothing here throws:
// without a key, while Places is paused, or on any error there are no venues.

export type VenueKind = 'bar' | 'restaurant';

/** A venue as research is told about it. */
export interface RatedVenue {
  name: string;
  kind: VenueKind;
  /** Google's name for what it is ("Cocktail bar"), in the research language */
  type: string;
  /** street and number */
  address: string;
  rating: number;
  reviews: number;
  /** "€€" when Google knows it */
  price?: string;
  mapsUrl: string;
}

const KIND_OF_INTEREST: Partial<Record<Interest, VenueKind>> = {
  nightlife: 'bar',
  friends: 'bar',
  food: 'restaurant',
};

const QUERY: Record<VenueKind, string> = {
  bar: 'bars',
  restaurant: 'restaurants',
};

const KINDS_PER_PLACE = 2;
const RESULTS_PER_SEARCH = 20;
const VENUES_PER_KIND = 8;
// Well liked by enough people that it says something.
const MIN_RATING = 4.3;
const MIN_REVIEWS = 30;
// A base is a town the traveller stays in: its own venues. A day trip may be
// a village whose bar is in the next one.
const BASE_RADIUS_M = 5_000;
const DAY_TRIP_RADIUS_M = 10_000;
// Ranking: the rating pulled towards PRIOR_RATING as if PRIOR_WEIGHT more
// people had rated it, so 4.8 from 1,700 reviews comes before 5.0 from 19.
const PRIOR_RATING = 4.0;
const PRIOR_WEIGHT = 50;

const FIELDS = [
  'places.displayName',
  'places.primaryTypeDisplayName',
  'places.shortFormattedAddress',
  'places.location',
  'places.rating',
  'places.userRatingCount',
  'places.priceLevel',
  'places.businessStatus',
  'places.googleMapsUri',
].join(',');

const PRICE: Record<string, string> = {
  PRICE_LEVEL_INEXPENSIVE: '€',
  PRICE_LEVEL_MODERATE: '€€',
  PRICE_LEVEL_EXPENSIVE: '€€€',
  PRICE_LEVEL_VERY_EXPENSIVE: '€€€€',
};

interface Place {
  displayName?: { text?: string };
  primaryTypeDisplayName?: { text?: string };
  shortFormattedAddress?: string;
  location?: { latitude?: number; longitude?: number };
  rating?: number;
  userRatingCount?: number;
  priceLevel?: string;
  businessStatus?: string;
  googleMapsUri?: string;
}

const cache = new Map<string, Promise<RatedVenue[]>>();

/** The Maps address without the search's tracking ("&g_mp=…"): shorter in the prompt and on the card. */
function mapsLink(uri: string): string {
  try {
    const url = new URL(uri);
    url.searchParams.delete('g_mp');
    return url.toString();
  } catch {
    return uri;
  }
}

/** The kinds of venue to look up for the interests, most important first. */
export function venueKindsFor(interests: Interest[]): VenueKind[] {
  const kinds = interests.flatMap((interest) => KIND_OF_INTEREST[interest] ?? []);
  return [...new Set(kinds)].slice(0, KINDS_PER_PLACE);
}

function score(venue: Pick<RatedVenue, 'rating' | 'reviews'>): number {
  return (venue.rating * venue.reviews + PRIOR_RATING * PRIOR_WEIGHT) / (venue.reviews + PRIOR_WEIGHT);
}

/**
 * The places of a search answer worth recommending, best first. With
 * `homeBase`, one nearer to it than to `near` is the base's, not the place's:
 * a village 3 km out of town would otherwise get the town's bars.
 */
export function rankVenues(
  places: Place[],
  kind: VenueKind,
  near: LatLng,
  radius: number,
  homeBase?: LatLng,
): RatedVenue[] {
  const venues = places.flatMap((place): RatedVenue[] => {
    const name = place.displayName?.text?.trim() ?? '';
    const { latitude, longitude } = place.location ?? {};
    const rating = place.rating ?? 0;
    const reviews = place.userRatingCount ?? 0;
    if (!name || !place.googleMapsUri || latitude === undefined || longitude === undefined) return [];
    if (place.businessStatus && place.businessStatus !== 'OPERATIONAL') return [];
    if (rating < MIN_RATING || reviews < MIN_REVIEWS) return [];
    // the search is only biased towards the place
    const at = { lat: latitude, lng: longitude };
    const distance = haversineDistanceMeters(near, at);
    if (distance > radius) return [];
    if (homeBase && haversineDistanceMeters(homeBase, at) < distance) return [];
    const price = place.priceLevel ? PRICE[place.priceLevel] : undefined;
    return [
      {
        name,
        kind,
        type: place.primaryTypeDisplayName?.text?.trim() ?? '',
        address: place.shortFormattedAddress?.trim() ?? '',
        rating,
        reviews,
        ...(price ? { price } : {}),
        mapsUrl: mapsLink(place.googleMapsUri),
      },
    ];
  });
  return venues.sort((a, b) => score(b) - score(a)).slice(0, VENUES_PER_KIND);
}

/** The venues a search found; null when it failed, so that it is not kept as an answer. */
async function search(dest: ResearchPlace, kind: VenueKind, lang: string, apiKey: string): Promise<RatedVenue[] | null> {
  const radius = dest.base ? BASE_RADIUS_M : DAY_TRIP_RADIUS_M;
  const name = dest.name.replace(/\s+/g, ' ').trim().slice(0, 80);
  const found = (await placesCall(
    PLACES_SEARCH_URL,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Goog-FieldMask': FIELDS },
      body: JSON.stringify({
        textQuery: `${QUERY[kind]} in ${name}`,
        includedType: kind,
        strictTypeFiltering: true,
        languageCode: lang,
        pageSize: RESULTS_PER_SEARCH,
        locationBias: {
          circle: { center: { latitude: dest.location.lat, longitude: dest.location.lng }, radius },
        },
      }),
    },
    apiKey,
  )) as { places?: Place[] } | null;
  if (!found) return null;
  const homeBase = dest.base ? undefined : dest.homeBase?.location;
  return rankVenues(found.places ?? [], kind, dest.location, radius, homeBase);
}

/**
 * Well-rated bars and restaurants at a place, for the traveller's interests
 * that ask for them; empty when none do, without a Places key, or when the
 * search finds nothing that passes.
 */
export async function fetchRatedVenues(dest: ResearchPlace, focus: ResearchFocus, lang: string): Promise<RatedVenue[]> {
  const apiKey = placesKey();
  if (!apiKey || !dest.name.trim()) return [];
  const lists = await Promise.all(
    venueKindsFor(focus.interests).map((kind) => {
      const base = dest.base ? undefined : dest.homeBase?.location;
      const key = `${dest.name}|${dest.location.lat},${dest.location.lng}|${base ? `${base.lat},${base.lng}` : ''}|${kind}|${lang}`;
      let found = cache.get(key);
      if (!found) {
        found = search(dest, kind, lang, apiKey)
          .catch(() => null)
          .then((venues) => {
            if (!venues) cache.delete(key);
            return venues ?? [];
          });
        cache.set(key, found);
      }
      return found;
    }),
  );
  // a bar that is also a restaurant is listed once, under the first kind
  const seen = new Set<string>();
  return lists.flat().filter((venue) => !seen.has(venue.mapsUrl) && seen.add(venue.mapsUrl));
}

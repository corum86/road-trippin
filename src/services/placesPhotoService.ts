import type { LatLng } from '../types/models';
import type { AiPhoto } from '../types/ai';
import { haversineDistanceMeters } from './geo';
import { sameName } from './nameMatch';
import { PLACES_SEARCH_URL, placesCall, placesKey } from './placesApi';

// Photos from Google Places (https://developers.google.com/maps/documentation/places/web-service/text-search)
// for researched places that neither a local guide nor Wikimedia has a photo
// of: mostly bars, restaurants and hotels. The requests go through placesApi,
// which has the key and pauses after a refusal.
//
// Each photo costs a Text Search and a Place Photo request, each with its own
// free amount a month (1,000 photos), billed past that. A Maps demo key finds
// the places but never their photos: Google leaves user-submitted content out
// of demo keys. Nothing here throws; a place without a photo keeps its icon.

const FIELDS = 'places.displayName,places.location,places.googleMapsUri,places.photos';
const PHOTO_WIDTH = 800;
// The place found must be this close to the destination: the search is only
// biased towards it, and a Kubrick bar exists in many towns.
const SEARCH_RADIUS_M = 20_000;
const MAX_DISTANCE_M = 30_000;

const cache = new Map<string, Promise<AiPhoto | undefined>>();

interface PlacesPhoto {
  name?: string;
  authorAttributions?: { displayName?: string; uri?: string }[];
}

interface Place {
  displayName?: { text?: string };
  location?: { latitude?: number; longitude?: number };
  googleMapsUri?: string;
  photos?: PlacesPhoto[];
}

async function lookUp(name: string, town: string, near: LatLng, lang: string, apiKey: string): Promise<AiPhoto | undefined> {
  const found = (await placesCall(
    PLACES_SEARCH_URL,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Goog-FieldMask': FIELDS },
      body: JSON.stringify({
        textQuery: `${name}, ${town}`,
        languageCode: lang,
        maxResultCount: 1,
        locationBias: { circle: { center: { latitude: near.lat, longitude: near.lng }, radius: SEARCH_RADIUS_M } },
      }),
    },
    apiKey,
  )) as { places?: Place[] } | null;
  const place = found?.places?.[0];
  const placeName = place?.displayName?.text ?? '';
  const { latitude, longitude } = place?.location ?? {};
  if (!place || latitude === undefined || longitude === undefined) return undefined;
  // a search always answers with something: only the place itself will do
  if (!sameName(placeName, name)) return undefined;
  if (haversineDistanceMeters(near, { lat: latitude, lng: longitude }) > MAX_DISTANCE_M) return undefined;
  const photo = place.photos?.find((p) => p.name);
  if (!photo?.name) return undefined;

  // the address without the key in it, so that it can be kept with the place
  const media = (await placesCall(
    `https://places.googleapis.com/v1/${photo.name}/media?maxWidthPx=${PHOTO_WIDTH}&skipHttpRedirect=true`,
    { method: 'GET' },
    apiKey,
  )) as { photoUri?: string } | null;
  if (!media?.photoUri) return undefined;
  const author = photo.authorAttributions?.find((a) => a.displayName);
  const via = 'Google Maps';
  return {
    imageUrl: media.photoUri,
    sourceUrl: place.googleMapsUri || author?.uri || media.photoUri,
    sourceTitle: `${placeName} · ${author?.displayName ? `${author.displayName} / ` : ''}${via}`,
    credit: { name: author?.displayName ?? '', ...(author?.uri ? { url: author.uri } : {}), via },
  };
}

/**
 * A photo of the named place in `town`, from Google Places, when it is there
 * and has one. Undefined without a key, while paused, or when nothing matches.
 */
export function fetchPlacePhoto(name: string, town: string, near: LatLng, lang: string): Promise<AiPhoto | undefined> {
  const apiKey = placesKey();
  if (!apiKey || !name) return Promise.resolve(undefined);
  const key = `${name}|${town}|${lang}`;
  let found = cache.get(key);
  if (!found) {
    found = lookUp(name, town, near, lang, apiKey).catch(() => undefined);
    cache.set(key, found);
  }
  return found;
}

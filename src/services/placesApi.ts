// The one way the app talks to Google Places (API New): the photo lookup
// (placesPhotoService) and the rated-venue lookup (placesVenueService) both
// go through here, so a refused key or "too many requests" pauses both.
//
// Asked only when PLACES_API_KEY is in .env (vite.config.ts lets the browser
// see it; like the other keys it ends up in the bundle, so restrict it to the
// app's sites and to Places API (New) in the Cloud console). Nothing here
// throws: a failed request answers null.

export const PLACES_SEARCH_URL = 'https://places.googleapis.com/v1/places:searchText';
const FETCH_TIMEOUT_MS = 15_000;
// After a refused key or "too many requests", asking again would only fail again.
const PAUSE_MS = 10 * 60_000;
let pausedUntil = 0;

/** The key, unless there is none or Places is paused after a refusal. */
export function placesKey(): string | undefined {
  const apiKey = import.meta.env.PLACES_API_KEY;
  return apiKey && Date.now() >= pausedUntil ? apiKey : undefined;
}

/** Whether Google Places is set up to be asked. */
export function hasPlacesKey(): boolean {
  return !!import.meta.env.PLACES_API_KEY;
}

/** The JSON answer to a Places request, or null when it failed or was refused. */
export async function placesCall(url: string, init: RequestInit, apiKey: string): Promise<unknown> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      ...init,
      headers: { ...init.headers, 'X-Goog-Api-Key': apiKey },
      signal: controller.signal,
    });
    if (!res.ok) {
      console.warn(`[places] ${url.split('?')[0]} refused: HTTP ${res.status}`);
      if (res.status === 401 || res.status === 403 || res.status === 429) pausedUntil = Date.now() + PAUSE_MS;
      return null;
    }
    return await res.json();
  } catch (err) {
    console.warn('[places] request failed:', err);
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

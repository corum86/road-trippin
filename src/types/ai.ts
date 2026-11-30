import type { Interest, LatLng } from './models';

/** What research looks up: a saved place, or the home base (`base`). */
export interface ResearchPlace {
  id: string;
  name: string;
  location: LatLng;
  base?: boolean;
  /**
   * For a day-trip place: the home base it is visited from, which is
   * researched on its own; research of the place leaves the base's own
   * venues and sights out.
   */
  homeBase?: { name: string; location: LatLng };
}

export interface AiPhoto {
  imageUrl: string;
  /** the page the photo comes from */
  sourceUrl: string;
  sourceTitle: string;
  /** who took it, shown on the photo: Google requires it for its photos */
  credit?: { name: string; url?: string; via: string };
}

export interface AiLink {
  label: string;
  url: string;
}

/** One researched sight or thing to do: shown as a card with its photo, text and link. */
export interface AiFinding {
  id: string;
  /** the sight or activity; empty when the model only returned a sentence */
  name: string;
  text: string;
  photo?: AiPhoto;
  link?: AiLink;
  /** the traveller's interests it serves, when research was tailored to any */
  fits?: Interest[];
  added: boolean;
}

export interface DestinationAiResult {
  destinationId: string;
  destinationName: string;
  /** the home base rather than a saved place: its findings are saved to the base */
  base?: boolean;
  status: 'success' | 'error';
  error?: string;
  /** some of the sights come from local guides read for this place (see firecrawlService), not only from what the model recalls */
  grounded?: boolean;
  findings: AiFinding[];
}

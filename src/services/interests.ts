import type { BudgetLevel, Interest, MustHave, Trip, TripPreferences } from '../types/models';
import type { TranslationKey } from '../i18n/translations';

export const INTERESTS: readonly Interest[] = [
  'couple',
  'family',
  'friends',
  'relaxed',
  'active',
  'sightseeing',
  'culture',
  'food',
  'nature',
  'beach',
  'nightlife',
];

const MUST_HAVE_INTEREST: Record<MustHave, Interest> = {
  beach: 'beach',
  food: 'food',
  kids: 'family',
  nightlife: 'nightlife',
};

/** The interests the answers come to, most important first: must-haves, then styles, then the group. */
export function interestsOf(prefs: Pick<TripPreferences, 'group' | 'styles' | 'mustHaves'>): Interest[] {
  return [...new Set<Interest>([...prefs.mustHaves.map((must) => MUST_HAVE_INTEREST[must]), ...prefs.styles, prefs.group])];
}

// What a found place is, as far as its interests tell: the ones naming a kind
// of place come first, a kind of traveller last.
const KIND_ICONS: ReadonlyArray<readonly [Interest, string]> = [
  ['food', 'restaurant'],
  ['nightlife', 'local_bar'],
  ['beach', 'beach_access'],
  ['nature', 'forest'],
  ['active', 'hiking'],
  ['culture', 'museum'],
  ['sightseeing', 'photo_camera'],
  ['relaxed', 'spa'],
  ['family', 'family_restroom'],
  ['friends', 'groups'],
  ['couple', 'favorite'],
];

/** The Material Symbols icon a card without a photo shows, by the interests it serves. */
export function findingIcon(fits: readonly Interest[] | undefined): string {
  return KIND_ICONS.find(([interest]) => fits?.includes(interest))?.[1] ?? 'landscape';
}

/** The label an interest goes by: that of the planner answer it comes from. */
export function interestLabelKey(interest: Interest): TranslationKey {
  if (interest === 'couple' || interest === 'family' || interest === 'friends') return `wizard.group.${interest}`;
  if (interest === 'beach' || interest === 'nightlife') return `wizard.must.${interest}`;
  return `wizard.style.${interest}`;
}

/** What research of a place is tailored to. */
export interface ResearchFocus {
  /** most important first; empty = the place's general highlights */
  interests: Interest[];
  budget: BudgetLevel | null;
  /** month of the visit, 1–12; null when the trip has no dates */
  month: number | null;
}

export function researchFocus(
  prefs: Pick<TripPreferences, 'group' | 'styles' | 'mustHaves' | 'budget'> | undefined,
  startDate: string | null,
): ResearchFocus {
  const month = startDate ? Number(startDate.slice(5, 7)) : NaN;
  return {
    interests: prefs ? interestsOf(prefs) : [],
    budget: prefs?.budget ?? null,
    month: month >= 1 && month <= 12 ? month : null,
  };
}

/** The focus for researching saved places: the last planner run's answers and the trip's dates. */
export function tripResearchFocus(trip: Pick<Trip, 'preferences' | 'startDate'>): ResearchFocus {
  return researchFocus(trip.preferences, trip.startDate);
}

/**
 * The interests the model says a sight serves, kept to the ones that were
 * asked for, in the order they were asked.
 */
export function sanitizeFits(value: unknown, asked: Interest[]): Interest[] {
  if (!Array.isArray(value)) return [];
  const named = new Set(value.filter((v): v is string => typeof v === 'string').map((v) => v.trim().toLowerCase()));
  return asked.filter((interest) => named.has(interest));
}

/** Sights that serve an asked-for interest first; otherwise the order they came in. */
export function interestMatchesFirst<T extends { fits?: Interest[] }>(things: T[]): T[] {
  const fits = (thing: T) => (thing.fits && thing.fits.length > 0 ? 0 : 1);
  return things.map((thing, i) => ({ thing, i })).sort((a, b) => fits(a.thing) - fits(b.thing) || a.i - b.i).map((x) => x.thing);
}

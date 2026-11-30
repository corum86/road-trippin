import { useState } from 'react';
import type { AttractionVisits, Photo, Rating, VacationMapData } from '../../types/models';
import { useI18n } from '../../i18n/context';
import { formatDayLabel } from '../../services/dates';
import { BASE_STOP_ID } from '../../services/tripPlan';
import { Icon } from '../ui/Icon';
import { PhotoThumb } from '../ui/PhotoThumb';
import { allPhotos } from './destinationHelpers';

interface HistoryScreenProps {
  data: VacationMapData;
  variant: 'mobile' | 'desktop';
  /** a place's id, or BASE_STOP_ID for the home base */
  onOpenPlace: (id: string) => void;
}

type HistoryView = 'places' | 'things';

/** A thing to do that was done. */
interface DoneThing {
  name: string;
  placeId: string;
  placeName: string;
  placePhoto?: Photo;
  placeBase: boolean;
  date: string;
  rating?: Rating;
  note?: string;
}

/** A place visited, or where something was done. */
interface VisitedPlace {
  id: string;
  name: string;
  base: boolean;
  photo?: Photo;
  /** the latest day there: the place's visit date or its latest thing done */
  date?: string;
  rating?: Rating;
  note?: string;
  things: DoneThing[];
}

function doneThings(
  place: { id: string; name: string; photo?: Photo; base: boolean },
  visits: AttractionVisits | undefined,
): DoneThing[] {
  return Object.entries(visits ?? {}).flatMap(([name, v]) =>
    v.visitedOn
      ? [
          {
            name,
            placeId: place.id,
            placeName: place.name,
            placePhoto: place.photo,
            placeBase: place.base,
            date: v.visitedOn,
            rating: v.rating,
            note: v.note,
          },
        ]
      : [],
  );
}

const newestFirst = (a?: string, b?: string) => (b ?? '').localeCompare(a ?? '');

/** Where the traveller has been and what they did, by place or as one list of things done. */
export function HistoryScreen({ data, variant, onOpenPlace }: HistoryScreenProps) {
  const { t, lang } = useI18n();
  const [view, setView] = useState<HistoryView>('places');
  const isDesktop = variant === 'desktop';

  const places: VisitedPlace[] = [];
  const home = data.mainLocation;
  if (home) {
    const place = { id: BASE_STOP_ID, name: home.name, photo: home.photos?.[0], base: true };
    const things = doneThings(place, home.attractionVisits);
    if (things.length > 0) places.push({ ...place, things });
  }
  for (const dest of data.destinations) {
    const place = { id: dest.id, name: dest.name, photo: allPhotos(dest)[0], base: false };
    const things = doneThings(place, dest.attractionVisits);
    if (dest.status !== 'visited' && things.length === 0) continue;
    places.push({
      ...place,
      date: dest.status === 'visited' ? dest.visit?.visitedOn : undefined,
      rating: dest.visit?.rating,
      note: dest.visit?.note,
      things,
    });
  }
  for (const place of places) {
    place.things.sort((a, b) => newestFirst(a.date, b.date) || a.name.localeCompare(b.name));
    const latestThing = place.things[0]?.date;
    if (!place.date || (latestThing && latestThing > place.date)) place.date = latestThing ?? place.date;
  }
  places.sort((a, b) => newestFirst(a.date, b.date) || a.name.localeCompare(b.name));
  const things = places
    .flatMap((p) => p.things)
    .sort((a, b) => newestFirst(a.date, b.date) || a.name.localeCompare(b.name));

  return (
    <div className="vm-screen vm-history">
      <div className="vm-scroll">
        {isDesktop ? (
          <div className="vm-desktop-panel-header">
            <div className="vm-desktop-panel-heading">
              <h1 className="vm-desktop-panel-title">{t('tabs.history')}</h1>
            </div>
          </div>
        ) : (
          <h1 className="vm-screen-title">{t('tabs.history')}</h1>
        )}

        <div className="vm-history-top">
          <div className="vm-segmented" role="tablist">
            {(['places', 'things'] as const).map((id) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={view === id}
                className={`vm-segment${view === id ? ' vm-segment-active vm-text-teal' : ''}`}
                onClick={() => setView(id)}
              >
                <Icon name={id === 'places' ? 'location_on' : 'checklist'} size={18} />
                {id === 'places' ? t('history.byPlace') : t('history.things')}
              </button>
            ))}
          </div>
          {places.length > 0 && (
            <div className="vm-meta">
              {places.length === 1 ? t('history.onePlace') : t('history.places', { n: places.length })}
              {' · '}
              {things.length === 1 ? t('history.oneThing') : t('history.thingsDone', { n: things.length })}
            </div>
          )}
        </div>

        {places.length === 0 && (
          <div className="vm-history-empty">
            <Icon name="history" size={32} className="vm-text-faint" />
            <p>{t('history.empty')}</p>
          </div>
        )}

        {view === 'places' && (
          <div className="vm-history-list">
            {places.map((place) => (
              <section key={place.id} className="vm-card vm-history-place">
                <button type="button" className="vm-history-place-head" onClick={() => onOpenPlace(place.id)}>
                  <PhotoThumb
                    photo={place.photo}
                    className="vm-history-place-photo"
                    placeholderIcon={place.base ? 'home' : 'landscape'}
                  />
                  <span className="vm-history-place-text">
                    <span className="vm-history-place-name">{place.name}</span>
                    <span className="vm-meta">
                      {[place.base ? t('base.label') : '', place.date ? formatDayLabel(place.date, lang) : '']
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </span>
                  <Icon name="chevron_right" size={20} className="vm-text-faint" />
                </button>
                {(place.rating || place.note) && (
                  <div className="vm-history-review">
                    {place.rating && <Stars rating={place.rating} />}
                    {place.note && <p className="vm-history-note">{place.note}</p>}
                  </div>
                )}
                {place.things.length > 0 && (
                  <ul className="vm-history-things">
                    {place.things.map((thing) => (
                      <ThingRow key={thing.name} thing={thing} showPlace={false} />
                    ))}
                  </ul>
                )}
              </section>
            ))}
          </div>
        )}

        {view === 'things' && places.length > 0 && (
          <ul className="vm-history-list vm-history-things vm-history-flat">
            {things.map((thing) => (
              <ThingRow
                key={`${thing.placeId}-${thing.name}`}
                thing={thing}
                showPlace
                onOpenPlace={() => onOpenPlace(thing.placeId)}
              />
            ))}
            {things.length === 0 && <li className="vm-meta vm-history-none">{t('history.noThings')}</li>}
          </ul>
        )}
      </div>
    </div>
  );
}

function Stars({ rating }: { rating: Rating }) {
  const { t } = useI18n();
  return (
    <span className="vm-stars vm-history-stars" role="img" aria-label={t('visit.rating', { n: rating })}>
      {[1, 2, 3, 4, 5].map((n) => (
        <span key={n} className={`vm-star${n <= rating ? ' vm-star-on' : ''}`}>
          <Icon name="star" size={16} filled={n <= rating} />
        </span>
      ))}
    </span>
  );
}

function ThingRow({
  thing,
  showPlace,
  onOpenPlace,
}: {
  thing: DoneThing;
  showPlace: boolean;
  onOpenPlace?: () => void;
}) {
  const { lang } = useI18n();
  const content = (
    <>
      {showPlace ? (
        // in the one list, the place's photo says where it was done
        <PhotoThumb
          photo={thing.placePhoto}
          className="vm-history-thing-photo"
          placeholderIcon={thing.placeBase ? 'home' : 'landscape'}
        />
      ) : (
        <Icon name="check_circle" size={20} filled className="vm-text-teal vm-history-thing-icon" />
      )}
      <span className="vm-history-thing-text">
        <span className="vm-history-thing-name">{thing.name}</span>
        <span className="vm-meta">
          {showPlace ? `${thing.placeName} · ` : ''}
          {formatDayLabel(thing.date, lang)}
        </span>
        {thing.rating && <Stars rating={thing.rating} />}
        {thing.note && <span className="vm-history-note">{thing.note}</span>}
      </span>
    </>
  );
  return (
    <li className={showPlace ? 'vm-card vm-history-thing' : 'vm-history-thing'}>
      {onOpenPlace ? (
        <button type="button" className="vm-history-thing-btn" onClick={onOpenPlace}>
          {content}
        </button>
      ) : (
        <div className="vm-history-thing-btn">{content}</div>
      )}
    </li>
  );
}

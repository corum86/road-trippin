import { useMapDataStore } from '../../store/mapDataStore';
import type { AttractionVisits, Photo, VacationMapData } from '../../types/models';
import { useI18n } from '../../i18n/context';
import { formatDayLabel, todayIso } from '../../services/dates';
import { BASE_STOP_ID, tripDayDate, visiblePlan } from '../../services/tripPlan';
import { Icon } from '../ui/Icon';
import { AttractionRow } from './AttractionRow';
import { PhotoThumb } from '../ui/PhotoThumb';
import { allPhotos } from './destinationHelpers';

interface DayScreenProps {
  data: VacationMapData;
  dayIndex: number;
  /** mobile: full-screen layer; desktop: floating panel over the map */
  variant: 'mobile' | 'desktop';
  onBack: () => void;
  /** a place's id, or BASE_STOP_ID for the home base */
  onOpenPlace: (id: string) => void;
}


/** One stop of the day as this screen lists it. */
interface DayStop {
  id: string;
  name: string;
  attractions: string[];
  visits: AttractionVisits;
  base: boolean;
  photo?: Photo;
}

/**
 * One day of the trip: the things to do at each of its stops, to tick off
 * as done, each with a rating and a review once ticked.
 */
export function DayScreen({ data, dayIndex, variant, onBack, onOpenPlace }: DayScreenProps) {
  const { t, lang } = useI18n();
  const updateAttractionVisit = useMapDataStore((s) => s.updateAttractionVisit);
  const isDesktop = variant === 'desktop';
  const { trip, mainLocation: home } = data;
  const dated = !!trip.startDate;
  // what is done on this day is dated to it; an undated trip dates it today
  const dayDate = dated ? tripDayDate(trip, dayIndex) : todayIso();

  const byId = new Map(data.destinations.map((d) => [d.id, d]));
  const stops: DayStop[] = (visiblePlan(trip)[dayIndex] ?? []).flatMap((id): DayStop[] => {
    if (id === BASE_STOP_ID) {
      return home
        ? [
            {
              id,
              name: home.name,
              attractions: home.attractions ?? [],
              visits: home.attractionVisits ?? {},
              base: true,
              photo: home.photos?.[0],
            },
          ]
        : [];
    }
    const dest = byId.get(id);
    return dest
      ? [
          {
            id,
            name: dest.name,
            attractions: dest.attractions,
            visits: dest.attractionVisits ?? {},
            base: false,
            photo: allPhotos(dest)[0],
          },
        ]
      : [];
  });

  const content = (
    <>
      <div className={isDesktop ? 'vm-form-bar vm-desktop-form-bar' : 'vm-form-bar'}>
        {!isDesktop && (
          <button type="button" className="vm-circle-btn vm-form-close" aria-label={t('detail.back')} onClick={onBack}>
            <Icon name="arrow_back" size={24} />
          </button>
        )}
        <h1 className="vm-form-title vm-dayscreen-title">
          {t('trip.dayN', { n: dayIndex + 1 })}
          {dated && <span className="vm-dayscreen-date">{formatDayLabel(dayDate, lang)}</span>}
        </h1>
        {isDesktop && (
          <button
            type="button"
            className="vm-circle-btn vm-desktop-form-close"
            aria-label={t('detail.close')}
            onClick={onBack}
          >
            <Icon name="close" size={22} />
          </button>
        )}
      </div>

      <div className="vm-dayscreen-body">
        <p className="vm-sheet-hint">{t('day.hint')}</p>
        {stops.map((stop) => {
          const done = stop.attractions.filter((a) => stop.visits[a]?.visitedOn).length;
          return (
            <section key={stop.id} className="vm-card vm-dayscreen-stop">
              <button type="button" className="vm-dayscreen-stop-head" onClick={() => onOpenPlace(stop.id)}>
                <PhotoThumb
                  photo={stop.photo}
                  className="vm-dayscreen-thumb"
                  placeholderIcon={stop.base ? 'home' : 'landscape'}
                />
                <span className="vm-dayscreen-stop-name">{stop.name}</span>
                {stop.attractions.length > 0 && (
                  <span className="vm-meta">{t('day.doneOf', { k: done, n: stop.attractions.length })}</span>
                )}
                <Icon name="chevron_right" size={20} className="vm-text-faint" />
              </button>
              {stop.attractions.map((attraction) => (
                <AttractionRow
                  key={attraction}
                  attraction={attraction}
                  visit={stop.visits[attraction]}
                  onChange={(patch) => updateAttractionVisit(stop.id, attraction, patch)}
                  doneDate={dayDate}
                />
              ))}
              {stop.attractions.length === 0 && <div className="vm-meta vm-dayscreen-empty">{t('day.noThings')}</div>}
            </section>
          );
        })}
        {stops.length === 0 && <div className="vm-empty">{t('day.empty')}</div>}
      </div>
    </>
  );

  if (!isDesktop) return <div className="vm-layer vm-detail vm-dayscreen">{content}</div>;
  return (
    <div className="vm-desktop-floating vm-dayscreen">
      <div className="vm-desktop-floating-scroll">{content}</div>
    </div>
  );
}

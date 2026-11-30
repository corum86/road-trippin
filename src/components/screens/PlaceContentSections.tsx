import type { AttractionVisit, AttractionVisits, LinkItem, Photo } from '../../types/models';
import { todayIso } from '../../services/dates';
import { useI18n } from '../../i18n/context';
import { PhotoGallery } from '../panels/PhotoGallery';
import { LinksList } from '../panels/LinksList';
import { Icon } from '../ui/Icon';
import { SectionLabel } from '../ui/SectionLabel';
import { AttractionRow } from './AttractionRow';

interface PlaceContentSectionsProps {
  attractions: string[];
  notes?: string;
  photos: Photo[];
  links: LinkItem[];
  /** the heading over the things to do, and what shows when there are none */
  attractionsLabel: string;
  emptyText: string;
  /** what the traveller ticked, rated and wrote about the things to do */
  visits?: AttractionVisits;
  /** with it, each thing to do can be ticked as done, rated and reviewed */
  onVisit?: (attraction: string, patch: Partial<AttractionVisit>) => void;
}

/** The things to do, notes, photos and links of a place or of the home base. */
export function PlaceContentSections({
  attractions,
  notes,
  photos,
  links,
  attractionsLabel,
  emptyText,
  visits,
  onVisit,
}: PlaceContentSectionsProps) {
  const { t } = useI18n();
  const done = attractions.filter((a) => visits?.[a]?.visitedOn).length;
  return (
    <>
      <section className="vm-detail-section">
        <div className="vm-detail-things-head">
          <SectionLabel>{attractionsLabel}</SectionLabel>
          {onVisit && attractions.length > 0 && (
            <span className="vm-meta">{t('day.doneOf', { k: done, n: attractions.length })}</span>
          )}
        </div>
        {onVisit ? (
          <div className="vm-detail-things">
            {attractions.map((a) => (
              <AttractionRow
                key={a}
                attraction={a}
                visit={visits?.[a]}
                doneDate={todayIso()}
                onChange={(patch) => onVisit(a, patch)}
              />
            ))}
          </div>
        ) : (
          attractions.map((a, i) => (
            <div key={i} className="vm-attraction">
              <Icon name="location_on" size={18} className="vm-text-coral" />
              <span>{a}</span>
            </div>
          ))
        )}
        {attractions.length === 0 && <div className="vm-meta vm-detail-empty">{emptyText}</div>}
      </section>

      {notes && (
        <section className="vm-detail-section">
          <SectionLabel>{t('detail.notes')}</SectionLabel>
          <p className="vm-detail-notes">{notes}</p>
        </section>
      )}

      {photos.length > 0 && (
        <section className="vm-detail-section">
          <SectionLabel>{t('detail.photos')}</SectionLabel>
          <PhotoGallery photos={photos} gridClassName="vm-detail-photos" showCaptions />
        </section>
      )}

      {links.length > 0 && (
        <section className="vm-detail-section vm-detail-links">
          <SectionLabel>{t('detail.links')}</SectionLabel>
          <LinksList links={links} icon={<Icon name="open_in_new" size={18} />} />
        </section>
      )}
    </>
  );
}

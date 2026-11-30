import type { MainLocation } from '../../types/models';
import { useI18n } from '../../i18n/context';
import { Icon } from '../ui/Icon';
import { PlaceContentSections } from './PlaceContentSections';
import { useMapDataStore } from '../../store/mapDataStore';
import { BASE_STOP_ID } from '../../services/tripPlan';

interface BaseDetailScreenProps {
  home: MainLocation;
  /** mobile: full-screen layer; desktop: floating panel over the map */
  variant: 'mobile' | 'desktop';
  /** back (mobile) or close (desktop) */
  onBack: () => void;
  onEdit: () => void;
}

/** The home base: its things to do, notes, photos and links. */
export function BaseDetailScreen({ home, variant, onBack, onEdit }: BaseDetailScreenProps) {
  const { t } = useI18n();
  const isDesktop = variant === 'desktop';
  const updateAttractionVisit = useMapDataStore((s) => s.updateAttractionVisit);
  const photos = home.photos ?? [];
  const hero = photos[0];

  const actions = (
    <div className="vm-detail-actions">
      <button type="button" className="vm-btn vm-btn-tint-coral" onClick={onEdit}>
        {isDesktop && <Icon name="edit" size={18} />}
        {t('detail.edit')}
      </button>
    </div>
  );

  const content = (
    <>
      <div className="vm-hero">
        {hero ? (
          <img src={hero.url} alt={hero.caption ?? ''} />
        ) : (
          <Icon name="home" size={40} className="vm-hero-placeholder" />
        )}
        {isDesktop ? (
          <button type="button" className="vm-hero-btn vm-hero-close" aria-label={t('detail.close')} onClick={onBack}>
            <Icon name="close" size={20} />
          </button>
        ) : (
          <button type="button" className="vm-hero-btn vm-hero-back" aria-label={t('detail.back')} onClick={onBack}>
            <Icon name="arrow_back" size={22} />
          </button>
        )}
        {photos.length > 0 && (
          <span className="vm-hero-count">
            {photos.length === 1 ? t('photos.one') : t('photos.many', { n: photos.length })}
          </span>
        )}
      </div>

      <div className="vm-detail-body">
        <div>
          <h1 className="vm-detail-title">{home.name}</h1>
          <div className="vm-detail-from">{t('base.label')}</div>
        </div>

        <PlaceContentSections
          attractions={home.attractions ?? []}
          notes={home.notes}
          photos={photos}
          links={home.links ?? []}
          attractionsLabel={t('base.thingsToDo')}
          emptyText={t('base.empty')}
          visits={home.attractionVisits}
          onVisit={(attraction, patch) => updateAttractionVisit(BASE_STOP_ID, attraction, patch)}
        />

        {!isDesktop && actions}
      </div>
    </>
  );

  if (!isDesktop) return <div className="vm-layer vm-detail">{content}</div>;

  return (
    <div className="vm-desktop-floating vm-desktop-detail">
      <div className="vm-desktop-floating-scroll">{content}</div>
      <div className="vm-desktop-floating-footer">{actions}</div>
    </div>
  );
}

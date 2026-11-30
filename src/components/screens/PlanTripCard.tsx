import type { Ref } from 'react';
import type { MainLocation } from '../../types/models';
import { useI18n } from '../../i18n/context';
import { shortPlaceName } from '../../services/placeNames';
import { Icon } from '../ui/Icon';

interface PlanTripCardProps {
  home: MainLocation | null;
  onOpenPlanner: () => void;
  /** adds a button for adding a place by hand beside the planner's */
  onAdd?: () => void;
  className?: string;
  ref?: Ref<HTMLDivElement>;
}

/** No places yet: the invitation to the trip planner, on the Trip screen and over the empty map. */
export function PlanTripCard({ home, onOpenPlanner, onAdd, className, ref }: PlanTripCardProps) {
  const { t } = useI18n();
  const startPlanner = (
    <button type="button" className="vm-btn vm-btn-primary" onClick={onOpenPlanner}>
      <Icon name="travel_explore" size={20} />
      {t('trip.startPlanner')}
    </button>
  );
  return (
    <div ref={ref} className={`vm-trip-empty-card${className ? ` ${className}` : ''}`}>
      <Icon name="auto_awesome" size={28} className="vm-text-teal" />
      <h2 className="vm-trip-empty-title">
        {home ? t('trip.planEmptyTitle', { home: shortPlaceName(home.name) }) : t('trip.planEmptyTitleNoHome')}
      </h2>
      <p className="vm-trip-empty-body">{t('trip.planEmptyBody')}</p>
      {onAdd ? (
        <div className="vm-trip-empty-actions">
          {startPlanner}
          <button
            type="button"
            className="vm-btn vm-btn-coral vm-trip-empty-add"
            title={t('form.addDestination')}
            aria-label={t('form.addDestination')}
            onClick={onAdd}
          >
            <Icon name="add" size={24} />
          </button>
        </div>
      ) : (
        startPlanner
      )}
    </div>
  );
}

import { useState } from 'react';
import type { AttractionVisit, Rating } from '../../types/models';
import { useI18n } from '../../i18n/context';
import { formatDayLabel } from '../../services/dates';
import { Icon } from '../ui/Icon';

const RATINGS: Rating[] = [1, 2, 3, 4, 5];

interface AttractionRowProps {
  attraction: string;
  visit: AttractionVisit | undefined;
  /** the date a tick records: the day being looked at, or today */
  doneDate: string;
  onChange: (patch: Partial<AttractionVisit>) => void;
}

/**
 * One thing to do with its tick, and once ticked its stars and review. Used
 * in a trip day's list and in a place's (or the base's) own list; both edit
 * the same record, kept by the thing's text (see AttractionVisit).
 */
export function AttractionRow({ attraction, visit, doneDate, onChange }: AttractionRowProps) {
  const { t, lang } = useI18n();
  const done = !!visit?.visitedOn;
  return (
    <div className={`vm-thing${done ? ' vm-thing-done' : ''}`}>
      <button
        type="button"
        role="checkbox"
        aria-checked={done}
        className="vm-thing-check"
        onClick={() => onChange({ visitedOn: done ? undefined : doneDate })}
      >
        <Icon
          name={done ? 'check_box' : 'check_box_outline_blank'}
          size={24}
          filled={done}
          className={done ? 'vm-text-teal' : 'vm-text-faint'}
        />
        <span className="vm-thing-text">{attraction}</span>
      </button>
      {done && (
        <div className="vm-thing-review">
          <div className="vm-thing-review-head">
            <div className="vm-stars">
              {RATINGS.map((n) => {
                const on = !!visit?.rating && n <= visit.rating;
                return (
                  <button
                    key={n}
                    type="button"
                    className={`vm-star${on ? ' vm-star-on' : ''}`}
                    aria-label={t('visit.rating', { n })}
                    aria-pressed={visit?.rating === n}
                    // the same star again clears the rating
                    onClick={() => onChange({ rating: visit?.rating === n ? undefined : n })}
                  >
                    <Icon name="star" size={22} filled={on} />
                  </button>
                );
              })}
            </div>
            {visit?.visitedOn && visit.visitedOn !== doneDate && (
              <span className="vm-meta">{formatDayLabel(visit.visitedOn, lang)}</span>
            )}
          </div>
          <ReviewNote
            key={visit?.note ?? ''}
            initial={visit?.note ?? ''}
            placeholder={t('day.reviewPlaceholder')}
            onCommit={(note) => onChange({ note: note || undefined })}
          />
        </div>
      )}
    </div>
  );
}

/** Inline-editable review: plain text look, saved when it loses focus. */
function ReviewNote({
  initial,
  placeholder,
  onCommit,
}: {
  initial: string;
  placeholder: string;
  onCommit: (note: string) => void;
}) {
  const [value, setValue] = useState(initial);
  return (
    <textarea
      className="vm-visit-note"
      value={value}
      placeholder={placeholder}
      rows={1}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => {
        if (value.trim() !== initial) onCommit(value.trim());
      }}
    />
  );
}

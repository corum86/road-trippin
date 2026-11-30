import type { Interest } from '../../types/models';
import { useI18n } from '../../i18n/context';
import { interestLabelKey } from '../../services/interests';

/** The traveller's interests a researched sight serves, as small tags; nothing when there are none. */
export function InterestTags({ fits }: { fits?: Interest[] }) {
  const { t } = useI18n();
  if (!fits || fits.length === 0) return null;
  return (
    <span className="vm-fit-tags">
      {fits.map((interest) => (
        <span key={interest} className="vm-fit-tag">
          {t(interestLabelKey(interest))}
        </span>
      ))}
    </span>
  );
}

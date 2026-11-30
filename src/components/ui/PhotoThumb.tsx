import type { Photo } from '../../types/models';
import { Icon } from './Icon';

/** Square photo slot: the destination's first photo, or a striped placeholder with an icon. */
export function PhotoThumb({
  photo,
  className,
  placeholderIcon = 'landscape',
}: {
  photo: Photo | undefined;
  className: string;
  placeholderIcon?: string;
}) {
  return (
    <div className={`vm-thumb ${className}`}>
      {photo ? <img src={photo.url} alt={photo.caption ?? ''} loading="lazy" /> : <Icon name={placeholderIcon} size={22} />}
    </div>
  );
}

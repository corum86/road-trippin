import type { AiPhoto } from '../../types/ai';

/**
 * Who took a photo and where it is from, on the photo's corner. Google Places
 * photos must show their author, with a link to them when there is one.
 */
export function PhotoCredit({ credit }: { credit: NonNullable<AiPhoto['credit']> }) {
  // the source first: when the corner is too narrow, the author's name is what gets cut
  const label = credit.name ? `${credit.via} · ${credit.name}` : credit.via;
  return credit.url ? (
    <a className="vm-photo-credit" href={credit.url} target="_blank" rel="noopener noreferrer" title={label}>
      {label}
    </a>
  ) : (
    <span className="vm-photo-credit" title={label}>
      {label}
    </span>
  );
}

// Telling whether two ways of writing a place's name mean the same place:
// accents, case, spacing and Greek case endings aside. Used to find a place's
// photo by its caption (firecrawlService) and its listing on Google Places
// (placesPhotoService).

/** Lower case and without accents, so that "Πάργας" contains "παργα". */
export function plain(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase();
}

/** Without accents, case, spaces or punctuation: "Με Ζεν" and "ΜεΖέν" are both "μεζεν". */
export function compact(text: string): string {
  return plain(text).replace(/[^\p{L}\p{N}]+/gu, '');
}

/** A word without the ending Greek changes with the case ("Λόφος", "στον Λόφο"). */
export function wordStem(word: string): string {
  if (word.length >= 6) return word.slice(0, -2);
  return word.length === 5 ? word.slice(0, -1) : word;
}

const QUOTED = /[«"“]([^»"”]{2,80})[»"”]/g;

/** Whether a caption is about the named place. */
export function captionNames(caption: string, name: string): boolean {
  const whole = compact(name);
  if (whole.length < 3) return false;
  // a venue in quotes, as Greek writing has it: «Kubrick» for "Kubrick Pure Social Club"
  for (const [, quoted] of caption.matchAll(QUOTED)) {
    const inQuotes = compact(quoted);
    if (inQuotes.length >= 4 && (whole.includes(inQuotes) || inQuotes.includes(whole))) return true;
  }
  // else every word of the name (but short ones like "the", "της"), in any case ending
  const stems = plain(name)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length >= 4 || /\d/.test(word))
    .map(wordStem);
  if (stems.join('').length < 5) return false;
  const text = plain(caption);
  return stems.every((stem) => text.includes(stem));
}

/** Whether two names are the same place's, written either way round ("ΜεΖέν", "Με Ζεν"). */
export function sameName(a: string, b: string): boolean {
  const [x, y] = [compact(a), compact(b)];
  if (x.length >= 4 && y.length >= 4 && (x.includes(y) || y.includes(x))) return true;
  return captionNames(a, b) || captionNames(b, a);
}

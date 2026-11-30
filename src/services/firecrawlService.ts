import type { ResearchPlace } from '../types/ai';
import type { ResearchFocus } from './interests';
import { sourceOfUrl, sourcesFor, topicsFor, type SourceTopic } from './localSources';
import { captionNames, plain, wordStem } from './nameMatch';

// What local guides write about a place, found with Firecrawl's search
// (https://docs.firecrawl.dev/api-reference/endpoint/search) limited to the
// sites in localSources. The pages it finds are read as text and handed to
// the research prompt (see geminiService), so the model can name the taverna
// a critic reviewed instead of only what it recalls.
//
// The endpoint answers without a key at a low rate; FIRECRAWL_API_KEY in
// .env lifts that (vite.config.ts lets the browser see it). A search costs
// 2 credits plus 1 per page read, so about 5 here. Nothing in this file
// throws: whatever goes wrong, research carries on without excerpts.
//
// Research waits for the searches to end before it asks Gemini, so the waits
// here are long: a search has a minute, and one refused for the rate limit is
// asked once more instead of being dropped.

const SEARCH_URL = 'https://api.firecrawl.dev/v2/search';
// Firecrawl is told to give up a little before the request is abandoned
const SEARCH_TIMEOUT_MS = 60_000;
const FETCH_TIMEOUT_MS = 70_000;
// How long to wait before asking again after "too many requests": what the
// refusal says, at most a minute; the limit is counted per minute.
const RATE_LIMIT_WAIT_MS = 20_000;
const MAX_RATE_LIMIT_WAIT_MS = 60_000;

/** One search per topic, for the traveller's most important interests. */
const TOPICS_PER_PLACE = 2;
const PAGES_PER_SEARCH = 3;
// What the prompt has room for: a whole article can run to 20,000 characters.
const EXCERPT_CHARS_PER_PLACE = 12_000;
const MAX_EXCERPT_CHARS = 4_000;

// Searched together with the place's name. Most of the sources write in Greek,
// so each topic is asked for in both languages.
const TOPIC_TERMS: Record<SourceTopic, string> = {
  food: 'εστιατόρια OR ταβέρνες OR φαγητό OR restaurants OR tavernas',
  family: 'παιδιά OR οικογένεια OR kids OR family',
  nightlife: 'μπαρ OR νυχτερινή OR bars OR nightlife',
  travel: 'οδηγός OR αξιοθέατα OR παραλίες OR guide OR beaches',
  outdoors: 'πεζοπορία OR μονοπάτι OR φαράγγι OR hiking OR trail',
};

/** Home, tag, category, author and "page 29" pages list articles; they say nothing themselves. */
const LISTING_PATH = /^\/?$|\/(tags?|category|categories|author|search)\/|\/page\/\d+\/?$/i;

// After a refusal for payment or a bad key, or for the rate limit a second
// time, asking again for each place would only spend the time it takes to fail.
const PAUSE_MS = 10 * 60_000;
let pausedUntil = 0;

/** A photo on one of the pages, with the words printed under it. */
export interface ExcerptPhoto {
  imageUrl: string;
  /** its caption, or else its alt text when that says more than the page's title */
  caption: string;
}

/** Part of a page from one of the listed sources. */
export interface SourceExcerpt {
  url: string;
  title: string;
  /** the source's name, as listed in localSources */
  source: string;
  /** year the page was published, when it says */
  year?: number;
  text: string;
  /** the page's captioned photos, from all of it (not only the excerpt) */
  photos?: ExcerptPhoto[];
}

interface WebResult {
  url?: string;
  title?: string;
  description?: string;
  markdown?: string;
  metadata?: { publishedTime?: unknown };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function search(query: string, domains: string[], mayRetry = true): Promise<WebResult[]> {
  const apiKey = import.meta.env.FIRECRAWL_API_KEY;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(SEARCH_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        query,
        limit: PAGES_PER_SEARCH,
        country: 'GR',
        includeDomains: domains,
        timeout: SEARCH_TIMEOUT_MS,
        scrapeOptions: { formats: ['markdown'], onlyMainContent: true },
      }),
      signal: controller.signal,
    });
    if (res.status === 429 && mayRetry) {
      clearTimeout(timeout);
      const seconds = Number(res.headers.get('Retry-After'));
      const wait = seconds > 0 ? Math.min(seconds * 1000, MAX_RATE_LIMIT_WAIT_MS) : RATE_LIMIT_WAIT_MS;
      console.warn(`[firecrawl] too many requests; search "${query}" is asked again in ${Math.round(wait / 1000)} s`);
      await sleep(wait);
      return await search(query, domains, false);
    }
    if (!res.ok) {
      console.warn(`[firecrawl] search "${query}" was refused: HTTP ${res.status}`);
      if (res.status === 401 || res.status === 402 || res.status === 429) pausedUntil = Date.now() + PAUSE_MS;
      return [];
    }
    const body = (await res.json()) as { data?: { web?: unknown } } | null;
    const web = body?.data?.web;
    return Array.isArray(web) ? (web as WebResult[]) : [];
  } catch (err) {
    console.warn(`[firecrawl] search "${query}" failed:`, err);
    return [];
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * The part of a place's name to look for in a text: its longest word without
 * the ending, which Greek changes with the case ("Ναύπακτος", "στη Ναύπακτο").
 */
function nameStem(name: string): string {
  const longest = plain(name)
    .split(/[^\p{L}]+/u)
    .reduce((a, b) => (b.length > a.length ? b : a), '');
  return wordStem(longest);
}

const MIN_LINE_CHARS = 40;

/**
 * A page's text without its pictures, link addresses and table markup. Short
 * lines go too (menus, buttons, captions), except headings: in a list of
 * restaurants the headings are the names.
 */
function readableLines(markdown: string): string[] {
  return markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<br\s*\/?>/gi, '\n')
    .split('\n')
    .map((line) => {
      const heading = /^\s*(#{1,4})\s+\S/.exec(line)?.[1];
      const text = line
        .replace(/^\s*#+/, '')
        .replace(/[*_|>`\\]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (!/\p{L}{3}/u.test(text)) return '';
      if (heading) return `${heading} ${text}`;
      return text.length >= MIN_LINE_CHARS ? text : '';
    })
    .filter((line) => line.length > 0);
}

/**
 * The lines to keep of a page. One about the place itself is read from the
 * top; of one that covers a whole region, only each line that mentions the
 * place and the ones next to it (its heading, the address under it). A name
 * written in the other alphabet is never found: that page is read from the
 * top too.
 */
function excerptText(result: WebResult, stem: string, maxChars: number): string {
  let lines = readableLines(result.markdown ?? '');
  const aboutPlace = stem.length < 3 || plain(`${result.title ?? ''} ${result.url ?? ''}`).includes(stem);
  if (!aboutPlace) {
    const near = new Set<number>();
    lines.forEach((line, i) => {
      if (plain(line).includes(stem)) for (let j = i - 1; j <= i + 1; j++) near.add(j);
    });
    if (near.size > 0) lines = lines.filter((_, i) => near.has(i));
  }
  // a page that could not be read still has the search result's summary
  const text = lines.length > 0 ? lines.join('\n') : (result.description ?? '').trim();
  return text.slice(0, maxChars).trim();
}

// A photo on a line of its own; one inside a link ("[![…](…)](…)") is a
// teaser for another article and is left out.
const PHOTO_LINE = /^\s*!\[([^\]]*)\]\((https?:\/\/[^)\s]+)(?:\s+"[^"]*")?\)\s*$/;
const NOT_A_PHOTO = /\.svg(?:[?#]|$)|\b(?:icons?|logos?|avatars?|sprites?|placeholder)\b/i;
// a caption is a line or two; anything longer is the article going on
const MAX_CAPTION_CHARS = 200;
const PHOTOS_PER_PAGE = 30;

function inlineText(line: string): string {
  return line
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`\\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The photos of a page with what is written under them. Guides caption their
 * photos with the venue ("Behind the bar at «Kubrick»"), which is how a
 * researched place finds its own picture (see photoFor). A photo with no
 * caption keeps its alt text, unless that is only the page's title again.
 */
function pagePhotos(markdown: string, pageTitle: string): ExcerptPhoto[] {
  const lines = markdown.split('\n');
  const title = plain(pageTitle).slice(0, 30);
  const seen = new Set<string>();
  const photos: ExcerptPhoto[] = [];
  lines.forEach((line, i) => {
    const match = PHOTO_LINE.exec(line);
    if (!match || photos.length >= PHOTOS_PER_PAGE) return;
    const [, alt, imageUrl] = match;
    if (NOT_A_PHOTO.test(imageUrl) || seen.has(imageUrl)) return;
    const next = lines.slice(i + 1).find((l) => l.trim())?.trim() ?? '';
    const underneath =
      next && !/^[#![|>]/.test(next) && next.length <= MAX_CAPTION_CHARS ? inlineText(next) : '';
    const altText = inlineText(alt);
    const caption = underneath || (altText && !(title && plain(altText).startsWith(title)) ? altText : '');
    if (!caption) return;
    seen.add(imageUrl);
    photos.push({ imageUrl, caption });
  });
  return photos;
}

/**
 * A photo the guides captioned with this place's name: from the page the
 * place was taken from first, then from the others. `taken` holds the photos
 * other places already have.
 */
export function photoFor(
  name: string,
  excerpts: SourceExcerpt[],
  ownPage: string | undefined,
  taken: ReadonlySet<string>,
): { photo: ExcerptPhoto; excerpt: SourceExcerpt } | undefined {
  if (!name) return undefined;
  const pages = [...excerpts].sort((a, b) => Number(b.url === ownPage) - Number(a.url === ownPage));
  for (const excerpt of pages) {
    const photo = excerpt.photos?.find((p) => !taken.has(p.imageUrl) && captionNames(p.caption, name));
    if (photo) return { photo, excerpt };
  }
  return undefined;
}

function yearOf(published: unknown): number | undefined {
  const year = typeof published === 'string' ? Number(published.slice(0, 4)) : NaN;
  return year >= 1995 && year <= 2100 ? year : undefined;
}

/**
 * Excerpts about a place from the listed sources, for the traveller's most
 * important interests. Empty when the place is outside the area the sources
 * cover, when nothing was found, or when Firecrawl can't be reached.
 */
export async function fetchLocalExcerpts(dest: ResearchPlace, focus: ResearchFocus): Promise<SourceExcerpt[]> {
  if (Date.now() < pausedUntil) return [];
  // the terms are grouped with brackets: none from the name may get in their way
  const name = dest.name.replace(/[()"]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!name) return [];

  const searches = topicsFor(focus.interests, TOPICS_PER_PLACE).flatMap((topic) => {
    const domains = sourcesFor(topic, dest.location).map((source) => source.domain);
    return domains.length > 0 ? [search(`${name} (${TOPIC_TERMS[topic]})`, domains)] : [];
  });
  const seen = new Set<string>();
  const pages = (await Promise.all(searches)).flat().flatMap((result) => {
    const url = result.url ?? '';
    const source = sourceOfUrl(url);
    if (!source || seen.has(url) || LISTING_PATH.test(new URL(url).pathname)) return [];
    seen.add(url);
    return [{ result, url, source }];
  });
  if (pages.length === 0) return [];

  const stem = nameStem(name);
  const maxChars = Math.min(MAX_EXCERPT_CHARS, Math.floor(EXCERPT_CHARS_PER_PLACE / pages.length));
  return pages.flatMap(({ result, url, source }): SourceExcerpt[] => {
    const text = excerptText(result, stem, maxChars);
    if (!text) return [];
    const year = yearOf(result.metadata?.publishedTime);
    const title = (result.title ?? '').trim() || source.name;
    const photos = pagePhotos(result.markdown ?? '', title);
    return [
      {
        url,
        title,
        source: source.name,
        ...(year ? { year } : {}),
        text,
        ...(photos.length > 0 ? { photos } : {}),
      },
    ];
  });
}

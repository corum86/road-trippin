#!/usr/bin/env node
// Runs the planner's AI steps the way the app does, for a few kinds of
// traveller, and writes down what came back: the suggested day trips with
// their tags, which of them each traveller's answers rank first, and the
// things to do that research finds there for those answers. A reviewer (a
// person, or an agent following scripts/research-eval-review.md) then checks
// the file against the web: are the places real, and do they suit the answers
// they were picked for?
//
//   node scripts/research-eval.mjs                 # all profiles, 2 places each
//   node scripts/research-eval.mjs --profiles family,foodies --picks 3
//   node scripts/research-eval.mjs --dry           # print the prompts, call nothing
//
// It calls Gemini with the key in .env: one request for the suggestions and
// one per researched place (profiles × picks), spaced like the app spaces them.
// Each researched place also costs up to two Firecrawl searches (see
// src/services/firecrawlService.ts).
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createServer } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Planner answers that between them ask for every interest. */
const PROFILES = {
  family: { group: 'family', styles: ['relaxed'], mustHaves: ['kids', 'beach'], budget: 2 },
  foodies: { group: 'couple', styles: ['food', 'culture'], mustHaves: ['food'], budget: 3 },
  friends: { group: 'friends', styles: ['active', 'nature'], mustHaves: ['nightlife'], budget: 1 },
  sightseers: { group: 'couple', styles: ['sightseeing'], mustHaves: [], budget: null },
};

const { values: args } = parseArgs({
  options: {
    home: { type: 'string', default: 'Igoumenitsa' },
    lat: { type: 'string', default: '39.5034' },
    lng: { type: 'string', default: '20.2656' },
    start: { type: 'string', default: new Date().toISOString().slice(0, 10) },
    days: { type: 'string', default: '7' },
    lang: { type: 'string', default: 'en' },
    profiles: { type: 'string', default: Object.keys(PROFILES).join(',') },
    picks: { type: 'string', default: '2' },
    'max-drive': { type: 'string', default: '120' },
    out: { type: 'string', default: 'research-eval.local.json' },
    dry: { type: 'boolean', default: false },
  },
});

const profileIds = args.profiles.split(',').map((id) => id.trim());
const unknown = profileIds.filter((id) => !PROFILES[id]);
if (unknown.length > 0) {
  console.error(`Unknown profile(s): ${unknown.join(', ')}. Known: ${Object.keys(PROFILES).join(', ')}`);
  process.exit(1);
}
const home = { name: args.home, location: { lat: Number(args.lat), lng: Number(args.lng) } };
const picks = Number(args.picks);
const maxDrive = Number(args['max-drive']);

// the app's own modules, through Vite so that import.meta.env carries the key from .env;
// no config file: the /api/data plugin (and the database behind it) stays out of this
const server = await createServer({
  root,
  configFile: false,
  // as in vite.config.ts: the Firecrawl, Groq, OpenRouter and Places keys have no VITE_ prefix
  envPrefix: ['VITE_', 'FIRECRAWL_', 'GROQ_', 'OPENROUTER_', 'PLACES_'],
  logLevel: 'error',
  server: { middlewareMode: true },
  appType: 'custom',
});
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

try {
  const gemini = await server.ssrLoadModule('/src/services/geminiService.ts');
  const interests = await server.ssrLoadModule('/src/services/interests.ts');
  const suggestions = await server.ssrLoadModule('/src/services/tripSuggestions.ts');
  const dates = await server.ssrLoadModule('/src/services/dates.ts');
  const asDestination = (s) => ({ ...s, attractions: [], photos: [], links: [], status: 'planned', favorite: false });

  if (args.dry) {
    const example = asDestination({ id: 'x', name: '<place>', location: home.location });
    for (const id of profileIds) {
      console.log(`\n=== ${id} ===\n${gemini.researchPrompt(example, args.lang, interests.researchFocus(PROFILES[id], args.start))}`);
    }
    process.exit(0);
  }

  console.log(`Asking for day trips around ${home.name}…`);
  const catalog = await suggestions.loadSuggestions(home, [], args.lang, {
    startDate: args.start,
    endDate: dates.addDays(args.start, Number(args.days) - 1),
  });
  console.log(`  ${catalog.length} suggestions`);

  const results = [];
  let asked = 0;
  for (const id of profileIds) {
    const answers = PROFILES[id];
    const focus = interests.researchFocus(answers, args.start);
    const ranked = suggestions.rankSuggestions(
      catalog.filter((s) => suggestions.isReachable(s, maxDrive, true)),
      answers,
    );
    const research = [];
    for (const { suggestion } of ranked.slice(0, picks)) {
      if (asked++ > 0) await sleep(4000);
      console.log(`[${id}] researching ${suggestion.name}…`);
      const result = await gemini.fetchAiFindingsForDestination(asDestination(suggestion), args.lang, focus);
      if (result.status === 'error') console.log(`  failed: ${result.error}`);
      research.push({
        place: suggestion.name,
        location: suggestion.location,
        status: result.status,
        ...(result.error ? { error: result.error } : {}),
        localGuides: result.grounded === true,
        findings: result.findings.map((f) => ({ name: f.name, text: f.text, fits: f.fits ?? [], url: f.link?.url ?? '' })),
      });
    }
    results.push({
      profile: id,
      answers,
      interests: focus.interests,
      ranked: ranked.map((r) => ({
        place: r.suggestion.name,
        score: r.score,
        matched: r.reasons.map((reason) => `${reason.kind}:${reason.value}`),
      })),
      research,
    });
  }

  const out = resolve(process.cwd(), args.out);
  writeFileSync(
    out,
    `${JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        home,
        startDate: args.start,
        lang: args.lang,
        maxDriveMinutes: maxDrive,
        catalog: catalog.map((s) => ({
          place: s.name,
          location: s.location,
          blurb: s.blurb,
          styles: s.styles,
          groups: s.groups,
          mustHaves: s.mustHaves,
          budget: s.budget,
          ferry: s.ferry,
          driveMinutes: Math.round(s.driveMinutes),
        })),
        profiles: results,
      },
      null,
      2,
    )}\n`,
  );
  console.log(`Wrote ${out}`);
} finally {
  await server.close();
}

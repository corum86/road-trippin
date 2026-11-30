/// <reference types="node" />
import type { Collection, Document } from 'mongodb';
import { findSession, json, withDb, type MapDocument } from './_shared.js';

/**
 * Cloud copy of the vacation data: one MongoDB document per account, keyed by
 * the account's id. The request's session (see api/auth.ts) says whose map it
 * is. Runs as a Vercel Function; the Vite dev and preview servers mount the
 * same handlers (see vite.config.ts).
 *
 *   GET /api/data[?rev=<n>]  → { revision, data? }
 *   PUT /api/data  { data }  → { revision }
 *
 * `revision` counts the saves and is null while the account has nothing saved.
 * A GET that names the current revision gets no `data` back, so checking for
 * changes doesn't re-download the map. Without a session both answer 401.
 */

// Vercel rejects larger request bodies itself; enforced here so local dev behaves the same
const MAX_BODY_BYTES = 4.5 * 1024 * 1024;

/** Same shape check the app runs on imported files. */
function isVacationMapData(value: unknown): value is Document {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.version === 'number' &&
    // an object, or null on a map with no home base yet
    typeof v.mainLocation === 'object' &&
    Array.isArray(v.destinations)
  );
}

/** Run `action` on the map of the account the request is signed in to. */
function withMap(
  request: Request,
  action: (maps: Collection<MapDocument>, id: string, url: URL) => Promise<Response>,
): Promise<Response> {
  return withDb(async (db) => {
    const session = await findSession(db, request);
    if (!session) return json({ error: 'unauthorized' }, 401);
    return action(db.collection<MapDocument>('maps'), session.userId, new URL(request.url));
  });
}

export function GET(request: Request): Promise<Response> {
  return withMap(request, async (maps, id, url) => {
    const known = url.searchParams.get('rev');
    if (known !== null) {
      const head = await maps.findOne({ _id: id }, { projection: { revision: 1 } });
      if (!head) return json({ revision: null });
      if (String(head.revision) === known) return json({ revision: head.revision });
    }
    const doc = await maps.findOne({ _id: id });
    return json(doc ? { revision: doc.revision, data: doc.data } : { revision: null });
  });
}

export function PUT(request: Request): Promise<Response> {
  return withMap(request, async (maps, id) => {
    if (Number(request.headers.get('content-length')) > MAX_BODY_BYTES) {
      return json({ error: 'too_large' }, 413);
    }
    const body: unknown = await request.json().catch(() => null);
    const data = body && typeof body === 'object' ? (body as { data?: unknown }).data : undefined;
    if (!isVacationMapData(data)) return json({ error: 'invalid_data' }, 400);
    const saved = await maps.findOneAndUpdate(
      { _id: id },
      { $set: { data, updatedAt: new Date() }, $inc: { revision: 1 } },
      { upsert: true, returnDocument: 'after', projection: { revision: 1 } },
    );
    if (!saved) throw new Error('upsert returned no document');
    return json({ revision: saved.revision });
  });
}

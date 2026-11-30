/// <reference types="node" />
import { createHash } from 'node:crypto';
import { MongoClient, type Db, type Document } from 'mongodb';

/**
 * What the functions in api/ share: the database connection, the documents'
 * shapes and finding out who a request comes from. The underscore keeps Vercel
 * from serving this file as a route of its own.
 *
 * Kept free of imports from src/: Vercel compiles api/ on its own.
 */

export interface MapDocument {
  /** the id of the account the map belongs to */
  _id: string;
  revision: number;
  updatedAt: Date;
  data: Document;
}

export interface UserDocument {
  /** a v4 UUID; also the _id of the account's map */
  _id: string;
  /** trimmed and lowercased; one account per address */
  email: string;
  /** absent on an account that signs in with Google */
  passwordHash?: string;
  /** Google's id for the person; absent on an account with a password */
  googleSub?: string;
  createdAt: Date;
  /** wrong passwords in a row */
  failedLogins?: number;
  /** no password is tried before this */
  lockedUntil?: Date;
}

export interface SessionDocument {
  /** SHA-256 of the session token, so a copy of the database signs nobody in */
  _id: string;
  userId: string;
  createdAt: Date;
  expiresAt: Date;
}

export const SESSION_COOKIE = 'vm_session';

let clientPromise: Promise<MongoClient> | undefined;

/** The database, on a connection reused across requests; null when none is configured. */
async function getDb(): Promise<Db | null> {
  const uri = process.env.MONGODB_URI;
  if (!uri) return null;
  if (!clientPromise) {
    const connecting = new MongoClient(uri, { serverSelectionTimeoutMS: 8000 }).connect();
    clientPromise = connecting;
    // a failed connection must not be cached: the next request tries again
    connecting.catch(() => {
      if (clientPromise === connecting) clientPromise = undefined;
    });
  }
  const client = await clientPromise;
  return client.db(process.env.MONGODB_DB || 'vacation_map');
}

export function json(body: unknown, status = 200, headers?: Record<string, string>): Response {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store', ...headers } });
}

/** Run `action` on the database, turning failures into JSON errors. */
export async function withDb(action: (db: Db) => Promise<Response>): Promise<Response> {
  try {
    const db = await getDb();
    // 501 rather than 503: the app stops asking instead of retrying
    if (!db) return json({ error: 'not_configured' }, 501);
    return await action(db);
  } catch (err) {
    console.error('vacation map request failed:', err);
    return json({ error: 'database_unavailable' }, 503);
  }
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export interface RequestSession extends SessionDocument {
  token: string;
  /** the token came in the browser's cookie rather than in an Authorization header */
  fromCookie: boolean;
}

function cookieValue(request: Request, name: string): string | null {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const separator = part.indexOf('=');
    if (separator > 0 && part.slice(0, separator).trim() === name) return part.slice(separator + 1).trim();
  }
  return null;
}

/** The session the request belongs to: a browser sends its cookie, the Android app a bearer token. */
export async function findSession(db: Db, request: Request): Promise<RequestSession | null> {
  const bearer = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  const token = bearer ?? cookieValue(request, SESSION_COOKIE);
  if (!token) return null;
  const session = await db.collection<SessionDocument>('sessions').findOne({ _id: hashToken(token) });
  // MongoDB removes expired sessions in its own time, up to a minute late
  if (!session || session.expiresAt.getTime() <= Date.now()) return null;
  return { ...session, token, fromCookie: !bearer };
}

/// <reference types="node" />
import {
  createPublicKey,
  randomBytes,
  randomUUID,
  scrypt,
  timingSafeEqual,
  verify,
  type JsonWebKey,
} from 'node:crypto';
import type { Db } from 'mongodb';
import {
  SESSION_COOKIE,
  findSession,
  hashToken,
  json,
  withDb,
  type SessionDocument,
  type UserDocument,
} from './_shared.js';

/**
 * Accounts: who is signed in, and signing up, in and out. An account has an
 * email address and either a password or a Google identity. Runs as a Vercel
 * Function next to api/data.ts, which keeps one map per account.
 *
 *   GET  /api/auth                                    → { user, googleClientId }
 *   POST /api/auth  { action: 'register', email, password }
 *                   { action: 'login', email, password }
 *                   { action: 'google', credential }  → { user }
 *                   { action: 'logout' }              → { user: null }
 *
 * `user` is { id, email }, or null when nobody is signed in. Signing in starts
 * a session: a browser gets it as an HttpOnly cookie; a client that sends
 * `session: 'bearer'` (the Android app) gets `token` in the answer instead and
 * sends it back as `Authorization: Bearer <token>`.
 *
 * Errors are { error } with a 4xx status: invalid_email, weak_password,
 * email_taken, invalid_credentials, use_google, use_password,
 * too_many_attempts, google_unavailable.
 *
 * There is no email service behind this: addresses are not verified and a
 * forgotten password can't be reset.
 */

const SESSION_MS = 60 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_PASSWORD_LENGTH = 8;
// scrypt's cost grows with the input; nobody types a longer one
const MAX_PASSWORD_LENGTH = 200;
const MAX_EMAIL_LENGTH = 254;
const MAX_BODY_BYTES = 16 * 1024;

// wrong passwords in a row before the account pauses, and for how long at first (doubling up to 16 minutes)
const FREE_ATTEMPTS = 5;
const LOCK_MS = 60 * 1000;
const MAX_LOCK_DOUBLINGS = 4;

const SCRYPT_COST = 16384;
const SCRYPT_KEY_BYTES = 64;

const GOOGLE_CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const GOOGLE_ISSUERS = ['accounts.google.com', 'https://accounts.google.com'];

const users = (db: Db) => db.collection<UserDocument>('users');
const sessions = (db: Db) => db.collection<SessionDocument>('sessions');

let indexesReady: Promise<unknown> | undefined;

/** One account per address and per Google identity; MongoDB clears out expired sessions. */
function ensureIndexes(db: Db): Promise<unknown> {
  if (!indexesReady) {
    const creating = Promise.all([
      users(db).createIndex({ email: 1 }, { unique: true }),
      users(db).createIndex({ googleSub: 1 }, { unique: true, sparse: true }),
      sessions(db).createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    ]);
    indexesReady = creating;
    creating.catch(() => {
      if (indexesReady === creating) indexesReady = undefined;
    });
  }
  return indexesReady;
}

function normalizeEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  return email.length <= MAX_EMAIL_LENGTH && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

function scryptKey(password: string, salt: Buffer, cost: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, SCRYPT_KEY_BYTES, { N: cost }, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

/** `scrypt$<cost>$<salt>$<key>`: the cost travels with the hash, so it can be raised later. */
async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scryptKey(password, salt, SCRYPT_COST);
  return `scrypt$${SCRYPT_COST}$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, cost, salt, key] = stored.split('$');
  if (scheme !== 'scrypt' || !cost || !salt || !key) return false;
  const expected = Buffer.from(key, 'base64url');
  const actual = await scryptKey(password, Buffer.from(salt, 'base64url'), Number(cost));
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function isDuplicateKey(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 11000;
}

function sessionCookie(request: Request, token: string, maxAgeSeconds: number): string {
  // http only on a developer's machine, where a Secure cookie would not come back
  const https =
    new URL(request.url).protocol === 'https:' || request.headers.get('x-forwarded-proto') === 'https';
  // Path=/api: the pages and their assets have no use for it
  return `${SESSION_COOKIE}=${token}; Path=/api; Max-Age=${maxAgeSeconds}; HttpOnly; SameSite=Lax${https ? '; Secure' : ''}`;
}

const account = (user: Pick<UserDocument, '_id' | 'email'>) => ({ id: user._id, email: user.email });

async function startSession(
  db: Db,
  request: Request,
  user: UserDocument,
  body: Record<string, unknown>,
): Promise<Response> {
  const token = randomBytes(32).toString('base64url');
  const now = Date.now();
  await sessions(db).insertOne({
    _id: hashToken(token),
    userId: user._id,
    createdAt: new Date(now),
    expiresAt: new Date(now + SESSION_MS),
  });
  if (body.session === 'bearer') return json({ user: account(user), token });
  return json({ user: account(user) }, 200, { 'set-cookie': sessionCookie(request, token, SESSION_MS / 1000) });
}

async function register(db: Db, request: Request, body: Record<string, unknown>): Promise<Response> {
  const email = normalizeEmail(body.email);
  if (!email) return json({ error: 'invalid_email' }, 400);
  const { password } = body;
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
    return json({ error: 'weak_password' }, 400);
  }
  const user: UserDocument = {
    _id: randomUUID(),
    email,
    passwordHash: await hashPassword(password),
    createdAt: new Date(),
  };
  try {
    await users(db).insertOne(user);
  } catch (err) {
    if (isDuplicateKey(err)) return json({ error: 'email_taken' }, 409);
    throw err;
  }
  return startSession(db, request, user, body);
}

async function login(db: Db, request: Request, body: Record<string, unknown>): Promise<Response> {
  const email = normalizeEmail(body.email);
  const { password } = body;
  if (!email || typeof password !== 'string' || password.length > MAX_PASSWORD_LENGTH) {
    return json({ error: 'invalid_credentials' }, 401);
  }
  const user = await users(db).findOne({ email });
  if (!user) return json({ error: 'invalid_credentials' }, 401);
  // signing up already tells whether an address has an account, so saying how it signs in gives nothing more away
  if (!user.passwordHash) return json({ error: 'use_google' }, 401);
  if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
    return json({ error: 'too_many_attempts' }, 429);
  }
  if (!(await verifyPassword(password, user.passwordHash))) {
    const counted = await users(db).findOneAndUpdate(
      { _id: user._id },
      { $inc: { failedLogins: 1 } },
      { returnDocument: 'after', projection: { failedLogins: 1 } },
    );
    const doublings = Math.min((counted?.failedLogins ?? 1) - FREE_ATTEMPTS, MAX_LOCK_DOUBLINGS);
    if (doublings >= 0) {
      const lockedUntil = new Date(Date.now() + LOCK_MS * 2 ** doublings);
      await users(db).updateOne({ _id: user._id }, { $set: { lockedUntil } });
    }
    return json({ error: 'invalid_credentials' }, 401);
  }
  if (user.failedLogins) {
    await users(db).updateOne({ _id: user._id }, { $unset: { failedLogins: '', lockedUntil: '' } });
  }
  return startSession(db, request, user, body);
}

interface GoogleIdentity {
  sub: string;
  email: string;
}

let googleKeys: { keys: Array<JsonWebKey & { kid?: string }>; expires: number } | undefined;

/** Google's current signing keys, kept for as long as Google says they hold. */
async function fetchGoogleKeys(): Promise<Array<JsonWebKey & { kid?: string }>> {
  if (googleKeys && googleKeys.expires > Date.now()) return googleKeys.keys;
  const res = await fetch(GOOGLE_CERTS_URL);
  if (!res.ok) throw new Error(`Google signing keys: HTTP ${res.status}`);
  const { keys } = (await res.json()) as { keys: Array<JsonWebKey & { kid?: string }> };
  const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get('cache-control') ?? '')?.[1] ?? 3600);
  googleKeys = { keys, expires: Date.now() + maxAge * 1000 };
  return keys;
}

function decodeJwtPart(part: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * Who a Google ID token (what "Sign in with Google" hands the app) speaks for;
 * null unless Google signed it, for this app, and it is still valid.
 */
async function verifyGoogleIdToken(credential: unknown, clientId: string): Promise<GoogleIdentity | null> {
  if (typeof credential !== 'string' || credential.length > MAX_BODY_BYTES) return null;
  const [headerPart, payloadPart, signaturePart, ...rest] = credential.split('.');
  if (!headerPart || !payloadPart || !signaturePart || rest.length > 0) return null;
  const header = decodeJwtPart(headerPart);
  const payload = decodeJwtPart(payloadPart);
  if (!header || !payload || header.alg !== 'RS256' || typeof header.kid !== 'string') return null;

  const jwk = (await fetchGoogleKeys()).find((key) => key.kid === header.kid);
  if (!jwk) return null;
  const signed = verify(
    'RSA-SHA256',
    Buffer.from(`${headerPart}.${payloadPart}`),
    createPublicKey({ key: jwk, format: 'jwk' }),
    Buffer.from(signaturePart, 'base64url'),
  );
  if (!signed) return null;

  const { iss, aud, exp, sub, email, email_verified: emailVerified } = payload;
  if (typeof iss !== 'string' || !GOOGLE_ISSUERS.includes(iss)) return null;
  if (aud !== clientId) return null;
  if (typeof exp !== 'number' || exp * 1000 <= Date.now()) return null;
  if (typeof sub !== 'string' || typeof email !== 'string') return null;
  if (emailVerified !== true && emailVerified !== 'true') return null;
  return { sub, email };
}

async function googleSignIn(db: Db, request: Request, body: Record<string, unknown>): Promise<Response> {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) return json({ error: 'google_unavailable' }, 400);
  const identity = await verifyGoogleIdToken(body.credential, clientId);
  const email = identity && normalizeEmail(identity.email);
  if (!identity || !email) return json({ error: 'invalid_credentials' }, 401);

  let user = await users(db).findOne({ googleSub: identity.sub });
  if (!user) {
    user = { _id: randomUUID(), email, googleSub: identity.sub, createdAt: new Date() };
    try {
      await users(db).insertOne(user);
    } catch (err) {
      if (!isDuplicateKey(err)) throw err;
      // two sign-ins of a new person at once: the other one made the account
      user = await users(db).findOne({ googleSub: identity.sub });
      // or the address belongs to an account with a password. Nobody checked that its owner
      // is the address's owner, so the two are not merged.
      if (!user) return json({ error: 'use_password' }, 409);
    }
  }
  return startSession(db, request, user, body);
}

async function logout(db: Db, request: Request): Promise<Response> {
  const session = await findSession(db, request);
  if (session) await sessions(db).deleteOne({ _id: session._id });
  return json({ user: null }, 200, { 'set-cookie': sessionCookie(request, '', 0) });
}

export function GET(request: Request): Promise<Response> {
  return withDb(async (db) => {
    // not a secret: the sign-in button needs it, and the apps get it here rather than at build time
    const googleClientId = process.env.GOOGLE_CLIENT_ID || null;
    const session = await findSession(db, request);
    const user = session && (await users(db).findOne({ _id: session.userId }, { projection: { email: 1 } }));
    if (!session || !user) return json({ user: null, googleClientId });

    // an account in use stays signed in: the session's end moves out, at most once a day
    let headers: Record<string, string> | undefined;
    if (session.expiresAt.getTime() - Date.now() < SESSION_MS - DAY_MS) {
      await sessions(db).updateOne({ _id: session._id }, { $set: { expiresAt: new Date(Date.now() + SESSION_MS) } });
      if (session.fromCookie) headers = { 'set-cookie': sessionCookie(request, session.token, SESSION_MS / 1000) };
    }
    return json({ user: account(user), googleClientId }, 200, headers);
  });
}

export function POST(request: Request): Promise<Response> {
  return withDb(async (db) => {
    // JSON only: a form on another site can't post that, so it can't sign a visitor in to an account of its choosing
    const isJson = request.headers.get('content-type')?.includes('application/json') ?? false;
    if (!isJson || Number(request.headers.get('content-length')) > MAX_BODY_BYTES) {
      return json({ error: 'invalid_request' }, 400);
    }
    const parsed: unknown = await request.json().catch(() => null);
    if (!parsed || typeof parsed !== 'object') return json({ error: 'invalid_request' }, 400);
    const body = parsed as Record<string, unknown>;
    await ensureIndexes(db);
    switch (body.action) {
      case 'register':
        return register(db, request, body);
      case 'login':
        return login(db, request, body);
      case 'google':
        return googleSignIn(db, request, body);
      case 'logout':
        return logout(db, request);
      default:
        return json({ error: 'invalid_request' }, 400);
    }
  });
}

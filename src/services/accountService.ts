import { apiRequest } from './cloudDataService';

const AUTH_API_URL = '/api/auth';

export interface AccountUser {
  id: string;
  email: string;
}

export interface SessionInfo {
  /** who this browser is signed in as; null when nobody is */
  user: AccountUser | null;
  /** set when the backend offers "Sign in with Google" */
  googleClientId: string | null;
}

/** Who is signed in. The session itself is an HttpOnly cookie the page can't read. */
export function fetchSession(): Promise<SessionInfo> {
  return apiRequest<SessionInfo>(AUTH_API_URL);
}

async function post(body: Record<string, unknown>): Promise<AccountUser | null> {
  const answer = await apiRequest<{ user: AccountUser | null }>(AUTH_API_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return answer.user;
}

async function signedIn(body: Record<string, unknown>): Promise<AccountUser> {
  const user = await post(body);
  if (!user) throw new Error('The backend signed nobody in');
  return user;
}

/** Create an account and sign in to it. */
export function register(email: string, password: string): Promise<AccountUser> {
  return signedIn({ action: 'register', email, password });
}

export function login(email: string, password: string): Promise<AccountUser> {
  return signedIn({ action: 'login', email, password });
}

/** Sign in (creating the account on the first time) with the ID token Google's button hands over. */
export function loginWithGoogle(credential: string): Promise<AccountUser> {
  return signedIn({ action: 'google', credential });
}

export async function logout(): Promise<void> {
  await post({ action: 'logout' });
}

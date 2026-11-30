import type { VacationMapData } from '../types/models';

const DATA_API_URL = '/api/data';

/** The backend answered, but not with what was asked for. */
export class CloudRequestError extends Error {
  readonly status: number;
  /** the backend's own word for what went wrong (`email_taken`, …), when it gave one */
  readonly code: string | null;

  constructor(status: number, code: string | null = null) {
    super(`Cloud request failed: HTTP ${status}`);
    this.status = status;
    this.code = code;
  }

  /** nothing is listening (static hosting) or no database is configured: not worth retrying */
  get noBackend(): boolean {
    return this.status === 404 || this.status === 405 || this.status === 501;
  }

  get tooLarge(): boolean {
    return this.status === 413;
  }

  /** nobody is signed in, as far as the backend can tell */
  get unauthorized(): boolean {
    return this.status === 401;
  }
}

/** A request to one of the app's own /api endpoints; the session cookie goes along by itself. */
export async function apiRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, cache: 'no-store' });
  const isJson = res.headers.get('content-type')?.includes('application/json') ?? false;
  if (!res.ok) {
    const body = isJson ? ((await res.json().catch(() => null)) as { error?: unknown } | null) : null;
    throw new CloudRequestError(res.status, typeof body?.error === 'string' ? body.error : null);
  }
  // a static host may answer any path with its HTML page
  if (!isJson) throw new CloudRequestError(404);
  return (await res.json()) as T;
}

export interface CloudSnapshot {
  /** counts the saves; null while the account has nothing saved */
  revision: number | null;
  /** absent when the revision asked about is still the current one */
  data?: VacationMapData;
}

/** The signed-in account's map; without its data if `knownRevision` is still current. */
export function fetchCloudData(knownRevision: number | null): Promise<CloudSnapshot> {
  return apiRequest<CloudSnapshot>(knownRevision === null ? DATA_API_URL : `${DATA_API_URL}?rev=${knownRevision}`);
}

/** Save `data` as the signed-in account's map, replacing what is there; resolves to the new revision. */
export async function saveCloudData(data: VacationMapData): Promise<number> {
  const saved = await apiRequest<{ revision: number }>(DATA_API_URL, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ data }),
  });
  return saved.revision;
}

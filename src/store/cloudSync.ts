import { create } from 'zustand';
import { CURRENT_DATA_VERSION, type VacationMapData } from '../types/models';
import { CloudRequestError, fetchCloudData, saveCloudData } from '../services/cloudDataService';
import {
  fetchSession,
  login,
  loginWithGoogle,
  logout,
  register,
  type AccountUser,
} from '../services/accountService';
import { emptyVacationMapData, migrateVacationMapData, useMapDataStore } from './mapDataStore';

/**
 * The account this browser is signed in to, and keeping that account's map in
 * MongoDB (through /api/auth and /api/data) in step with the store.
 *
 * The app works without an account: the map then lives in localStorage only.
 * Signed in, localStorage stays the working copy, so the app opens at once and
 * works offline. This module uploads every change and brings in what the
 * account's other devices saved. It syncs the map as a whole and the last
 * write wins: a device with changes of its own uploads them over the cloud copy.
 */

const META_KEY = 'vacation-map-sync';
// long enough to gather a burst of edits (dragging stops, typing) into one save
const SAVE_DELAY_MS = 1000;
const RETRY_DELAY_MS = 30_000;

export type SyncStatus =
  | 'connecting'
  /** no backend to talk to: the data lives on this device only, and there are no accounts */
  | 'unavailable'
  /** nobody is signed in: the data lives on this device only */
  | 'signedOut'
  | 'saving'
  | 'synced'
  /** the cloud can't be reached; changes wait on this device */
  | 'offline'
  /** the map is over the backend's size limit */
  | 'tooLarge'
  /** the cloud copy was written by a newer build than this one */
  | 'outdated';

export type SignInResult =
  | 'ok'
  /** signed in, but the account's map would replace unsaved data here: see `conflict` */
  | 'conflict'
  | 'invalidEmail'
  | 'weakPassword'
  | 'emailTaken'
  | 'invalidCredentials'
  /** the address belongs to an account that signs in with Google */
  | 'useGoogle'
  /** the address belongs to an account that signs in with a password */
  | 'usePassword'
  | 'tooManyAttempts'
  /** Google's sign-in did not vouch for anyone */
  | 'googleFailed'
  | 'outdated'
  | 'failed';

interface CloudSyncState {
  status: SyncStatus;
  /** the account this browser is signed in to */
  user: AccountUser | null;
  /** the session ended without a sign-out: the account's map is still on this device */
  expired: boolean;
  /** set when the backend offers "Sign in with Google" */
  googleClientId: string | null;
  /** an account whose sign-in waits for `resolveConflict`: its map would replace unsaved data here */
  conflict: AccountUser | null;
  /** create an account and sign in to it; the map on this device becomes the account's */
  register: (email: string, password: string) => Promise<SignInResult>;
  signIn: (email: string, password: string) => Promise<SignInResult>;
  /** sign in with the ID token Google's button handed over */
  signInWithGoogle: (credential: string) => Promise<SignInResult>;
  /** finish the waiting sign-in by replacing this device's data, or call it off */
  resolveConflict: (replace: boolean) => void;
  /** sign out and take the account's map off this device; false if the backend could not be told */
  signOut: () => Promise<boolean>;
}

interface SyncMeta {
  /** the account the data on this device belongs to; null while it is nobody's */
  userId: string | null;
  /** that account's address, to show while the backend can't be asked */
  email: string | null;
  /** this browser holds a session for that account, as far as it knows */
  signedIn: boolean;
  /** the cloud revision this device last saw; null while the account has nothing saved */
  revision: number | null;
  /** this device has changes no account's cloud copy has */
  dirty: boolean;
}

function parseMeta(text: string | null): SyncMeta | null {
  try {
    const saved = JSON.parse(text ?? 'null') as Partial<SyncMeta> | null;
    if (!saved || typeof saved !== 'object') return null;
    const userId = typeof saved.userId === 'string' ? saved.userId : null;
    const seenRevision = typeof saved.revision === 'number';
    return {
      userId,
      email: userId && typeof saved.email === 'string' ? saved.email : null,
      signedIn: userId !== null && saved.signedIn === true,
      revision: userId && seenRevision ? (saved.revision as number) : null,
      // what a build from before accounts saved under a sync code is this device's own to keep
      dirty: saved.dirty !== false || (userId === null && seenRevision),
    };
  } catch {
    return null;
  }
}

function readMeta(): SyncMeta | null {
  try {
    return parseMeta(localStorage.getItem(META_KEY));
  } catch {
    return null;
  }
}

// On the first run, data already in this browser is the user's own; a fresh
// browser only holds the bundled seed, which isn't worth an account's space.
let meta: SyncMeta = readMeta() ?? {
  userId: null,
  email: null,
  signedIn: false,
  revision: null,
  dirty: useMapDataStore.getState().data !== null,
};

function saveMeta(patch: Partial<SyncMeta>) {
  meta = { ...meta, ...patch };
  try {
    localStorage.setItem(META_KEY, JSON.stringify(meta));
  } catch {
    // storage unavailable or full: syncing still works for this session
  }
}

/** What an account has saved in the cloud. */
interface SavedMap {
  data: VacationMapData;
  revision: number;
}

/** the store's data object known to need no upload: it matches the cloud copy, or is nobody's */
let syncedData: VacationMapData | null = null;
let saveTimer: number | undefined;
let retryTimer: number | undefined;
let running = false;
let started = false;
/** the backend has said who is signed in (or that there is no backend) */
let sessionChecked = false;
let checkingSession = false;
/** counts the sign-ins and sign-outs, so an answer from before one isn't acted on after it */
let accountChanges = 0;
let pendingConflict: { user: AccountUser; saved: SavedMap | null } | null = null;

/** Put `data` on this device as something that is not an edit of the user's. */
function replaceDeviceData(data: VacationMapData) {
  syncedData = data;
  const { selectedDestinationId } = useMapDataStore.getState();
  useMapDataStore.setState({
    data,
    loadError: null,
    // an open place stays open if the new data still has it
    selectedDestinationId: data.destinations.some((d) => d.id === selectedDestinationId)
      ? selectedDestinationId
      : null,
  });
}

/** Replace this device's data with the cloud copy. */
function adopt(remote: VacationMapData, revision: number) {
  saveMeta({ revision, dirty: false });
  replaceDeviceData(migrateVacationMapData(remote));
}

function clearTimers() {
  window.clearTimeout(saveTimer);
  window.clearTimeout(retryTimer);
}

const SIGN_IN_ERRORS: Record<string, SignInResult> = {
  invalid_email: 'invalidEmail',
  weak_password: 'weakPassword',
  email_taken: 'emailTaken',
  invalid_credentials: 'invalidCredentials',
  use_google: 'useGoogle',
  use_password: 'usePassword',
  too_many_attempts: 'tooManyAttempts',
};

/** This browser now has a session for `user`: make the device's data that account's. */
function enter(user: AccountUser, replacement?: { saved: SavedMap | null }) {
  clearTimers();
  if (replacement) {
    saveMeta({ userId: user.id, email: user.email, signedIn: true, revision: null, dirty: false });
    if (replacement.saved) adopt(replacement.saved.data, replacement.saved.revision);
    else replaceDeviceData(emptyVacationMapData());
  } else {
    // the map on this device is, or now becomes, the account's
    saveMeta({ userId: user.id, email: user.email, signedIn: true });
  }
  useCloudSyncStore.setState({ user, expired: false, conflict: null, status: 'connecting' });
  void sync();
}

/** End a session the app won't use, without waiting to hear how it went. */
function dropSession() {
  void logout().catch(() => {
    // unreachable: the session runs out by itself
  });
}

/** Sign in through `request`, then settle whose map this device shows. */
async function signInWith(request: () => Promise<AccountUser>): Promise<SignInResult> {
  let user: AccountUser;
  try {
    user = await request();
  } catch (err) {
    return (err instanceof CloudRequestError && err.code && SIGN_IN_ERRORS[err.code]) || 'failed';
  }
  accountChanges++;
  // back in the account this device's map belongs to: carry on where it stopped
  if (meta.userId === user.id) {
    enter(user);
    return 'ok';
  }
  let saved: SavedMap | null;
  try {
    const snapshot = await fetchCloudData(null);
    saved = snapshot.revision !== null && snapshot.data ? { data: snapshot.data, revision: snapshot.revision } : null;
  } catch {
    dropSession();
    return 'failed';
  }
  // a newer build's data would lose fields on its way through this one
  if (saved && saved.data.version > CURRENT_DATA_VERSION) {
    dropSession();
    return 'outdated';
  }
  // a map that is nobody's yet goes into an account that has none
  if (!saved && meta.userId === null) {
    enter(user);
    return 'ok';
  }
  if (meta.dirty) {
    pendingConflict = { user, saved };
    useCloudSyncStore.setState({ conflict: user });
    return 'conflict';
  }
  enter(user, { saved });
  return 'ok';
}

export const useCloudSyncStore = create<CloudSyncState>()((set) => ({
  status: 'connecting',
  user: meta.signedIn && meta.userId ? { id: meta.userId, email: meta.email ?? '' } : null,
  expired: meta.userId !== null && !meta.signedIn,
  googleClientId: null,
  conflict: null,

  register: (email, password) => signInWith(() => register(email, password)),
  signIn: (email, password) => signInWith(() => login(email, password)),
  signInWithGoogle: async (credential) => {
    const result = await signInWith(() => loginWithGoogle(credential));
    return result === 'invalidCredentials' ? 'googleFailed' : result;
  },

  resolveConflict: (replace) => {
    const waiting = pendingConflict;
    pendingConflict = null;
    set({ conflict: null });
    if (!waiting) return;
    if (replace) enter(waiting.user, { saved: waiting.saved });
    else dropSession();
  },

  signOut: async () => {
    // a last try at saving what is still waiting
    if (meta.dirty) await sync();
    try {
      await logout();
    } catch {
      return false;
    }
    accountChanges++;
    clearTimers();
    saveMeta({ userId: null, email: null, signedIn: false, revision: null, dirty: false });
    replaceDeviceData(emptyVacationMapData());
    set({ user: null, expired: false, status: 'signedOut' });
    return true;
  },
}));

function setStatus(status: SyncStatus) {
  useCloudSyncStore.setState({ status });
}

/** Nothing to sync with: nobody is signed in, or syncing can't work for the rest of this session. */
function isStopped(): boolean {
  const { status, user } = useCloudSyncStore.getState();
  return !user || status === 'unavailable' || status === 'outdated';
}

/** Bring in what another device saved. */
async function pull(user: AccountUser) {
  const snapshot = await fetchCloudData(meta.revision);
  // signed out or into another account, or edited, while the request was out
  if (useCloudSyncStore.getState().user !== user || meta.dirty) return;
  if (snapshot.revision === null) {
    // the cloud copy this device once saved is gone: save it again
    if (meta.revision !== null) saveMeta({ revision: null, dirty: true });
    return;
  }
  if (!snapshot.data) return;
  // a newer build's data would lose fields on its way through this one
  if (snapshot.data.version > CURRENT_DATA_VERSION) setStatus('outdated');
  else adopt(snapshot.data, snapshot.revision);
}

/** Upload the current data; changes made meanwhile leave it dirty for another round. */
async function push(user: AccountUser) {
  const data = useMapDataStore.getState().data;
  if (!data) {
    saveMeta({ dirty: false });
    return;
  }
  setStatus('saving');
  const revision = await saveCloudData(data);
  if (useCloudSyncStore.getState().user !== user) return;
  syncedData = data;
  saveMeta({ revision, dirty: useMapDataStore.getState().data !== data });
}

/** One round with the cloud: upload this device's changes, or else fetch the others'. */
async function sync() {
  window.clearTimeout(saveTimer);
  const { user } = useCloudSyncStore.getState();
  // a round already under way picks up changes made since it started
  if (running || !user || isStopped()) return;
  running = true;
  window.clearTimeout(retryTimer);
  const current = () => useCloudSyncStore.getState().user === user;
  try {
    if (!meta.dirty) await pull(user);
    while (current() && meta.dirty && !isStopped()) await push(user);
    if (current() && !isStopped()) setStatus('synced');
  } catch (err) {
    if (!current()) {
      // signed out or into another account meanwhile: not this round's to report
    } else if (err instanceof CloudRequestError && err.unauthorized) {
      // the session ran out or was ended elsewhere; the data stays for when its owner is back
      saveMeta({ signedIn: false });
      useCloudSyncStore.setState({ user: null, expired: true, status: 'signedOut' });
    } else if (err instanceof CloudRequestError && err.noBackend) {
      setStatus('unavailable');
    } else if (err instanceof CloudRequestError && err.tooLarge) {
      // sending it again unchanged would fail the same way; the next edit retries
      setStatus('tooLarge');
    } else {
      setStatus('offline');
      retryTimer = window.setTimeout(() => void sync(), RETRY_DELAY_MS);
    }
  } finally {
    running = false;
  }
}

/** Ask the backend who this browser is signed in as. */
async function checkSession() {
  if (checkingSession) return;
  checkingSession = true;
  const before = accountChanges;
  try {
    const session = await fetchSession();
    sessionChecked = true;
    useCloudSyncStore.setState({ googleClientId: session.googleClientId });
    // someone signed in or out while the answer was on its way: it describes the time before
    if (accountChanges !== before) return;
    if (session.user && session.user.id === meta.userId) {
      saveMeta({ signedIn: true, email: session.user.email });
      useCloudSyncStore.setState({ user: session.user, expired: false });
      void sync();
    } else {
      // a session for another account than this device's map: a sign-in that was never finished
      if (session.user) dropSession();
      if (meta.signedIn) saveMeta({ signedIn: false });
      useCloudSyncStore.setState({ user: null, expired: meta.userId !== null, status: 'signedOut' });
    }
  } catch (err) {
    if (err instanceof CloudRequestError && err.noBackend) {
      sessionChecked = true;
      setStatus('unavailable');
    } else if (useCloudSyncStore.getState().status === 'connecting') {
      // can't be asked now: carry on as last known, and ask again once back online or in view
      setStatus(useCloudSyncStore.getState().user ? 'offline' : 'signedOut');
    }
  } finally {
    checkingSession = false;
  }
}

/** Back online or in view: look for changes from elsewhere. */
function wake() {
  if (sessionChecked) void sync();
  else void checkSession();
}

/** Start the account and its syncing. Call once, at startup. */
export function startCloudSync() {
  if (started) return;
  started = true;
  saveMeta({});

  useMapDataStore.subscribe((state, prev) => {
    if (state.data === prev.data || state.data === syncedData) return;
    // the first data a fresh browser gets is the bundled seed: nothing of the user's to save
    if (!prev.data) return;
    if (!meta.dirty) saveMeta({ dirty: true });
    if (isStopped()) return;
    if (useCloudSyncStore.getState().status === 'synced') setStatus('saving');
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => void sync(), SAVE_DELAY_MS);
  });

  window.addEventListener('online', wake);
  window.addEventListener('focus', wake);
  document.addEventListener('visibilitychange', () => {
    // coming back: look for changes from elsewhere; leaving: don't sit on a pending save
    if (document.visibilityState === 'visible' || meta.dirty) wake();
  });
  // another tab signed in or out: its data is not what this tab shows any more
  window.addEventListener('storage', (event) => {
    if (event.key !== META_KEY) return;
    const theirs = parseMeta(event.newValue);
    if (theirs && (theirs.userId !== meta.userId || theirs.signedIn !== meta.signedIn)) window.location.reload();
  });

  void checkSession();
}

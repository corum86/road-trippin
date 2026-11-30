import { useEffect, useRef, useState } from 'react';
import { useCloudSyncStore, type SignInResult, type SyncStatus } from '../../store/cloudSync';
import { useI18n } from '../../i18n/context';
import type { TranslationKey } from '../../i18n/translations';

// 'unavailable' and 'signedOut' have no line: there is no account to report on then
const STATUS_KEYS: Record<Exclude<SyncStatus, 'unavailable' | 'signedOut'>, TranslationKey> = {
  connecting: 'sync.status.connecting',
  saving: 'sync.status.saving',
  synced: 'sync.status.synced',
  offline: 'sync.status.offline',
  tooLarge: 'sync.status.tooLarge',
  outdated: 'sync.status.outdated',
};

const ERROR_KEYS: Record<Exclude<SignInResult, 'ok' | 'conflict'>, TranslationKey> = {
  invalidEmail: 'account.error.invalidEmail',
  weakPassword: 'account.error.weakPassword',
  emailTaken: 'account.error.emailTaken',
  invalidCredentials: 'account.error.invalidCredentials',
  useGoogle: 'account.error.useGoogle',
  usePassword: 'account.error.usePassword',
  tooManyAttempts: 'account.error.tooManyAttempts',
  googleFailed: 'account.error.google',
  outdated: 'sync.status.outdated',
  failed: 'account.error.failed',
};

const GOOGLE_SCRIPT_URL = 'https://accounts.google.com/gsi/client';
const GOOGLE_BUTTON_MAX_WIDTH = 400;

/** The part of Google Identity Services this app uses. */
interface GoogleIdApi {
  initialize(options: { client_id: string; callback: (response: { credential?: string }) => void }): void;
  renderButton(parent: HTMLElement, options: Record<string, string | number>): void;
}

declare global {
  interface Window {
    google?: { accounts: { id: GoogleIdApi } };
  }
}

let googleScript: Promise<GoogleIdApi> | undefined;

/** Google's sign-in script, loaded the first time someone gets to see the button. */
function loadGoogleIdentity(): Promise<GoogleIdApi> {
  googleScript ??= new Promise<GoogleIdApi>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = GOOGLE_SCRIPT_URL;
    script.async = true;
    script.onload = () => {
      const api = window.google?.accounts.id;
      if (api) resolve(api);
      else reject(new Error('Google Identity Services did not load'));
    };
    script.onerror = () => {
      // blocked or offline: the next visit to Settings tries again
      googleScript = undefined;
      script.remove();
      reject(new Error('Google Identity Services could not be loaded'));
    };
    document.head.append(script);
  });
  return googleScript;
}

/** Google's own "Continue with Google" button; hands over the ID token of whoever signs in. */
function GoogleSignInButton({ clientId, onCredential }: { clientId: string; onCredential: (credential: string) => void }) {
  const { t, lang } = useI18n();
  const holder = useRef<HTMLDivElement>(null);
  const latest = useRef(onCredential);
  const [available, setAvailable] = useState(true);

  useEffect(() => {
    latest.current = onCredential;
  }, [onCredential]);

  useEffect(() => {
    let cancelled = false;
    loadGoogleIdentity().then(
      (google) => {
        const parent = holder.current;
        if (cancelled || !parent) return;
        google.initialize({
          client_id: clientId,
          callback: (response) => {
            if (response.credential) latest.current(response.credential);
          },
        });
        google.renderButton(parent, {
          type: 'standard',
          theme: 'outline',
          size: 'large',
          shape: 'pill',
          text: 'continue_with',
          locale: lang,
          width: Math.min(GOOGLE_BUTTON_MAX_WIDTH, parent.clientWidth),
        });
      },
      () => {
        if (!cancelled) setAvailable(false);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [clientId, lang]);

  if (!available) return null;
  return (
    <>
      <div className="vm-account-or" aria-hidden="true">
        {t('account.or')}
      </div>
      <div ref={holder} className="vm-account-google" />
    </>
  );
}

type Mode = 'signIn' | 'register';

/**
 * The account: signing in or up while signed out, and the cloud save status
 * with a way out while signed in.
 */
export function AccountControls() {
  const { t } = useI18n();
  const status = useCloudSyncStore((s) => s.status);
  const user = useCloudSyncStore((s) => s.user);
  const expired = useCloudSyncStore((s) => s.expired);
  const conflict = useCloudSyncStore((s) => s.conflict);
  const googleClientId = useCloudSyncStore((s) => s.googleClientId);
  const register = useCloudSyncStore((s) => s.register);
  const signIn = useCloudSyncStore((s) => s.signIn);
  const signInWithGoogle = useCloudSyncStore((s) => s.signInWithGoogle);
  const resolveConflict = useCloudSyncStore((s) => s.resolveConflict);
  const signOut = useCloudSyncStore((s) => s.signOut);
  const [mode, setMode] = useState<Mode>('signIn');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<TranslationKey | null>(null);
  const [confirmingSignOut, setConfirmingSignOut] = useState(false);

  if (status === 'unavailable') return null;

  async function run(request: () => Promise<SignInResult>) {
    setError(null);
    setBusy(true);
    const result = await request();
    setBusy(false);
    if (result === 'ok' || result === 'conflict') setPassword('');
    else setError(ERROR_KEYS[result]);
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    void run(() => (mode === 'register' ? register(email, password) : signIn(email, password)));
  }

  async function handleSignOut() {
    setError(null);
    setBusy(true);
    const done = await signOut();
    setBusy(false);
    setConfirmingSignOut(false);
    if (!done) setError('account.error.signOutFailed');
  }

  if (user) {
    const tone = status === 'synced' ? 'ok' : status === 'connecting' || status === 'saving' ? 'busy' : 'warn';
    return (
      <div className="vm-card vm-sync-card">
        {status !== 'signedOut' && (
          <div className={`vm-sync-status vm-sync-status-${tone}`} role="status">
            <span className="vm-sync-dot" aria-hidden="true" />
            {t(STATUS_KEYS[status])}
          </div>
        )}
        <div className="vm-option-group">
          <span className="vm-option-label">{t('account.signedInAs')}</span>
          <div className="vm-sync-row">
            <span className="vm-account-email">{user.email}</span>
            {!confirmingSignOut && (
              <button type="button" className="vm-option" onClick={() => setConfirmingSignOut(true)}>
                {t('account.signOut')}
              </button>
            )}
          </div>
        </div>
        {confirmingSignOut && (
          <div className="vm-account-confirm" role="alert">
            <p>
              {[t('account.confirmSignOut'), status !== 'synced' && t('account.confirmSignOutUnsaved')]
                .filter(Boolean)
                .join(' ')}
            </p>
            <div className="vm-options">
              <button type="button" className="vm-option" disabled={busy} onClick={() => setConfirmingSignOut(false)}>
                {t('form.cancel')}
              </button>
              <button type="button" className="vm-option vm-option-danger" disabled={busy} onClick={handleSignOut}>
                {t('account.signOut')}
              </button>
            </div>
          </div>
        )}
        {error && (
          <div className="vm-form-error" role="alert">
            {t(error)}
          </div>
        )}
      </div>
    );
  }

  if (conflict) {
    return (
      <div className="vm-card vm-sync-card">
        <div className="vm-account-confirm" role="alert">
          <strong>{t('account.conflictTitle')}</strong>
          <p>{t('account.conflict', { email: conflict.email })}</p>
          <div className="vm-options">
            <button type="button" className="vm-option" onClick={() => resolveConflict(false)}>
              {t('form.cancel')}
            </button>
            <button type="button" className="vm-option vm-option-danger" onClick={() => resolveConflict(true)}>
              {t('account.conflictAction')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="vm-card vm-sync-card">
      {expired && (
        <div className="vm-sync-status vm-sync-status-warn" role="status">
          <span className="vm-sync-dot" aria-hidden="true" />
          {t('account.expired')}
        </div>
      )}
      <div className="vm-segmented" role="group" aria-label={t('account.title')}>
        {(['signIn', 'register'] as const).map((m) => (
          <button
            key={m}
            type="button"
            className={`vm-segment${mode === m ? ' vm-segment-active vm-text-teal' : ''}`}
            aria-pressed={mode === m}
            onClick={() => {
              setMode(m);
              setError(null);
            }}
          >
            {t(m === 'register' ? 'account.register' : 'account.signIn')}
          </button>
        ))}
      </div>
      <form className="vm-account-form" onSubmit={handleSubmit}>
        <input
          className="vm-input vm-input-sm"
          type="email"
          name="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder={t('account.email')}
          aria-label={t('account.email')}
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          required
        />
        <input
          className="vm-input vm-input-sm"
          type="password"
          name="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder={mode === 'register' ? t('account.passwordHint') : t('account.password')}
          aria-label={t('account.password')}
          autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
          required
        />
        {error && (
          <div className="vm-form-error" role="alert">
            {t(error)}
          </div>
        )}
        <button type="submit" className="vm-btn vm-btn-primary" disabled={busy || !email.trim() || !password}>
          {t(mode === 'register' ? 'account.register' : 'account.signIn')}
        </button>
      </form>
      {googleClientId && (
        <GoogleSignInButton clientId={googleClientId} onCredential={(c) => void run(() => signInWithGoogle(c))} />
      )}
    </div>
  );
}

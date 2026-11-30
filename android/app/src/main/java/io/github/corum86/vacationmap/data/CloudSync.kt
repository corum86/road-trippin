package io.github.corum86.vacationmap.data

import io.github.corum86.vacationmap.logic.dataVersionOf
import io.github.corum86.vacationmap.logic.migrateVacationMapData
import io.github.corum86.vacationmap.model.CURRENT_DATA_VERSION
import io.github.corum86.vacationmap.model.VacationMapData
import io.github.corum86.vacationmap.net.AccountUser
import io.github.corum86.vacationmap.net.CloudApi
import io.github.corum86.vacationmap.net.CloudRequestException
import io.github.corum86.vacationmap.net.Session
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement

// long enough to gather a burst of edits (dragging stops, typing) into one save
private const val SAVE_DELAY_MS = 1000L
private const val RETRY_DELAY_MS = 30_000L

enum class SyncStatus(val id: String) {
    Connecting("connecting"),

    /** no backend to talk to: the data lives on this device only, and there are no accounts */
    Unavailable("unavailable"),

    /** nobody is signed in: the data lives on this device only */
    SignedOut("signedOut"),
    Saving("saving"),
    Synced("synced"),

    /** the cloud can't be reached; changes wait on this device */
    Offline("offline"),

    /** the map is over the backend's size limit */
    TooLarge("tooLarge"),

    /** the cloud copy was written by a newer build than this one */
    Outdated("outdated"),
}

enum class SignInResult {
    Ok,

    /** signed in, but the account's map would replace unsaved data here: see [CloudSync.conflict] */
    Conflict,
    InvalidEmail,
    WeakPassword,
    EmailTaken,
    InvalidCredentials,

    /** the address belongs to an account that signs in with Google */
    UseGoogle,

    /** the address belongs to an account that signs in with a password */
    UsePassword,
    TooManyAttempts,

    /** Google's sign-in did not vouch for anyone */
    GoogleFailed,
    Outdated,
    Failed,
}

data class SyncMeta(
    /** the account the data on this device belongs to; null while it is nobody's */
    val userId: String?,
    /** that account's address, to show while the backend can't be asked */
    val email: String?,
    /** the session this device holds for that account; null while signed out */
    val token: String?,
    /** the cloud revision this device last saw; null while the account has nothing saved */
    val revision: Long?,
    /** this device has changes no account's cloud copy has */
    val dirty: Boolean,
)

interface SyncMetaStorage {
    fun read(): SyncMeta?

    fun write(meta: SyncMeta)
}

/** What an account has saved in the cloud. */
private class SavedMap(val data: JsonElement, val revision: Long)

private val SIGN_IN_ERRORS = mapOf(
    "invalid_email" to SignInResult.InvalidEmail,
    "weak_password" to SignInResult.WeakPassword,
    "email_taken" to SignInResult.EmailTaken,
    "invalid_credentials" to SignInResult.InvalidCredentials,
    "use_google" to SignInResult.UseGoogle,
    "use_password" to SignInResult.UsePassword,
    "too_many_attempts" to SignInResult.TooManyAttempts,
)

/**
 * The account this device is signed in to, and keeping that account's map in
 * MongoDB (through the web app's /api/auth and /api/data) in step with the
 * store: the Kotlin counterpart of src/store/cloudSync.ts.
 *
 * The app works without an account: the map then lives on this device only.
 * Signed in, the file on this device stays the working copy, so the app opens
 * at once and works offline. This class uploads every change and brings in
 * what the account's other devices saved. It syncs the map as a whole and the
 * last write wins: a device with changes of its own uploads them over the
 * cloud copy.
 *
 * Everything here runs on `scope`'s (single-threaded) dispatcher.
 */
class CloudSync(
    private val store: MapDataStore,
    private val api: CloudApi,
    private val metaStorage: SyncMetaStorage,
    private val scope: CoroutineScope,
) {
    private val savedMeta: SyncMeta? = metaStorage.read()
    private var meta: SyncMeta = savedMeta ?: SyncMeta(userId = null, email = null, token = null, revision = null, dirty = false)

    private val _status = MutableStateFlow(SyncStatus.Connecting)
    val status: StateFlow<SyncStatus> = _status.asStateFlow()

    private val _user = MutableStateFlow(signedInUser())

    /** the account this device is signed in to */
    val user: StateFlow<AccountUser?> = _user.asStateFlow()

    private val _expired = MutableStateFlow(meta.userId != null && meta.token == null)

    /** the session ended without a sign-out: the account's map is still on this device */
    val expired: StateFlow<Boolean> = _expired.asStateFlow()

    private val _googleClientId = MutableStateFlow<String?>(null)

    /** set when the backend offers "Sign in with Google" */
    val googleClientId: StateFlow<String?> = _googleClientId.asStateFlow()

    private val _conflict = MutableStateFlow<AccountUser?>(null)

    /** an account whose sign-in waits for [resolveConflict]: its map would replace unsaved data here */
    val conflict: StateFlow<AccountUser?> = _conflict.asStateFlow()

    /** the store's data known to need no upload: it matches the cloud copy, or is nobody's */
    private var syncedData: VacationMapData? = null
    private var saveJob: Job? = null
    private var retryJob: Job? = null
    private var running = false
    private var started = false

    /** the backend has said who is signed in (or that there is no backend) */
    private var sessionChecked = false
    private var checkingSession = false

    /** counts the sign-ins and sign-outs, so an answer from before one isn't acted on after it */
    private var accountChanges = 0
    private var pendingConflict: Pair<Session, SavedMap?>? = null

    private fun signedInUser(): AccountUser? {
        val id = meta.userId
        return if (id != null && meta.token != null) AccountUser(id, meta.email.orEmpty()) else null
    }

    private fun saveMeta(next: SyncMeta) {
        meta = next
        try {
            metaStorage.write(next)
        } catch (_: Exception) {
            // storage unavailable or full: syncing still works for this session
        }
    }

    /** Nothing to sync with: nobody is signed in, or syncing can't work for the rest of this session. */
    private fun isStopped(): Boolean =
        _user.value == null || _status.value == SyncStatus.Unavailable || _status.value == SyncStatus.Outdated

    /** Put `data` on this device as something that is not an edit of the user's. */
    private fun replaceDeviceData(data: VacationMapData) {
        syncedData = data
        store.adoptRemote(data)
    }

    /** Replace this device's data with the cloud copy. */
    private fun adopt(remote: JsonElement, revision: Long) {
        saveMeta(meta.copy(revision = revision, dirty = false))
        replaceDeviceData(migrateVacationMapData(remote))
    }

    private fun cancelTimers() {
        saveJob?.cancel()
        saveJob = null
        retryJob?.cancel()
        retryJob = null
    }

    /** This device now has a session for an account: make the device's data that account's. */
    private fun enter(session: Session, replace: Boolean = false, replacement: SavedMap? = null) {
        cancelTimers()
        accountChanges++
        val user = session.user
        if (replace) {
            saveMeta(SyncMeta(userId = user.id, email = user.email, token = session.token, revision = null, dirty = false))
            if (replacement != null) adopt(replacement.data, replacement.revision) else replaceDeviceData(emptyVacationMapData())
        } else {
            // the map on this device is, or now becomes, the account's
            saveMeta(meta.copy(userId = user.id, email = user.email, token = session.token))
        }
        _user.value = user
        _expired.value = false
        _conflict.value = null
        _status.value = SyncStatus.Connecting
        sync()
    }

    /** End a session the app won't use, without waiting to hear how it went. */
    private fun dropSession(token: String) {
        scope.launch {
            try {
                api.logout(token)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // unreachable: the session runs out by itself
            }
        }
    }

    /** Sign in through `request`, then settle whose map this device shows. */
    private suspend fun signInWith(request: suspend () -> Session): SignInResult {
        if (!api.isConfigured) return SignInResult.Failed
        val session = try {
            request()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            return (e as? CloudRequestException)?.code?.let { SIGN_IN_ERRORS[it] } ?: SignInResult.Failed
        }
        // back in the account this device's map belongs to: carry on where it stopped
        if (meta.userId == session.user.id) {
            enter(session)
            return SignInResult.Ok
        }
        val saved = try {
            val snapshot = api.fetch(session.token, null)
            if (snapshot.revision != null && snapshot.data != null) SavedMap(snapshot.data, snapshot.revision) else null
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            dropSession(session.token)
            return SignInResult.Failed
        }
        // a newer build's data would lose fields on its way through this one
        if (saved != null && (dataVersionOf(saved.data) ?: 0) > CURRENT_DATA_VERSION) {
            dropSession(session.token)
            return SignInResult.Outdated
        }
        // a map that is nobody's yet goes into an account that has none
        if (saved == null && meta.userId == null) {
            enter(session)
            return SignInResult.Ok
        }
        if (meta.dirty) {
            pendingConflict = session to saved
            _conflict.value = session.user
            return SignInResult.Conflict
        }
        enter(session, replace = true, replacement = saved)
        return SignInResult.Ok
    }

    /** Create an account and sign in to it; the map on this device becomes the account's. */
    suspend fun register(email: String, password: String): SignInResult = signInWith { api.register(email, password) }

    suspend fun signIn(email: String, password: String): SignInResult = signInWith { api.login(email, password) }

    /** Sign in with the ID token Google's sign-in handed over. */
    suspend fun signInWithGoogle(credential: String): SignInResult =
        when (val result = signInWith { api.loginWithGoogle(credential) }) {
            SignInResult.InvalidCredentials -> SignInResult.GoogleFailed
            else -> result
        }

    /** Finish the waiting sign-in by replacing this device's data, or call it off. */
    fun resolveConflict(replace: Boolean) {
        val (session, saved) = pendingConflict ?: return
        pendingConflict = null
        _conflict.value = null
        if (replace) enter(session, replace = true, replacement = saved) else dropSession(session.token)
    }

    /** Sign out and take the account's map off this device; false if the backend could not be told. */
    suspend fun signOut(): Boolean {
        val token = meta.token ?: return true
        // a last try at saving what is still waiting
        if (meta.dirty) runSync()
        try {
            api.logout(token)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            return false
        }
        accountChanges++
        cancelTimers()
        saveMeta(SyncMeta(userId = null, email = null, token = null, revision = null, dirty = false))
        replaceDeviceData(emptyVacationMapData())
        _user.value = null
        _expired.value = false
        _status.value = SyncStatus.SignedOut
        return true
    }

    /** Bring in what another device saved. */
    private suspend fun pull(token: String) {
        val account = accountChanges
        val snapshot = api.fetch(token, meta.revision)
        // signed out or into another account, or edited, while the request was out
        if (accountChanges != account || meta.dirty) return
        if (snapshot.revision == null) {
            // the cloud copy this device once saved is gone: save it again
            if (meta.revision != null) saveMeta(meta.copy(revision = null, dirty = true))
            return
        }
        val remote = snapshot.data ?: return
        // a newer build's data would lose fields on its way through this one
        if ((dataVersionOf(remote) ?: 0) > CURRENT_DATA_VERSION) {
            _status.value = SyncStatus.Outdated
        } else {
            adopt(remote, snapshot.revision)
        }
    }

    /** Upload the current data; changes made meanwhile leave it dirty for another round. */
    private suspend fun push(token: String) {
        val account = accountChanges
        val data = store.data
        if (data == null) {
            saveMeta(meta.copy(dirty = false))
            return
        }
        _status.value = SyncStatus.Saving
        val revision = api.save(token, data)
        if (accountChanges != account) return
        syncedData = data
        saveMeta(meta.copy(revision = revision, dirty = store.data != data))
    }

    /** One round with the cloud: upload this device's changes, or else fetch the others'. */
    private suspend fun runSync() {
        saveJob?.cancel()
        saveJob = null
        val token = meta.token
        // a round already under way picks up changes made since it started
        if (running || token == null || isStopped()) return
        running = true
        retryJob?.cancel()
        retryJob = null
        val account = accountChanges
        try {
            if (!meta.dirty) pull(token)
            while (accountChanges == account && meta.dirty && !isStopped()) push(token)
            if (accountChanges == account && !isStopped()) _status.value = SyncStatus.Synced
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (accountChanges != account) {
                // signed out or into another account meanwhile: not this round's to report
            } else if (e is CloudRequestException && e.unauthorized) {
                endSession()
            } else if (e is CloudRequestException && e.noBackend) {
                _status.value = SyncStatus.Unavailable
            } else if (e is CloudRequestException && e.tooLarge) {
                // sending it again unchanged would fail the same way; the next edit retries
                _status.value = SyncStatus.TooLarge
            } else {
                _status.value = SyncStatus.Offline
                retryJob = scope.launch {
                    delay(RETRY_DELAY_MS)
                    retryJob = null
                    sync()
                }
            }
        } finally {
            running = false
        }
    }

    /** The session ran out or was ended elsewhere; the data stays for when its owner is back. */
    private fun endSession() {
        accountChanges++
        if (meta.token != null) saveMeta(meta.copy(token = null))
        _user.value = null
        _expired.value = meta.userId != null
        _status.value = SyncStatus.SignedOut
    }

    /** Ask the backend who this device is signed in as. */
    private suspend fun checkSession() {
        if (checkingSession) return
        checkingSession = true
        val account = accountChanges
        try {
            val session = api.session(meta.token)
            sessionChecked = true
            _googleClientId.value = session.googleClientId
            // someone signed in or out while the answer was on its way: it describes the time before
            if (accountChanges != account) return
            if (session.user != null && session.user.id == meta.userId) {
                saveMeta(meta.copy(email = session.user.email))
                _user.value = session.user
                _expired.value = false
                sync()
            } else {
                endSession()
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (e is CloudRequestException && e.noBackend) {
                sessionChecked = true
                _status.value = SyncStatus.Unavailable
            } else if (_status.value == SyncStatus.Connecting) {
                // can't be asked now: carry on as last known, and ask again on the next resume
                _status.value = if (_user.value != null) SyncStatus.Offline else SyncStatus.SignedOut
            }
        } finally {
            checkingSession = false
        }
    }

    /** Start a round with the cloud (a no-op while one is under way). */
    fun sync() {
        if (!started) return
        scope.launch { runSync() }
    }

    /** The app came to the foreground or the network came back: look for changes from elsewhere. */
    fun onResume() {
        if (!started) return
        if (sessionChecked) sync() else scope.launch { checkSession() }
    }

    /** The app is leaving the foreground: don't sit on a pending save. */
    fun onPause() {
        if (meta.dirty) sync()
    }

    /** Start the account and its syncing. Call once, after the store has loaded. */
    fun start() {
        if (started) return
        started = true
        // On the first run, data already on this device is the user's own; a fresh
        // install only holds the bundled seed, which isn't worth an account's space.
        saveMeta(if (savedMeta == null) meta.copy(dirty = store.loadedFromSavedCopy) else meta)

        if (!api.isConfigured) {
            _status.value = SyncStatus.Unavailable
            return
        }

        var previous = store.data
        scope.launch {
            store.state.map { it.data }.distinctUntilChanged().collect { data ->
                val before = previous
                previous = data
                if (data == before || data == syncedData) return@collect
                // the first data a fresh install gets is the bundled seed: nothing of the user's to save
                if (before == null) return@collect
                if (!meta.dirty) saveMeta(meta.copy(dirty = true))
                if (isStopped()) return@collect
                if (_status.value == SyncStatus.Synced) _status.value = SyncStatus.Saving
                saveJob?.cancel()
                saveJob = scope.launch {
                    delay(SAVE_DELAY_MS)
                    saveJob = null
                    sync()
                }
            }
        }

        scope.launch { checkSession() }
    }
}

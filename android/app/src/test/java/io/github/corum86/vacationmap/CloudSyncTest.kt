package io.github.corum86.vacationmap

import android.content.Context
import androidx.core.content.edit
import androidx.test.core.app.ApplicationProvider
import io.github.corum86.vacationmap.data.CloudSync
import io.github.corum86.vacationmap.data.MapDataStore
import io.github.corum86.vacationmap.data.PrefsSyncMetaStorage
import io.github.corum86.vacationmap.data.SignInResult
import io.github.corum86.vacationmap.data.SyncMeta
import io.github.corum86.vacationmap.data.SyncStatus
import io.github.corum86.vacationmap.model.AppJson
import io.github.corum86.vacationmap.model.MainLocation
import io.github.corum86.vacationmap.model.VacationMapData
import io.github.corum86.vacationmap.net.AccountUser
import io.github.corum86.vacationmap.net.CloudApi
import io.github.corum86.vacationmap.net.CloudRequestException
import io.github.corum86.vacationmap.net.CloudSnapshot
import io.github.corum86.vacationmap.net.Session
import io.github.corum86.vacationmap.net.SessionInfo
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.encodeToJsonElement
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.IOException

private const val ANN = "ann@example.com"
private const val BEN = "ben@example.com"
private const val PASSWORD = "correct horse"

/** The backend, in memory: accounts, their sessions, and one revision counter and document per account. */
private class FakeCloud : CloudApi(fakeHttpClient(), "https://example.invalid") {
    class Doc(val revision: Long, val data: JsonElement)

    /** `password` is null on an account that signs in with Google */
    class Account(val user: AccountUser, val password: String?)

    val accounts = HashMap<String, Account>()
    val sessions = HashMap<String, AccountUser>()
    val docs = HashMap<String, Doc>()
    var googleClientId: String? = null
    var failWith: Exception? = null
    var saves = 0
    var fetches = 0
    private var tokens = 0

    private fun open(user: AccountUser): Session {
        val token = "token-${++tokens}"
        sessions[token] = user
        return Session(user, token)
    }

    private fun newAccount(email: String, password: String?): Account =
        Account(AccountUser("user-${accounts.size + 1}", email), password).also { accounts[email] = it }

    private fun userOf(token: String): AccountUser = sessions[token] ?: throw CloudRequestException(401, "unauthorized")

    fun doc(email: String): Doc? = docs[accounts.getValue(email).user.id]

    fun tripName(email: String): JsonElement = ((doc(email)!!.data as JsonObject).getValue("trip") as JsonObject).getValue("name")

    override suspend fun session(token: String?): SessionInfo {
        failWith?.let { throw it }
        return SessionInfo(sessions[token], googleClientId)
    }

    override suspend fun register(email: String, password: String): Session {
        failWith?.let { throw it }
        if (email in accounts) throw CloudRequestException(409, "email_taken")
        return open(newAccount(email, password).user)
    }

    override suspend fun login(email: String, password: String): Session {
        failWith?.let { throw it }
        val account = accounts[email] ?: throw CloudRequestException(401, "invalid_credentials")
        if (account.password == null) throw CloudRequestException(401, "use_google")
        if (account.password != password) throw CloudRequestException(401, "invalid_credentials")
        return open(account.user)
    }

    /** The fake's Google ID token is the address it vouches for; anything without an @ is not Google's. */
    override suspend fun loginWithGoogle(credential: String): Session {
        failWith?.let { throw it }
        if ('@' !in credential) throw CloudRequestException(401, "invalid_credentials")
        val account = accounts[credential] ?: newAccount(credential, null)
        if (account.password != null) throw CloudRequestException(409, "use_password")
        return open(account.user)
    }

    override suspend fun logout(token: String) {
        failWith?.let { throw it }
        sessions.remove(token)
    }

    override suspend fun fetch(token: String, knownRevision: Long?): CloudSnapshot {
        fetches++
        failWith?.let { throw it }
        val doc = docs[userOf(token).id] ?: return CloudSnapshot(null, null)
        return CloudSnapshot(doc.revision, doc.data.takeIf { doc.revision != knownRevision })
    }

    override suspend fun save(token: String, data: VacationMapData): Long {
        saves++
        failWith?.let { throw it }
        val id = userOf(token).id
        val revision = (docs[id]?.revision ?: 0) + 1
        docs[id] = Doc(revision, AppJson.encodeToJsonElement<VacationMapData>(data))
        return revision
    }
}

/**
 * The account decides whose map this device shows, and cloud sync when this
 * device's data goes up and when another device's comes down; getting either
 * wrong loses someone's trip. The store's seed needs Android assets, hence
 * Robolectric.
 */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class CloudSyncTest {
    private val cloud = FakeCloud()
    private val meta = MemorySyncMeta()

    /** A device: its store, and its sync started. */
    private fun TestScope.startSync(
        store: MapDataStore = loadedStore(),
        meta: MemorySyncMeta = this@CloudSyncTest.meta,
    ): Pair<MapDataStore, CloudSync> {
        val sync = CloudSync(store, cloud, meta, backgroundScope)
        sync.start()
        runCurrent()
        return store to sync
    }

    /** A device signed in to Ann's (new) account. */
    private suspend fun TestScope.signedIn(): Pair<MapDataStore, CloudSync> {
        val device = startSync()
        assertEquals(SignInResult.Ok, device.second.register(ANN, PASSWORD))
        runCurrent()
        return device
    }

    /** What some other device of the account saves. */
    private suspend fun FakeCloud.saveFromElsewhere(email: String, data: VacationMapData) {
        save(login(email, PASSWORD).token, data)
    }

    private fun MapDataStore.firstId() = data!!.destinations.first().id

    @Test
    fun aFreshInstallIsSignedOutAndKeepsItsDataToItself() = runTest {
        val (store, sync) = startSync()
        assertEquals(SyncStatus.SignedOut, sync.status.value)
        assertNull(sync.user.value)
        assertFalse(sync.expired.value)
        assertFalse(meta.meta!!.dirty)

        store.setTripName("Mine")
        runCurrent()
        advanceTimeBy(5000)
        assertEquals(0, cloud.fetches)
        assertEquals(0, cloud.saves)
        // remembered as this device's own, for the day an account takes it
        assertTrue(meta.meta!!.dirty)
        assertEquals(SyncStatus.SignedOut, sync.status.value)
    }

    @Test
    fun aNewAccountTakesTheMapOnTheDevice() = runTest {
        val (store, sync) = startSync()
        store.setTripName("Epirus")
        runCurrent()
        assertEquals(SignInResult.Ok, sync.register(ANN, PASSWORD))
        runCurrent()

        assertEquals(SyncStatus.Synced, sync.status.value)
        assertEquals(ANN, sync.user.value!!.email)
        assertEquals(JsonPrimitive("Epirus"), cloud.tripName(ANN))
        val user = cloud.accounts.getValue(ANN).user
        assertEquals(SyncMeta(user.id, ANN, "token-1", revision = 1, dirty = false), meta.meta)
    }

    @Test
    fun aNewAccountOnAFreshInstallDoesNotUploadTheSeed() = runTest {
        val (_, sync) = signedIn()
        assertEquals(SyncStatus.Synced, sync.status.value)
        assertEquals(0, cloud.saves)
        assertFalse(meta.meta!!.dirty)
    }

    @Test
    fun signUpAndSignInMistakesAreReported() = runTest {
        val (_, sync) = signedIn()
        assertTrue(sync.signOut())
        assertEquals(SignInResult.EmailTaken, sync.register(ANN, "another password"))
        assertEquals(SignInResult.InvalidCredentials, sync.signIn(ANN, "wrong password"))
        assertEquals(SignInResult.InvalidCredentials, sync.signIn("nobody@example.com", PASSWORD))
        cloud.failWith = CloudRequestException(429, "too_many_attempts")
        assertEquals(SignInResult.TooManyAttempts, sync.signIn(ANN, PASSWORD))
        cloud.failWith = IOException("no route to host")
        assertEquals(SignInResult.Failed, sync.signIn(ANN, PASSWORD))
        assertNull(sync.user.value)
        assertEquals(SyncStatus.SignedOut, sync.status.value)
    }

    @Test
    fun anEditIsUploadedOnceTheBurstIsOver() = runTest {
        val (store, sync) = signedIn()
        store.toggleFavorite(store.firstId())
        runCurrent()
        assertEquals(SyncStatus.Saving, sync.status.value)
        assertTrue(meta.meta!!.dirty)

        // more edits within the second keep pushing the save back
        advanceTimeBy(600)
        store.setTripName("Epirus")
        runCurrent()
        advanceTimeBy(600)
        assertEquals(0, cloud.saves)

        advanceTimeBy(500)
        assertEquals(1, cloud.saves)
        assertEquals(SyncStatus.Synced, sync.status.value)
        assertEquals(1L, meta.meta!!.revision)
        assertFalse(meta.meta!!.dirty)
        assertEquals(JsonPrimitive("Epirus"), cloud.tripName(ANN))
    }

    @Test
    fun whatAnotherDeviceSavedIsAdoptedOnResume() = runTest {
        val (store, sync) = signedIn()
        store.setTripName("Mine")
        runCurrent()
        advanceTimeBy(1100)
        assertEquals(1, cloud.saves)

        // another device of the account saves revision 2
        cloud.saveFromElsewhere(ANN, loadedStore().apply { setTripName("Theirs") }.data!!)
        sync.onResume()
        runCurrent()

        assertEquals("Theirs", store.data!!.trip.name)
        assertEquals(2L, meta.meta!!.revision)
        // adopting it is not an edit of this device's: nothing goes back up
        advanceTimeBy(5000)
        assertEquals(2, cloud.saves)
    }

    @Test
    fun localEditsWinOverTheCloudCopy() = runTest {
        val (store, _) = signedIn()
        cloud.saveFromElsewhere(ANN, loadedStore().apply { setTripName("Theirs") }.data!!)
        store.setTripName("Mine")
        runCurrent()
        advanceTimeBy(1100)
        assertEquals("Mine", store.data!!.trip.name)
        assertEquals(JsonPrimitive("Mine"), cloud.tripName(ANN))
    }

    @Test
    fun offlineChangesWaitAndGoUpWhenTheCloudIsBack() = runTest {
        val (store, sync) = signedIn()
        cloud.failWith = IOException("no route to host")
        store.toggleFavorite(store.firstId())
        runCurrent()
        advanceTimeBy(1100)
        assertEquals(SyncStatus.Offline, sync.status.value)
        assertTrue(meta.meta!!.dirty)
        // still signed in: being offline is not being signed out
        assertEquals(ANN, sync.user.value!!.email)

        cloud.failWith = null
        advanceTimeBy(30_000)
        assertEquals(SyncStatus.Synced, sync.status.value)
        assertFalse(meta.meta!!.dirty)
        assertEquals(1L, cloud.doc(ANN)!!.revision)
    }

    @Test
    fun withoutABackendThereAreNoAccounts() = runTest {
        cloud.failWith = CloudRequestException(404)
        val (store, sync) = startSync()
        assertEquals(SyncStatus.Unavailable, sync.status.value)
        store.toggleFavorite(store.firstId())
        runCurrent()
        advanceTimeBy(60_000)
        sync.onResume()
        runCurrent()
        assertEquals(0, cloud.fetches)
        assertEquals(0, cloud.saves)
        assertEquals(SyncStatus.Unavailable, sync.status.value)
        // the change is still remembered as unsaved, for a later launch with a backend
        assertTrue(meta.meta!!.dirty)
    }

    @Test
    fun dataFromANewerAppVersionIsLeftAlone() = runTest {
        val (store, sync) = signedIn()
        val newer = JsonObject(
            (AppJson.encodeToJsonElement<VacationMapData>(store.data!!) as JsonObject) + ("version" to JsonPrimitive(99)),
        )
        cloud.docs[sync.user.value!!.id] = FakeCloud.Doc(7, newer)
        val before = store.data
        sync.onResume()
        runCurrent()
        assertEquals(SyncStatus.Outdated, sync.status.value)
        assertEquals(before, store.data)

        // and a device that would sign in to it is told, rather than handed data it can't read
        val (other, otherSync) = startSync(loadedStore(), MemorySyncMeta())
        assertEquals(SignInResult.Outdated, otherSync.signIn(ANN, PASSWORD))
        assertNull(otherSync.user.value)
        assertEquals(loadedStore().data, other.data)
    }

    @Test
    fun signingInOnAnotherDeviceBringsTheAccountsMap() = runTest {
        val (store, _) = signedIn()
        store.setTripName("Ann's trip")
        runCurrent()
        advanceTimeBy(1100)

        // a fresh install: only the seed, nothing of its own to lose
        val phoneMeta = MemorySyncMeta()
        val (phone, phoneSync) = startSync(loadedStore(), phoneMeta)
        assertEquals(SignInResult.Ok, phoneSync.signIn(ANN, PASSWORD))
        runCurrent()
        assertNull(phoneSync.conflict.value)
        assertEquals("Ann's trip", phone.data!!.trip.name)
        assertEquals(SyncStatus.Synced, phoneSync.status.value)
        assertEquals(1, cloud.saves)

        // later edits there go to the shared map
        phone.setTripName("Together")
        runCurrent()
        advanceTimeBy(1100)
        assertEquals(2L, cloud.doc(ANN)!!.revision)
        assertEquals(JsonPrimitive("Together"), cloud.tripName(ANN))
    }

    @Test
    fun signingInOverAMapOfOnesOwnAsksFirst() = runTest {
        val (store, _) = signedIn()
        store.setTripName("Ann's trip")
        runCurrent()
        advanceTimeBy(1100)

        val (phone, phoneSync) = startSync(loadedStore(), MemorySyncMeta())
        phone.setTripName("Made on the phone")
        runCurrent()
        assertEquals(SignInResult.Conflict, phoneSync.signIn(ANN, PASSWORD))
        runCurrent()
        assertEquals(ANN, phoneSync.conflict.value!!.email)
        // nothing has happened yet
        assertNull(phoneSync.user.value)
        assertEquals("Made on the phone", phone.data!!.trip.name)

        // calling it off: the phone keeps its map, and the session it got is ended
        phoneSync.resolveConflict(false)
        runCurrent()
        assertNull(phoneSync.conflict.value)
        assertNull(phoneSync.user.value)
        assertEquals("Made on the phone", phone.data!!.trip.name)
        assertEquals(1, cloud.sessions.size)

        // going through with it: the account's map replaces the phone's, and not the other way round
        assertEquals(SignInResult.Conflict, phoneSync.signIn(ANN, PASSWORD))
        phoneSync.resolveConflict(true)
        runCurrent()
        advanceTimeBy(5000)
        assertEquals(ANN, phoneSync.user.value!!.email)
        assertEquals("Ann's trip", phone.data!!.trip.name)
        assertEquals(JsonPrimitive("Ann's trip"), cloud.tripName(ANN))
        assertEquals(1, cloud.saves)
    }

    @Test
    fun signingOutTakesTheMapOffTheDeviceAndLeavesItInTheAccount() = runTest {
        val (store, sync) = signedIn()
        store.setTripName("Ann's trip")
        runCurrent()
        // not yet uploaded: signing out saves it first
        assertTrue(sync.signOut())
        runCurrent()

        assertEquals(JsonPrimitive("Ann's trip"), cloud.tripName(ANN))
        assertNull(sync.user.value)
        assertEquals(SyncStatus.SignedOut, sync.status.value)
        assertFalse(sync.expired.value)
        assertTrue(cloud.sessions.isEmpty())
        assertNull(store.data!!.mainLocation)
        assertTrue(store.data!!.destinations.isEmpty())
        assertEquals("", store.data!!.trip.name)
        assertEquals(SyncMeta(null, null, null, revision = null, dirty = false), meta.meta)

        // the emptied device is nobody's: nothing goes up, now or when its owner signs in again
        advanceTimeBy(5000)
        assertEquals(1, cloud.saves)
        assertEquals(SignInResult.Ok, sync.signIn(ANN, PASSWORD))
        runCurrent()
        assertEquals("Ann's trip", store.data!!.trip.name)
        assertEquals(1, cloud.saves)
    }

    @Test
    fun signingOutNeedsTheBackend() = runTest {
        val (store, sync) = signedIn()
        store.setTripName("Ann's trip")
        runCurrent()
        cloud.failWith = IOException("no route to host")
        assertFalse(sync.signOut())
        // nothing was thrown away
        assertEquals(ANN, sync.user.value!!.email)
        assertEquals("Ann's trip", store.data!!.trip.name)
        assertTrue(meta.meta!!.dirty)
    }

    @Test
    fun eachAccountHasItsOwnMap() = runTest {
        val (store, sync) = signedIn()
        store.setTripName("Ann's trip")
        runCurrent()
        advanceTimeBy(1100)
        assertTrue(sync.signOut())

        // the next person on the same device starts from nothing, not from Ann's map
        assertEquals(SignInResult.Ok, sync.register(BEN, PASSWORD))
        runCurrent()
        assertTrue(store.data!!.destinations.isEmpty())
        store.setTripName("Ben's trip")
        runCurrent()
        advanceTimeBy(1100)

        assertEquals(JsonPrimitive("Ann's trip"), cloud.tripName(ANN))
        assertEquals(JsonPrimitive("Ben's trip"), cloud.tripName(BEN))
        assertEquals(2, cloud.docs.size)
    }

    @Test
    fun anEndedSessionKeepsTheDataUntilItsOwnerIsBack() = runTest {
        val (store, sync) = signedIn()
        store.setTripName("Saved")
        runCurrent()
        advanceTimeBy(1100)

        // the session runs out, or is ended from elsewhere
        cloud.sessions.clear()
        store.setTripName("Edited afterwards")
        runCurrent()
        advanceTimeBy(1100)
        assertEquals(SyncStatus.SignedOut, sync.status.value)
        assertNull(sync.user.value)
        assertTrue(sync.expired.value)
        assertEquals("Edited afterwards", store.data!!.trip.name)
        assertNull(meta.meta!!.token)
        assertTrue(meta.meta!!.dirty)

        // signing in to the same account carries on: no question, and the waiting edit goes up
        assertEquals(SignInResult.Ok, sync.signIn(ANN, PASSWORD))
        runCurrent()
        assertFalse(sync.expired.value)
        assertEquals(SyncStatus.Synced, sync.status.value)
        assertEquals(JsonPrimitive("Edited afterwards"), cloud.tripName(ANN))
    }

    @Test
    fun someoneElseSigningInAfterAnEndedSessionDoesNotInheritTheMap() = runTest {
        val (store, sync) = signedIn()
        store.setTripName("Ann's trip")
        runCurrent()
        advanceTimeBy(1100)
        cloud.sessions.clear()
        sync.onResume()
        runCurrent()
        assertTrue(sync.expired.value)

        // Ann's map is safe in her account, so Ben's sign-in replaces it without asking
        assertEquals(SignInResult.Ok, sync.register(BEN, PASSWORD))
        runCurrent()
        assertTrue(store.data!!.destinations.isEmpty())
        advanceTimeBy(5000)
        assertNull(cloud.doc(BEN))
        assertEquals(JsonPrimitive("Ann's trip"), cloud.tripName(ANN))
    }

    @Test
    fun aRestartStaysSignedIn() = runTest {
        val (store, _) = signedIn()
        store.setTripName("Ann's trip")
        runCurrent()
        advanceTimeBy(1100)

        // the app starts again with what it left on the device, while the cloud can't be reached
        cloud.failWith = IOException("no route to host")
        val (_, restarted) = startSync(store)
        assertEquals(ANN, restarted.user.value!!.email)
        assertEquals(SyncStatus.Offline, restarted.status.value)

        cloud.failWith = null
        cloud.saveFromElsewhere(ANN, loadedStore().apply { setTripName("Theirs") }.data!!)
        restarted.onResume()
        runCurrent()
        assertEquals(SyncStatus.Synced, restarted.status.value)
        assertEquals("Theirs", store.data!!.trip.name)
    }

    @Test
    fun googleSignsUpAndInWithoutAPassword() = runTest {
        cloud.googleClientId = "client.apps.googleusercontent.com"
        val (store, sync) = startSync()
        assertEquals("client.apps.googleusercontent.com", sync.googleClientId.value)
        store.setTripName("Gia's trip")
        runCurrent()

        assertEquals(SignInResult.GoogleFailed, sync.signInWithGoogle("not a token of Google's"))
        assertEquals(SignInResult.Ok, sync.signInWithGoogle("gia@gmail.com"))
        runCurrent()
        assertEquals("gia@gmail.com", sync.user.value!!.email)
        assertEquals(JsonPrimitive("Gia's trip"), cloud.tripName("gia@gmail.com"))

        assertTrue(sync.signOut())
        // one account per address, with one way in
        assertEquals(SignInResult.UseGoogle, sync.signIn("gia@gmail.com", PASSWORD))
        assertEquals(SignInResult.Ok, sync.register(ANN, PASSWORD))
        assertTrue(sync.signOut())
        assertEquals(SignInResult.UsePassword, sync.signInWithGoogle(ANN))
    }

    @Test
    fun aClearedMapSyncsAsNullHomeAndDates() = runTest {
        val (store, _) = signedIn()
        store.clearAllData()
        runCurrent()
        advanceTimeBy(1100)
        val saved = cloud.doc(ANN)!!.data as JsonObject
        // explicit nulls: the web app tells "cleared" from "never set" by them
        assertEquals("null", saved.getValue("mainLocation").toString())
        assertEquals("null", (saved.getValue("trip") as JsonObject).getValue("startDate").toString())
    }

    @Test
    fun aDeviceFromTheSyncCodeDaysKeepsItsMapForAnAccountToTake() = runTest {
        val prefs = ApplicationProvider.getApplicationContext<Context>().getSharedPreferences("sync-test", Context.MODE_PRIVATE)
        // what a build from before accounts left behind: a sync code, the revision it saw, nothing waiting
        prefs.edit {
            putString("sync_code", "d5333186-0000-4000-8000-000000000000")
            putLong("sync_revision", 41)
            putBoolean("sync_dirty", false)
        }
        val storage = PrefsSyncMetaStorage(prefs)
        assertEquals(SyncMeta(null, null, null, revision = null, dirty = true), storage.read())

        val store = loadedStore().apply { setMainLocation(MainLocation(name = "Our place", location = data!!.mainLocation!!.location)) }
        val sync = CloudSync(store, cloud, storage, backgroundScope)
        sync.start()
        runCurrent()
        assertEquals(SyncStatus.SignedOut, sync.status.value)
        assertFalse(prefs.contains("sync_code"))

        assertEquals(SignInResult.Ok, sync.register(ANN, PASSWORD))
        runCurrent()
        assertEquals(JsonPrimitive("Our place"), ((cloud.doc(ANN)!!.data as JsonObject).getValue("mainLocation") as JsonObject).getValue("name"))
        // and what is on the device now survives a restart as written
        val user = cloud.accounts.getValue(ANN).user
        assertEquals(SyncMeta(user.id, ANN, "token-1", revision = 1, dirty = false), PrefsSyncMetaStorage(prefs).read())
    }
}

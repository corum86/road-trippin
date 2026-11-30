package io.github.corum86.vacationmap.net

import io.github.corum86.vacationmap.model.AppJson
import io.github.corum86.vacationmap.model.VacationMapData
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.put
import okhttp3.CacheControl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException

/** The backend answered, but not with what was asked for. */
class CloudRequestException(
    val status: Int,
    /** the backend's own word for what went wrong (`email_taken`, …), when it gave one */
    val code: String? = null,
) : IOException("Cloud request failed: HTTP $status") {
    /** nothing is listening (static hosting) or no database is configured: not worth retrying */
    val noBackend: Boolean get() = status == 404 || status == 405 || status == 501

    val tooLarge: Boolean get() = status == 413

    /** nobody is signed in, as far as the backend can tell */
    val unauthorized: Boolean get() = status == 401
}

data class AccountUser(val id: String, val email: String)

/** A sign-in: who, and the token that says so on later requests. */
class Session(val user: AccountUser, val token: String)

class SessionInfo(
    /** who the token signs in; null when nobody */
    val user: AccountUser?,
    /** set when the backend offers "Sign in with Google" */
    val googleClientId: String?,
)

class CloudSnapshot(
    /** counts the saves; null while the account has nothing saved */
    val revision: Long?,
    /** absent when the revision asked about is still the current one */
    val data: JsonElement?,
)

/**
 * Client for the web app's /api/auth and /api/data endpoints (api/auth.ts,
 * api/data.ts): accounts, and one MongoDB document per account. Both apps
 * talk to the same backend, so a phone and a browser signed in to the same
 * account share one map.
 *
 * A browser's session is a cookie; this app asks for a token instead and
 * sends it as a bearer token.
 */
open class CloudApi(private val client: OkHttpClient, baseUrl: String) {
    private val authEndpoint = "${baseUrl.trimEnd('/')}/api/auth"
    private val dataEndpoint = "${baseUrl.trimEnd('/')}/api/data"

    /** False when the build has no backend address: the data stays on this device. */
    val isConfigured: Boolean = baseUrl.isNotBlank()

    private suspend fun request(url: String, token: String?, configure: Request.Builder.() -> Unit = {}): JsonElement {
        val request = Request.Builder()
            .url(url)
            .cacheControl(CacheControl.FORCE_NETWORK)
            .apply { if (token != null) header("Authorization", "Bearer $token") }
            .apply(configure)
            .build()
        // read and parse the body off the main thread, which may not touch the network
        return withContext(Dispatchers.IO) {
            client.newCall(request).await().use { response ->
                val isJson = response.header("content-type")?.contains("application/json") == true
                val body = try {
                    if (isJson) AppJson.parseToJsonElement(response.body.string()) else null
                } catch (e: IOException) {
                    throw e
                } catch (_: Exception) {
                    null
                }
                if (!response.isSuccessful) throw CloudRequestException(response.code, body["error"].string)
                // a static host may answer any path with its HTML page
                body ?: throw CloudRequestException(404)
            }
        }
    }

    private fun jsonBody(build: kotlinx.serialization.json.JsonObjectBuilder.() -> Unit) =
        buildJsonObject(build).toString().toRequestBody("application/json".toMediaType())

    private fun JsonElement?.user(): AccountUser? {
        val id = this["id"].string ?: return null
        return AccountUser(id, this["email"].string.orEmpty())
    }

    private suspend fun signIn(build: kotlinx.serialization.json.JsonObjectBuilder.() -> Unit): Session {
        val json = request(authEndpoint, null) {
            post(
                jsonBody {
                    build()
                    put("session", "bearer")
                },
            )
        }
        val user = json["user"].user()
        val token = json["token"].string
        if (user == null || token == null) throw CloudRequestException(404)
        return Session(user, token)
    }

    /** Who `token` signs in, and whether the backend offers Google sign-in. */
    open suspend fun session(token: String?): SessionInfo {
        val json = request(authEndpoint, token)
        return SessionInfo(json["user"].user(), json["googleClientId"].string)
    }

    /** Create an account and sign in to it. */
    open suspend fun register(email: String, password: String): Session = signIn {
        put("action", "register")
        put("email", email)
        put("password", password)
    }

    open suspend fun login(email: String, password: String): Session = signIn {
        put("action", "login")
        put("email", email)
        put("password", password)
    }

    /** Sign in (creating the account on the first time) with a Google ID token. */
    open suspend fun loginWithGoogle(credential: String): Session = signIn {
        put("action", "google")
        put("credential", credential)
    }

    open suspend fun logout(token: String) {
        request(authEndpoint, token) { post(jsonBody { put("action", "logout") }) }
    }

    /** The account's map; without its data if `knownRevision` is still current. */
    open suspend fun fetch(token: String, knownRevision: Long?): CloudSnapshot {
        val json = request(if (knownRevision == null) dataEndpoint else "$dataEndpoint?rev=$knownRevision", token)
        return CloudSnapshot(revision = json["revision"].number?.toLong(), data = json["data"] as? JsonObject)
    }

    /** Save `data` as the account's map, replacing what is there; returns the new revision. */
    open suspend fun save(token: String, data: VacationMapData): Long {
        // a map with photos inline can be megabytes: encode it off the main thread too
        val body = withContext(Dispatchers.Default) {
            buildJsonObject { put("data", AppJson.encodeToJsonElement<VacationMapData>(data)) }.toString()
        }
        val json = request(dataEndpoint, token) { put(body.toRequestBody("application/json".toMediaType())) }
        return json["revision"].number?.toLong() ?: throw CloudRequestException(404)
    }
}

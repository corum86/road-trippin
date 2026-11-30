package io.github.corum86.vacationmap

import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import com.github.takahirom.roborazzi.captureRoboImage
import io.github.corum86.vacationmap.data.AppServices
import io.github.corum86.vacationmap.model.AppJson
import io.github.corum86.vacationmap.net.get
import io.github.corum86.vacationmap.net.string
import io.github.corum86.vacationmap.ui.VacationMapRoot
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import okhttp3.Request
import okio.Buffer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * /api/auth and /api/data as the app sees them over HTTP: one account per
 * address, bearer tokens, one saved map per account. Enough of api/auth.ts
 * and api/data.ts for the happy paths; what the backend refuses is covered by
 * CloudSyncTest (the app's side) and the web app's own checks.
 */
private class CannedCloud {
    val tokens = HashMap<String, String>()
    val saved = HashMap<String, Pair<Long, JsonElement>>()

    @Synchronized
    fun respond(request: Request): String? {
        val url = request.url
        if (url.host != "example.invalid") return null
        val email = request.header("Authorization")?.removePrefix("Bearer ")?.let { tokens[it] }
        val body = request.body?.let { sent -> Buffer().also { sent.writeTo(it) }.readUtf8() }?.let { AppJson.parseToJsonElement(it) }
        fun user(address: String?) = if (address == null) JsonNull else buildJsonObject {
            put("id", "id-of-$address")
            put("email", address)
        }
        return when (url.encodedPath to request.method) {
            "/api/auth" to "GET" -> buildJsonObject {
                put("user", user(email))
                put("googleClientId", "client.apps.googleusercontent.com")
            }
            "/api/auth" to "POST" -> when (body["action"].string) {
                "logout" -> {
                    tokens.values.remove(email)
                    buildJsonObject { put("user", JsonNull) }
                }
                else -> {
                    assertEquals("the app asks for a token rather than a cookie", "bearer", body["session"].string)
                    // the canned Google token is the address it vouches for
                    val address = body["email"].string ?: body["credential"].string!!
                    val token = "token-${tokens.size + 1}"
                    tokens[token] = address
                    buildJsonObject {
                        put("user", user(address))
                        put("token", token)
                    }
                }
            }
            "/api/data" to "GET" -> buildJsonObject {
                val doc = saved[email!!]
                put("revision", doc?.first)
                if (doc != null) put("data", doc.second)
            }
            "/api/data" to "PUT" -> {
                val revision = (saved[email!!]?.first ?: 0) + 1
                saved[email] = revision to body["data"]!!
                buildJsonObject { put("revision", revision) }
            }
            else -> null
        }?.toString()
    }
}

/** The account card in Settings, from the form to the backend and back. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w412dp-h892dp-420dpi")
class AccountUiTest {
    @get:Rule
    val compose = createComposeRule()

    private val cloud = CannedCloud()

    private fun openSettings(services: AppServices) {
        services.cloudSync.start()
        compose.setContent { VacationMapRoot(services) }
        compose.onNodeWithText("Settings").performClick()
        // the backend has answered who is signed in (nobody) and that it offers Google
        waitForText("Continue with Google")
    }

    private fun waitForText(text: String) =
        compose.waitUntil(10_000) { compose.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty() }

    private fun capture(name: String) {
        compose.waitForIdle()
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/$name.png")
    }

    @Test
    fun signingUpSavesTheTripToTheAccountAndSigningOutTakesItOffTheDevice() {
        val services = testServices(tripStore(), http = fakeHttpClient(cloud::respond))
        openSettings(services)

        compose.onNodeWithText("Create account").performClick()
        val fields = compose.onAllNodes(hasSetTextAction())
        fields[0].performTextInput("ann@example.com")
        fields[1].performTextInput("correct horse")
        // the segment and the button share the label; the button comes second
        compose.onAllNodesWithText("Create account").onLast().performClick()
        waitForText("ann@example.com")
        waitForText("All changes saved to your account")
        capture("06-settings-signed-in")
        assertEquals("ann@example.com", services.cloudSync.user.value?.email)

        // an edit goes up, with the session's token
        services.store.setTripName("Saved to the account")
        compose.waitUntil(10_000) { cloud.saved["ann@example.com"]?.second["trip"]["name"].string == "Saved to the account" }

        compose.onNodeWithText("Sign out").performClick()
        waitForText("Your trip stays in your account and is removed from this device.")
        capture("06-settings-sign-out")
        compose.onAllNodesWithText("Sign out").onLast().performClick()
        waitForText("Create account")
        assertNull(services.cloudSync.user.value)
        assertTrue(services.store.data!!.destinations.isEmpty())
        assertTrue(cloud.tokens.isEmpty())
        assertEquals("Saved to the account", cloud.saved.getValue("ann@example.com").second["trip"]["name"].string)
    }

    @Test
    fun continueWithGoogleSignsInWithTheTokenTheDeviceHandsOver() {
        var askedFor: String? = null
        val services = testServices(
            tripStore(),
            http = fakeHttpClient(cloud::respond),
            googleSignIn = { _, serverClientId ->
                askedFor = serverClientId
                "gia@gmail.com"
            },
        )
        openSettings(services)
        compose.onNodeWithText("Continue with Google").performClick()
        waitForText("gia@gmail.com")
        // the token is made out to the backend's client id, which the backend itself told the app
        assertEquals("client.apps.googleusercontent.com", askedFor)
        assertEquals("gia@gmail.com", services.cloudSync.user.value?.email)
    }

    @Test
    fun backingOutOfGooglesAccountPickerChangesNothing() {
        val services = testServices(tripStore(), http = fakeHttpClient(cloud::respond))
        openSettings(services)
        compose.onNodeWithText("Continue with Google").performClick()
        compose.waitForIdle()
        assertNull(services.cloudSync.user.value)
        assertTrue(cloud.tokens.isEmpty())
        compose.onNodeWithText("Continue with Google").assertExists()
    }
}

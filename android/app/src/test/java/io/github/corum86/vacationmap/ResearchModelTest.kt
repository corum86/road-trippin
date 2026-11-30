package io.github.corum86.vacationmap

import io.github.corum86.vacationmap.logic.Interest
import io.github.corum86.vacationmap.logic.researchFocus
import io.github.corum86.vacationmap.model.AppJson
import io.github.corum86.vacationmap.model.Destination
import io.github.corum86.vacationmap.model.LatLng
import io.github.corum86.vacationmap.model.MustHave
import io.github.corum86.vacationmap.model.TravelGroup
import io.github.corum86.vacationmap.model.TravelStyle
import io.github.corum86.vacationmap.model.TripPreferences
import io.github.corum86.vacationmap.net.GeminiService
import io.github.corum86.vacationmap.net.WikimediaService
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.Buffer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Research asks the larger model first, without Google Search, and falls back to the small one. */
class ResearchModelTest {
    private val nafplio = Destination(id = "d1", name = "Nafplio", location = LatLng(37.5673, 22.8016))

    /** what was asked of Gemini: "model", plus "+search" and "+json" as the request had them */
    private val asked = ArrayList<String>()

    /** the prompts sent, in order */
    private val prompts = ArrayList<String>()

    private fun geminiAnswer(text: String) = buildJsonObject {
        putJsonArray("candidates") {
            add(buildJsonObject { putJsonObject("content") { putJsonArray("parts") { add(buildJsonObject { put("text", text) }) } } })
        }
    }.toString()

    /** An Interactions API answer: the model's thought, then the text. */
    private fun interactionAnswer(text: String) = buildJsonObject {
        put("status", "completed")
        putJsonArray("steps") {
            add(buildJsonObject { put("type", "thought") })
            add(
                buildJsonObject {
                    put("type", "model_output")
                    putJsonArray("content") { add(buildJsonObject { put("type", "text"); put("text", text) }) }
                },
            )
        }
    }.toString()

    /** Gemini as `gemini` answers each model (status to answer text or error body); Wikimedia finds nothing. */
    private fun service(gemini: (larger: Boolean) -> Pair<Int, String>): GeminiService {
        val client = OkHttpClient.Builder()
            .addInterceptor { chain ->
                val request: Request = chain.request()
                val (status, body) = if (request.url.host == "generativelanguage.googleapis.com") {
                    val sent = Buffer().also { request.body?.writeTo(it) }.readUtf8()
                    val search = "google_search" in sent
                    // the Interactions API takes the model in the body, generateContent in the address
                    val interaction = request.url.pathSegments.last() == "interactions"
                    val model = if (interaction) {
                        AppJson.parseToJsonElement(sent).jsonObject.getValue("model").jsonPrimitive.content.removePrefix("models/")
                    } else {
                        request.url.pathSegments.last().substringBefore(':')
                    }
                    asked += model + (if (search) "+search" else "") + (if ("responseMimeType" in sent) "+json" else "")
                    val sentJson = AppJson.parseToJsonElement(sent).jsonObject
                    prompts += if (interaction) {
                        sentJson.getValue("input").jsonPrimitive.content
                    } else {
                        sentJson.getValue("contents").jsonArray[0].jsonObject.getValue("parts").jsonArray[0].jsonObject.getValue("text").jsonPrimitive.content
                    }
                    val (status, answer) = gemini(interaction)
                    status to if (status != 200) answer else if (interaction) interactionAnswer(answer) else geminiAnswer(answer)
                } else {
                    200 to "{}"
                }
                Response.Builder()
                    .request(request)
                    .protocol(Protocol.HTTP_1_1)
                    .code(status)
                    .message(if (status == 200) "OK" else "Error")
                    .body(body.toResponseBody("application/json".toMediaType()))
                    .build()
            }
            .build()
        return GeminiService(client, "test-key", WikimediaService(client))
    }

    private val smallAnswer = """{"things":[{"name":"Palamidi","text":"A fortress.","url":"https://example.org/palamidi","wiki":""}]}"""

    @Test
    fun theLargerModelIsAskedWithoutSearchAndItsAnswerIsUsed() {
        // not JSON only: a sentence before, code fences, a line after
        val answer = "Here is what I found.\n```json\n" +
            """{"things":[
              {"name":"Palamidi Fortress","text":"Venetian fortress above the town.","url":"https://vertexaisearch.cloud.google.com/grounding-api-redirect/AbC","wiki":""},
              {"name":"Bourtzi Castle","text":"Island fort in the harbour.","url":"https://www.visitnafplio.com/bourtzi","wiki":""}
            ]}""" + "\n```\nSources: two pages."
        val gemini = service { larger -> 200 to if (larger) answer else smallAnswer }

        val result = runBlocking { gemini.fetchAiFindingsForDestination(nafplio, "en") }

        assertEquals(listOf("gemini-3.8-flash"), asked)
        assertFalse(result.grounded)
        assertEquals(listOf("Palamidi Fortress", "Bourtzi Castle"), result.findings.map { it.name })
        assertNull(result.findings[0].link)
        assertEquals("https://www.visitnafplio.com/bourtzi", result.findings[1].link?.url)
    }

    @Test
    fun researchIsTailoredToTheTravellersInterests() {
        val answer = """{"things":[
          {"name":"Palamidi Fortress","text":"Venetian fortress above the town.","fits":[],"url":"","wiki":""},
          {"name":"Karathona Beach","text":"Long shallow sandy bay.","fits":["family","beach"],"url":"","wiki":""},
          {"name":"Bourtzi Castle","text":"Island fort in the harbour.","fits":["nightlife"],"url":"","wiki":""},
          {"name":"Taverna Vasilis","text":"Old-town cooking.","fits":["food"],"url":"","wiki":""}
        ]}"""
        val gemini = service { larger -> 200 to if (larger) answer else smallAnswer }
        val focus = researchFocus(
            TripPreferences(ferry = true, group = TravelGroup.Family, styles = listOf(TravelStyle.Food), mustHaves = listOf(MustHave.Kids)),
            "2026-10-12",
        )

        val result = runBlocking { gemini.fetchAiFindingsForDestination(nafplio, "en", focus) }

        // kids' activities and the family group are one interest, asked for first
        assertEquals(listOf(Interest.Family, Interest.Food), focus.interests)
        assertTrue("\"family\": things children enjoy: water parks" in prompts.single())
        assertTrue("\"food\": where to eat and drink well" in prompts.single())
        assertTrue("The visit is in October" in prompts.single())
        // what serves an interest comes first; an interest that wasn't asked for is not a tag
        assertEquals(listOf("Karathona Beach", "Taverna Vasilis", "Palamidi Fortress", "Bourtzi Castle"), result.findings.map { it.name })
        assertEquals(
            listOf(listOf(Interest.Family), listOf(Interest.Food), emptyList(), emptyList()),
            result.findings.map { it.fits },
        )
    }

    @Test
    fun withoutAnswersResearchAsksForTheHighlights() {
        val gemini = service { _ -> 200 to smallAnswer }

        runBlocking { gemini.fetchAiFindingsForDestination(nafplio, "en") }

        assertTrue("Suggest 6 specific sights or things to do there." in prompts.single())
        assertFalse("\"fits\"" in prompts.single())
    }

    @Test
    fun aRefusalForQuotaFallsBackAndStopsAsking() {
        val refused = """{"error":{"message":"You exceeded your current quota","code":"too_many_requests"}}"""
        val gemini = service { larger -> if (larger) 429 to refused else 200 to smallAnswer }

        val first = runBlocking { gemini.fetchAiFindingsForDestination(nafplio, "en") }
        val second = runBlocking { gemini.fetchAiFindingsForDestination(nafplio.copy(id = "d2"), "en") }

        // refused once, then not tried again for the next place
        assertEquals(listOf("gemini-3.8-flash", "gemini-3.5-flash-lite+json", "gemini-3.5-flash-lite+json"), asked)
        assertFalse(first.grounded)
        assertNull(first.error)
        assertEquals(listOf("Palamidi"), first.findings.map { it.name })
        assertEquals(listOf("Palamidi"), second.findings.map { it.name })
    }

    @Test
    fun anAnswerWithoutSightsFallsBackButIsTriedAgain() {
        val gemini = service { larger -> 200 to if (larger) "I could not find anything certain." else smallAnswer }

        val first = runBlocking { gemini.fetchAiFindingsForDestination(nafplio, "en") }
        runBlocking { gemini.fetchAiFindingsForDestination(nafplio.copy(id = "d2"), "en") }

        assertFalse(first.grounded)
        assertEquals(listOf("Palamidi"), first.findings.map { it.name })
        assertEquals(
            listOf("gemini-3.8-flash", "gemini-3.5-flash-lite+json", "gemini-3.8-flash", "gemini-3.5-flash-lite+json"),
            asked,
        )
    }
}

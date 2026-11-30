package io.github.corum86.vacationmap.net

import io.github.corum86.vacationmap.data.newId
import io.github.corum86.vacationmap.logic.Interest
import io.github.corum86.vacationmap.logic.ResearchFocus
import io.github.corum86.vacationmap.logic.looksGarbled
import io.github.corum86.vacationmap.logic.sanitizeFits
import io.github.corum86.vacationmap.model.AppJson
import io.github.corum86.vacationmap.model.Destination
import io.github.corum86.vacationmap.model.LatLng
import io.github.corum86.vacationmap.model.LinkItem
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.net.URLDecoder
import java.util.concurrent.TimeUnit

// Same model as the web app (src/services/geminiService.ts).
private const val GEMINI_MODEL = "gemini-3.5-flash-lite"

// Research asks this larger model first and falls back to the small one (see
// researchThings). It is called through the Interactions API, with the
// settings AI Studio gives for it.
private const val RESEARCH_MODEL = "models/gemini-3.8-flash"
private const val RESEARCH_MAX_OUTPUT_TOKENS = 65536
private const val RESEARCH_THINKING_LEVEL = "medium"

// Its answer arrives in one piece once the model has thought it through,
// which can take longer than the client otherwise waits for one.
private const val RESEARCH_READ_TIMEOUT_S = 120L

private const val GEMINI_API = "https://generativelanguage.googleapis.com/v1beta"

// How long research goes without the larger model after it refused a call
// for quota: asking again for each place would only spend a request and the
// time it takes to fail.
private const val RESEARCH_MODEL_PAUSE_MS = 10 * 60_000L

// Every prompt asks for JSON. A low temperature keeps the small model from
// drifting: at its default it wrote corrupted Greek (Latin, Cyrillic, even
// Chinese letters inside words) in about one answer in five.
private const val TEMPERATURE = 0.2

// Free-tier Gemini quota allows only a handful of requests per minute.
// Researching destinations one at a time with spacing, plus backing off on
// 429s, keeps us under that ceiling instead of bursting one request per
// destination and getting rate-limited.
const val DELAY_BETWEEN_DESTINATIONS_MS = 4000L
private const val MAX_RETRIES_ON_RATE_LIMIT = 3
private const val RETRY_BASE_DELAY_MS = 8000L

// 503 = model temporarily overloaded on Google's side. Retry once right
// away; if it happens again, wait this long and try one final time.
private const val MAX_RETRIES_ON_UNAVAILABLE = 2
private const val UNAVAILABLE_RETRY_DELAY_MS = 30_000L

class GeminiApiKeyMissingException : Exception("No Gemini API key configured.")

/** Gemini answered with an error status. */
class GeminiApiException(val status: Int, message: String) : Exception(message)

/** A failure with a message fit to show the user. */
class GeminiRequestException(message: String) : Exception(message)

private val LANGUAGE_NAMES = mapOf("en" to "English", "el" to "Greek")

data class DestinationTranslation(
    val name: String,
    val attractions: List<String>,
    val notes: String?,
    val links: List<LinkItem>,
)

/** A candidate place as the model describes it, before routing and validation. */
data class RawPlaceSuggestion(
    val name: String,
    val lat: Double,
    val lng: Double,
    val blurb: String,
    val tags: List<String>,
    val groups: List<String>,
    val budget: Double,
    val mustHaves: List<String>,
    val ferry: Boolean,
)

data class SuggestionRequest(
    val homeName: String,
    val home: LatLng,
    val startDate: String?,
    val endDate: String?,
    val lang: String,
)

internal fun stripCodeFences(raw: String): String =
    raw.replace(Regex("""^\s*```(?:json)?\s*""", RegexOption.IGNORE_CASE), "").replace(Regex("""\s*```\s*$"""), "")

/** A sight as the model describes it, before its photo is looked up. */
internal data class RawThing(
    val name: String,
    val text: String,
    val url: String,
    val wiki: String,
    /** the asked-for interests it serves */
    val fits: List<Interest> = emptyList(),
)

// What each interest asks research for. The examples steer the model to the
// kind of thing meant (a water park, a named taverna), not only to the sights
// any visitor gets shown.
private val Interest.brief: String
    get() = when (this) {
        Interest.Family ->
            "things children enjoy: water parks, big playgrounds and adventure parks, zoos, farms and animal parks, aquariums, shallow sandy beaches, easy short walks, hands-on museums, boat or mini-train rides"
        Interest.Couple ->
            "time for two: sunset viewpoints, quiet coves, scenic strolls, wine bars, restaurants with a view, spas and thermal baths"
        Interest.Friends ->
            "things to do as a group: beach bars, boat hire and boat trips, rafting, karting and other shared activities, lively squares and bar streets"
        Interest.Relaxed ->
            "slow, easy hours: organised beaches with sunbeds, cafés with a view, thermal springs and spas, gentle waterfront strolls"
        Interest.Active ->
            "something physical: marked hikes, rafting, kayaking and SUP, cycling routes, climbing, snorkelling and diving, with the operator or trailhead named"
        Interest.Sightseeing -> "what the place is known for: landmarks, viewpoints, old quarters, castles and photogenic spots"
        Interest.Culture ->
            "history and the arts: archaeological sites, museums, monasteries and churches, historic quarters, traditional crafts"
        Interest.Food ->
            "where to eat and drink well: specific well-regarded restaurants and tavernas known for local cooking, wineries and tastings, food markets, bakeries and sweet shops, the local speciality and where to try it"
        Interest.Nature -> "the outdoors: gorges, waterfalls, lakes, rivers, forests, caves, wetlands and wildlife"
        Interest.Beach -> "the best beaches to swim at, named, with what each is like (sandy or pebbly, organised or wild, shallow or deep)"
        Interest.Nightlife -> "evenings out: specific bars, cocktail bars, clubs, live-music venues and the streets that stay up late"
    }

private val MONTH_NAMES = listOf(
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
)

// With interests to cover, more is asked for: room for each of them and for
// the highlights no visitor should miss.
private const val THINGS_PLAIN = 6
private const val THINGS_FOCUSED = 8

// The model names the sights and a link for each, from its own knowledge;
// their photos come from the Wikimedia APIs (see WikimediaService). Word for
// word the web app's prompt (ParityTest compares the two). `base`: the place
// is the home base, researched for the days spent there.
internal fun researchPrompt(dest: Destination, lang: String, focus: ResearchFocus, base: Boolean = false): String {
    val language = LANGUAGE_NAMES[lang] ?: "English"
    val interests = focus.interests
    val focused = interests.isNotEmpty()
    val bullet = if (focused) "- " else ""
    val lines = mutableListOf(
        if (base) {
            "You are researching \"${dest.name}\" (near latitude ${dest.location.lat}, longitude ${dest.location.lng}), where the traveller stays for the whole trip, for things to do there on the days they spend at their base."
        } else {
            "You are researching the travel destination \"${dest.name}\" (near latitude ${dest.location.lat}, longitude ${dest.location.lng}) for a day trip."
        },
    )
    if (focused) {
        lines += "Suggest $THINGS_FOCUSED specific sights or things to do there or within about 20 minutes' drive of it."
        lines += "The traveller asked for these interests, most important first:"
        interests.forEach { lines += "- \"${it.id}\": ${it.brief}" }
        lines += "Rules for the list:"
        lines += "- At least ${THINGS_FOCUSED / 2} of the $THINGS_FOCUSED must directly serve one of those interests, and each interest gets at least one (two when the place has them). The rest are the highlights no visitor should miss."
        lines += "- If the place has nothing real for an interest, leave that interest out rather than stretching something to fit."
        lines += "- Name the actual place (the restaurant, water park, playground, beach or trail), not general advice. Only name a business or venue you are confident exists there today; when unsure of a name, describe where to go instead (for example \"the fish tavernas on the harbour front\")."
    } else {
        lines += "Suggest $THINGS_PLAIN specific sights or things to do there."
    }
    if (focus.budget == 1) {
        lines += "${bullet}The traveller is on a tight budget: prefer free or cheap things and simple, good-value places to eat."
    } else if (focus.budget == 3) {
        lines += "${bullet}Money is not a concern: fine dining and paid experiences are welcome."
    }
    if (focus.month != null) {
        lines += "${bullet}The visit is in ${MONTH_NAMES[focus.month - 1]}: leave out what is closed or no fun then (an outdoor water park outside summer, for example) and prefer what is at its best in that month."
    }
    lines += "For each give:"
    lines += "- \"name\": its short proper name (the sight, beach, museum, walk, market…), in $language"
    lines += if (focused) {
        "- \"text\": one or two sentences on what it is and why it suits this traveller, in $language"
    } else {
        "- \"text\": one or two sentences on what it is and why it is worth the visit, in $language"
    }
    if (focused) {
        lines += "- \"fits\": the interests from the list above that it truly serves, by their keys (for example [\"${interests[0].id}\"]); [] for a general highlight"
    }
    lines += "- \"url\": one relevant, well-known, stable web page about it (official site, tourism board or Wikipedia), or \"\" if you are not confident one exists"
    lines += "- \"wiki\": the title of its English Wikipedia article, or \"\" if it has none"
    lines += "Return ONLY a JSON object of the shape:"
    lines += if (focused) {
        "{\"things\": [{\"name\": \"\", \"text\": \"\", \"fits\": [], \"url\": \"\", \"wiki\": \"\"}]}"
    } else {
        "{\"things\": [{\"name\": \"\", \"text\": \"\", \"url\": \"\", \"wiki\": \"\"}]}"
    }
    lines += "No markdown formatting, no code fences, no extra commentary."
    return lines.joinToString("\n")
}

private val HTTP_URL = Regex("^https?://", RegexOption.IGNORE_CASE)

// Google Search's own redirect addresses stop working after a while: not
// something to save with a place.
private val SEARCH_REDIRECT_URL = Regex("""^https?://vertexaisearch\.cloud\.google\.com/""", RegexOption.IGNORE_CASE)

private fun isKeepableUrl(url: String) = HTTP_URL.containsMatchIn(url) && !SEARCH_REDIRECT_URL.containsMatchIn(url)

/** The JSON in an answer that may have a sentence or code fences around it. */
private fun parseJsonAnswer(raw: String): JsonElement {
    val text = stripCodeFences(raw)
    return try {
        AppJson.parseToJsonElement(text)
    } catch (e: Exception) {
        // the larger model isn't held to JSON only: take the object inside it
        val start = text.indexOf('{')
        val end = text.lastIndexOf('}')
        if (start < 0 || end <= start) throw e
        AppJson.parseToJsonElement(text.substring(start, end + 1))
    }
}
private val WIKIPEDIA_URL = Regex("""^https?://[^/]*\bwikipedia\.org/""", RegexOption.IGNORE_CASE)
private val ENGLISH_WIKIPEDIA_PAGE = Regex("""^https?://en\.(?:m\.)?wikipedia\.org/wiki/([^?#]+)""", RegexOption.IGNORE_CASE)

internal fun parseThings(rawText: String?, asked: List<Interest> = emptyList()): List<RawThing> {
    if (rawText.isNullOrEmpty()) return emptyList()
    fun sentence(text: String) = RawThing(name = "", text = text, url = "", wiki = "")
    try {
        val parsed = parseJsonAnswer(rawText)
        // older prompt shapes: {"facts": [...]} or a bare array of sentences
        val list = parsed as? JsonArray ?: (parsed["things"] ?: parsed["facts"]) as? JsonArray
        if (list != null) {
            return list
                .map { item ->
                    item.string?.let { return@map sentence(it.trim()) }
                    val url = item["url"].string?.trim() ?: ""
                    RawThing(
                        name = item["name"].string?.trim() ?: "",
                        text = item["text"].string?.trim() ?: "",
                        url = if (isKeepableUrl(url)) url else "",
                        wiki = item["wiki"].string?.trim() ?: "",
                        fits = sanitizeFits(item["fits"], asked),
                    )
                }
                .filter { it.name.isNotEmpty() || it.text.isNotEmpty() }
        }
    } catch (_: Exception) {
        // fall through to the line-splitting fallback below
    }
    return rawText.split('\n').map { it.replace(Regex("""^[-*\d.)\s]+"""), "").trim() }.filter { it.isNotEmpty() }.map(::sentence)
}

/** "Bourtzi Castle" from https://en.wikipedia.org/wiki/Bourtzi_Castle */
internal fun englishWikipediaTitle(url: String): String? {
    val path = ENGLISH_WIKIPEDIA_PAGE.find(url)?.groupValues?.get(1) ?: return null
    return try {
        // URLDecoder would also turn "+" into a space, which a path keeps
        URLDecoder.decode(path.replace("+", "%2B"), "UTF-8").replace('_', ' ')
    } catch (_: Exception) {
        null
    }
}

internal fun parsePlaceSuggestions(rawText: String?): List<RawPlaceSuggestion> {
    val parsed = try {
        AppJson.parseToJsonElement(stripCodeFences(rawText ?: ""))
    } catch (_: Exception) {
        throw GeminiRequestException("Gemini returned an unexpected format.")
    }
    if (parsed !is JsonArray) throw GeminiRequestException("Gemini returned an unexpected format.")
    fun strings(value: JsonElement?) = value.items.mapNotNull { it.string }
    // the model sometimes writes numbers as strings
    fun numeric(value: JsonElement?) = value.number ?: value.string?.trim()?.toDoubleOrNull()?.takeIf { it.isFinite() }
    return parsed.mapNotNull { item ->
        if (item !is JsonObject) return@mapNotNull null
        val name = item["name"].string?.trim()?.takeIf { it.isNotEmpty() } ?: return@mapNotNull null
        RawPlaceSuggestion(
            name = name,
            lat = numeric(item["lat"]) ?: return@mapNotNull null,
            lng = numeric(item["lng"]) ?: return@mapNotNull null,
            blurb = item["blurb"].string?.trim() ?: "",
            tags = strings(item["tags"]),
            groups = strings(item["groups"]),
            budget = numeric(item["budget"])?.takeIf { it != 0.0 } ?: 2.0,
            mustHaves = strings(item["mustHaves"]),
            ferry = item["ferry"].boolean == true,
        )
    }
}

/**
 * Things to do, translations and day-trip ideas from Google's Gemini API,
 * called over plain REST. The key is baked into the build (see
 * app/build.gradle.kts); without one, every call throws
 * [GeminiApiKeyMissingException] and the UI explains.
 */
class GeminiService(
    private val client: OkHttpClient,
    private val apiKey: String,
    private val wikimedia: WikimediaService,
) {
    val isConfigured: Boolean get() = apiKey.isNotBlank()

    /** When research may ask the larger model again (see [RESEARCH_MODEL_PAUSE_MS]). */
    private var researchModelPausedUntil = 0L

    private val researchClient = client.newBuilder().readTimeout(RESEARCH_READ_TIMEOUT_S, TimeUnit.SECONDS).build()

    /** POST `body` to `path` of the Gemini API; an error status is thrown as a [GeminiApiException]. */
    private suspend fun post(path: String, body: JsonObject, client: OkHttpClient = this.client): JsonElement {
        val request = Request.Builder()
            .url("$GEMINI_API/$path")
            .header("x-goog-api-key", apiKey)
            .post(body.toString().toRequestBody("application/json".toMediaType()))
            .build()
        return try {
            client.requestJson(request)
        } catch (e: HttpStatusException) {
            val message = try {
                AppJson.parseToJsonElement(e.body)["error"]["message"].string
            } catch (_: Exception) {
                null
            }
            throw GeminiApiException(e.status, message ?: "HTTP ${e.status}")
        }
    }

    /** One generateContent call to the small model, which answers in JSON. */
    private suspend fun generate(contents: String): String? {
        val body = buildJsonObject {
            putJsonArray("contents") {
                add(buildJsonObject { putJsonArray("parts") { add(buildJsonObject { put("text", contents) }) } })
            }
            putJsonObject("generationConfig") {
                put("temperature", TEMPERATURE)
                put("responseMimeType", "application/json")
            }
        }
        val parts = post("models/$GEMINI_MODEL:generateContent", body)["candidates"][0]["content"]["parts"].items
        return parts.mapNotNull { it["text"].string }.joinToString("").takeIf { it.isNotEmpty() }
    }

    /** One Interactions API call to the larger model. */
    private suspend fun generateWithResearchModel(input: String): String? {
        val body = buildJsonObject {
            put("model", RESEARCH_MODEL)
            put("input", input)
            // JSON mode is left off: this API only takes it with a schema for the
            // answer, and parseJsonAnswer copes with one that has more than the JSON in it
            putJsonObject("generation_config") {
                put("max_output_tokens", RESEARCH_MAX_OUTPUT_TOKENS)
                put("thinking_level", RESEARCH_THINKING_LEVEL)
            }
        }
        // the answer is in the last steps; before them come the model's thoughts
        val answer = post("interactions", body, researchClient)["steps"].items.takeLastWhile { it["type"].string == "model_output" }
        return answer.flatMap { it["content"].items }.mapNotNull { it["text"].string }.joinToString("").takeIf { it.isNotEmpty() }
    }

    // Runs a plain generateContent call with the shared retry policy:
    // 429s back off exponentially, 503s (model overloaded) retry once
    // immediately and once more after a 30s wait. Throws the final error
    // once both budgets are exhausted.
    private suspend fun generateWithRetries(contents: String): String? {
        if (!isConfigured) throw GeminiApiKeyMissingException()
        var rateLimitRetries = 0
        var unavailableRetries = 0
        while (true) {
            try {
                return generate(contents)
            } catch (e: GeminiApiException) {
                if (e.status == 429 && rateLimitRetries < MAX_RETRIES_ON_RATE_LIMIT) {
                    delay(RETRY_BASE_DELAY_MS shl rateLimitRetries)
                    rateLimitRetries++
                    continue
                }
                if (e.status == 503 && unavailableRetries < MAX_RETRIES_ON_UNAVAILABLE) {
                    // First 503: retry immediately. Second 503: wait 30s, then one last try.
                    if (unavailableRetries == 1) delay(UNAVAILABLE_RETRY_DELAY_MS)
                    unavailableRetries++
                    continue
                }
                throw e
            }
        }
    }

    private fun formatError(err: Exception, fallback: String): String {
        if (err is GeminiApiException) {
            return when (err.status) {
                429 -> "Gemini rate limit (429) exceeded — your free-tier quota has been used up for now. " +
                    "Try again later, or wait a minute between searches. (${err.message})"
                503 -> "Gemini is temporarily overloaded (503) — retried ${MAX_RETRIES_ON_UNAVAILABLE + 1} times " +
                    "without success. Try again in a few minutes. (${err.message})"
                else -> "Gemini HTTP ${err.status}: ${err.message}"
            }
        }
        return err.message ?: fallback
    }

    /**
     * The sights for a place: from the larger model when it answers, else from
     * the small one. Only the small model's call is retried and may throw; a
     * call to the larger one that fails for any reason just falls through to it.
     */
    private suspend fun researchThings(dest: Destination, lang: String, focus: ResearchFocus, base: Boolean): List<RawThing> {
        if (!isConfigured) throw GeminiApiKeyMissingException()
        // a sight whose text came out corrupted is left out rather than shown;
        // what serves the traveller's interests goes first (the sort is stable)
        fun readable(rawText: String?) = parseThings(rawText, focus.interests)
            .filterNot { looksGarbled("${it.name} ${it.text}", lang) }
            .sortedBy { it.fits.isEmpty() }

        val prompt = researchPrompt(dest, lang, focus, base)
        if (System.currentTimeMillis() >= researchModelPausedUntil) {
            try {
                val things = readable(generateWithResearchModel(prompt)).filter { it.name.isNotEmpty() }
                // prose instead of the JSON asked for reads as no named sights
                if (things.isNotEmpty()) return things
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (e is GeminiApiException && e.status == 429) researchModelPausedUntil = System.currentTimeMillis() + RESEARCH_MODEL_PAUSE_MS
            }
        }
        return readable(generateWithRetries(prompt))
    }

    /**
     * Give each sight its photo and link: its own Wikipedia article or Commons
     * photo when one matches, else one of the photos taken around the
     * destination, so a card is only left without a picture when there are none.
     */
    private suspend fun toFindings(things: List<RawThing>, dest: Destination, areaPhotos: List<AiPhoto>): List<AiFinding> {
        val matches = coroutineScope {
            things.map { thing ->
                async {
                    if (thing.name.isEmpty()) {
                        SightMatch()
                    } else {
                        wikimedia.fetchSight(thing.name, thing.wiki.ifEmpty { englishWikipediaTitle(thing.url) }, dest.location)
                    }
                }
            }.awaitAll()
        }
        val used = mutableSetOf<String>()
        val spare = ArrayDeque(areaPhotos)
        return things.mapIndexed { i, thing ->
            val match = matches[i]
            // two sights can resolve to the same article: only the first keeps its picture
            var photo = match.photo?.takeIf { it.imageUrl !in used }
            while (photo == null && spare.isNotEmpty()) photo = spare.removeFirst().takeIf { it.imageUrl !in used }
            if (photo != null) used += photo.imageUrl
            // a Wikipedia link comes from the lookup, which knows the article exists
            val ownUrl = if (WIKIPEDIA_URL.containsMatchIn(thing.url)) "" else thing.url
            val link = if (ownUrl.isNotEmpty()) AiLink(label = thing.name.ifEmpty { ownUrl }, url = ownUrl) else match.article
            AiFinding(id = newId(), name = thing.name, text = thing.text, photo = photo, link = link, fits = thing.fits)
        }
    }

    /**
     * Things to do from Gemini, each with a photo from Wikimedia and a link,
     * for one place, tailored to `focus` (the traveller's interests, budget
     * and month of visit) when there is one. A Gemini failure comes back as a
     * result with `error` set; only a missing key throws. `base`: the place is
     * the home base (see [baseAsDestination]), researched for the days spent there.
     */
    suspend fun fetchAiFindingsForDestination(
        dest: Destination,
        lang: String = "en",
        focus: ResearchFocus = ResearchFocus(),
        base: Boolean = false,
    ): DestinationAiResult = coroutineScope {
        // the photos around the destination load in parallel with the Gemini call
        val areaPhotos = async { wikimedia.fetchImagesForDestination(dest) }
        try {
            DestinationAiResult(
                destinationId = dest.id,
                destinationName = dest.name,
                base = base,
                findings = toFindings(researchThings(dest, lang, focus, base), dest, areaPhotos.await()),
            )
        } catch (e: CancellationException) {
            throw e
        } catch (e: GeminiApiKeyMissingException) {
            areaPhotos.cancel()
            throw e
        } catch (e: Exception) {
            areaPhotos.cancel()
            DestinationAiResult(dest.id, dest.name, base = base, error = formatError(e, "Gemini search failed."))
        }
    }

    /**
     * Translate a destination's saved text (name, attractions, notes, link
     * labels) into `targetLang`. URLs and ids are never touched. Throws
     * [GeminiRequestException] with a presentable message on failure.
     */
    suspend fun translateDestinationContent(dest: Destination, targetLang: String): DestinationTranslation {
        val language = LANGUAGE_NAMES[targetLang] ?: targetLang
        val payload = buildJsonObject {
            put("name", dest.name)
            put("attractions", buildJsonArray { dest.attractions.forEach { add(it) } })
            put("notes", dest.notes ?: "")
            put("linkLabels", buildJsonArray { dest.links.forEach { add(it.label) } })
        }
        val prompt = """
            Translate the string values in the JSON object below into $language.
            Rules:
            - Keep the exact same JSON shape and array lengths and order.
            - Translate naturally; keep proper nouns in their conventional $language form (or unchanged if none exists).
            - If a string is already in $language, return it unchanged.
            - Return ONLY the JSON object, no markdown, no code fences, no commentary.

        """.trimIndent() + "\n" + payload.toString()

        val rawText = try {
            generateWithRetries(prompt)
        } catch (e: CancellationException) {
            throw e
        } catch (e: GeminiApiKeyMissingException) {
            throw e
        } catch (e: Exception) {
            throw GeminiRequestException(formatError(e, "Translation failed."))
        }
        val obj = try {
            AppJson.parseToJsonElement(stripCodeFences(rawText ?: "")) as? JsonObject
        } catch (_: Exception) {
            null
        } ?: throw GeminiRequestException("Translation failed: Gemini returned an unexpected format.")

        // Only accept fields that came back with the right shape; anything
        // malformed falls back to the original value rather than corrupting data.
        fun stringsOfLength(value: JsonElement?, size: Int): List<String>? {
            val items = (value as? JsonArray) ?: return null
            if (items.size != size) return null
            return items.map { (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.content ?: return null }
        }
        val linkLabels = stringsOfLength(obj["linkLabels"], dest.links.size) ?: dest.links.map { it.label }
        return DestinationTranslation(
            name = obj["name"].string?.trim()?.takeIf { it.isNotEmpty() } ?: dest.name,
            attractions = stringsOfLength(obj["attractions"], dest.attractions.size) ?: dest.attractions,
            notes = obj["notes"].string?.takeIf { it.isNotBlank() } ?: dest.notes,
            links = dest.links.mapIndexed { i, link -> link.copy(label = linkLabels[i].ifEmpty { link.label }) },
        )
    }

    // Asked once per planner run, before the traveller's answers are in: the
    // list is broad, and the app ranks it by their answers on the device. So
    // the prompt asks for places for every answer, and says what earns each
    // tag: the ranking is only as good as the tags are strict. It asks
    // without quotas: told to find three places for children, the small
    // model made venues up.
    private fun suggestionsPrompt(req: SuggestionRequest): String {
        val whenText = if (req.startDate != null) " The trip runs ${req.startDate} to ${req.endDate ?: req.startDate}." else ""
        return """
            You are a local travel expert. A traveller stays at "${req.homeName}" (latitude ${req.home.lat}, longitude ${req.home.lng}) and makes day trips from there by car.$whenText
            Suggest 18 varied day-trip destinations within about 2.5 hours one-way drive, nearest first, including islands reachable by car ferry if there are any.
            A destination is a town, village, island, beach, nature area or archaeological site. A single venue (a water park, zoo or winery) counts only when it is widely known and you are certain of its name and where it is.
            The traveller's wishes are not known yet, so cover the range as far as the region truly offers it: places a family with children would pick first, places known for food or wine, good swimming beaches, culture and history, nature and active days, and nightlife. Never invent a place or stretch one to fill a kind: fewer of a kind is better than one that is made up.
            For each give: a short name, accurate latitude and longitude, a one-sentence blurb naming what makes it worth the drive, and these attributes. Tag a place only with what it is a good choice for, not with everything that is possible there:
            - "tags": any of "relaxed" (easy, slow days), "active" (hiking, rafting, water sports), "sightseeing" (landmarks, views, a town worth walking), "culture" (ancient sites, museums, monasteries), "food" (known for restaurants, local produce or wine), "nature" (gorges, rivers, lakes, forests)
            - "groups": who would enjoy it most, any of "couple", "family" (only when children have something of their own to do there), "friends"
            - "budget": 1 (cheap) to 3 (expensive)
            - "mustHaves": any of "beach" (a good swimming beach at the place itself), "food" (notable places to eat), "kids" (children have something of their own to do there: say what in the blurb), "nightlife" (bars or clubs that are busy at night)
            - "ferry": true only if reaching it requires a ferry crossing
            Write names and blurbs in ${LANGUAGE_NAMES[req.lang] ?: "English"}. Only include real places you are confident exist at those coordinates.
            Return ONLY a JSON array of objects: [{"name":"","lat":0,"lng":0,"blurb":"","tags":[],"groups":[],"budget":1,"mustHaves":[],"ferry":false}]
            No markdown formatting, no code fences, no extra commentary.
        """.trimIndent()
    }

    /** Ask Gemini for day-trip ideas around the home base (throws [GeminiRequestException] with a presentable message). */
    suspend fun fetchPlaceSuggestions(req: SuggestionRequest): List<RawPlaceSuggestion> {
        val rawText = try {
            generateWithRetries(suggestionsPrompt(req))
        } catch (e: CancellationException) {
            throw e
        } catch (e: GeminiApiKeyMissingException) {
            throw e
        } catch (e: Exception) {
            throw GeminiRequestException(formatError(e, "Suggestions failed."))
        }
        return parsePlaceSuggestions(rawText).filterNot { looksGarbled("${it.name} ${it.blurb}", req.lang) }
    }
}

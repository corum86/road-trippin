package io.github.corum86.vacationmap.logic

import io.github.corum86.vacationmap.model.MustHave
import io.github.corum86.vacationmap.model.TravelGroup
import io.github.corum86.vacationmap.model.TravelStyle
import io.github.corum86.vacationmap.model.Trip
import io.github.corum86.vacationmap.model.TripPreferences
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive

/**
 * What a traveller is after, as research understands it: the planner's group,
 * styles and must-haves in one list. "Kids' activities" asks for the same
 * things as the family group, and "Good food" for the same as the food style.
 *
 * @property labelKey the label an interest goes by: that of the planner answer it comes from
 */
enum class Interest(val id: String, val labelKey: String) {
    Couple("couple", "wizard.group.couple"),
    Family("family", "wizard.group.family"),
    Friends("friends", "wizard.group.friends"),
    Relaxed("relaxed", "wizard.style.relaxed"),
    Active("active", "wizard.style.active"),
    Sightseeing("sightseeing", "wizard.style.sightseeing"),
    Culture("culture", "wizard.style.culture"),
    Food("food", "wizard.style.food"),
    Nature("nature", "wizard.style.nature"),
    Beach("beach", "wizard.must.beach"),
    Nightlife("nightlife", "wizard.must.nightlife"),
}

private fun interestOf(group: TravelGroup) = when (group) {
    TravelGroup.Couple -> Interest.Couple
    TravelGroup.Family -> Interest.Family
    TravelGroup.Friends -> Interest.Friends
}

private fun interestOf(style: TravelStyle) = when (style) {
    TravelStyle.Relaxed -> Interest.Relaxed
    TravelStyle.Active -> Interest.Active
    TravelStyle.Sightseeing -> Interest.Sightseeing
    TravelStyle.Culture -> Interest.Culture
    TravelStyle.Food -> Interest.Food
    TravelStyle.Nature -> Interest.Nature
}

private fun interestOf(must: MustHave) = when (must) {
    MustHave.Beach -> Interest.Beach
    MustHave.Food -> Interest.Food
    MustHave.Kids -> Interest.Family
    MustHave.Nightlife -> Interest.Nightlife
}

/** The interests the answers come to, most important first: must-haves, then styles, then the group. */
fun interestsOf(group: TravelGroup, styles: List<TravelStyle>, mustHaves: List<MustHave>): List<Interest> =
    (mustHaves.map(::interestOf) + styles.map(::interestOf) + interestOf(group)).distinct()

/** What research of a place is tailored to. */
data class ResearchFocus(
    /** most important first; empty = the place's general highlights */
    val interests: List<Interest> = emptyList(),
    /** 1…3 */
    val budget: Int? = null,
    /** month of the visit, 1–12; null when the trip has no dates */
    val month: Int? = null,
)

fun researchFocus(prefs: TripPreferences?, startDate: String?): ResearchFocus = ResearchFocus(
    interests = prefs?.let { interestsOf(it.group, it.styles, it.mustHaves) } ?: emptyList(),
    budget = prefs?.budget,
    month = startDate?.drop(5)?.take(2)?.toIntOrNull()?.takeIf { it in 1..12 },
)

/** The focus for researching saved places: the last planner run's answers and the trip's dates. */
fun tripResearchFocus(trip: Trip): ResearchFocus = researchFocus(trip.preferences, trip.startDate)

/**
 * The interests the model says a sight serves, kept to the ones that were
 * asked for, in the order they were asked.
 */
fun sanitizeFits(value: JsonElement?, asked: List<Interest>): List<Interest> {
    if (value !is JsonArray) return emptyList()
    val named = value.mapNotNullTo(HashSet()) { item ->
        (item as? JsonPrimitive)?.takeIf { it.isString }?.content?.trim()?.lowercase()
    }
    return asked.filter { it.id in named }
}

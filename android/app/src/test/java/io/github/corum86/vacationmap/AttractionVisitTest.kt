package io.github.corum86.vacationmap

import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import com.github.takahirom.roborazzi.captureRoboImage
import io.github.corum86.vacationmap.logic.BASE_STOP_ID
import io.github.corum86.vacationmap.logic.todayIso
import io.github.corum86.vacationmap.model.AttractionVisit
import io.github.corum86.vacationmap.model.DestinationDraft
import io.github.corum86.vacationmap.model.LatLng
import io.github.corum86.vacationmap.ui.VacationMapRoot
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Ticking, rating and reviewing a place's (or the base's) things to do. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w412dp-h892dp-420dpi")
class AttractionVisitTest {
    @get:Rule
    val compose = createComposeRule()

    /** The seed data with a home base and a place that each have two things to do. */
    private fun storeWithThings() = loadedStore().apply {
        updateMainLocation { it.copy(attractions = listOf("Chevalier: A bar.", "Castle: Old town.")) }
        addDestination(
            DestinationDraft(
                name = "Perama",
                location = LatLng(39.69, 20.85),
                attractions = listOf("Perama Cave: Stalactites.", "Filemata: Taverna."),
            ),
        )
    }

    @Test
    fun storeKeepsReviewOnUntickAndDropsEmptyRecords() {
        val store = storeWithThings()
        val dest = store.data!!.destinations.first { it.name == "Perama" }
        val thing = dest.attractions.first()

        store.updateAttractionVisit(dest.id, thing) { it.copy(visitedOn = "2026-11-30", rating = 4, note = "Lovely") }
        assertEquals(
            AttractionVisit("2026-11-30", 4, "Lovely"),
            store.data!!.destinations.first { it.id == dest.id }.attractionVisits!![thing],
        )
        // unticking keeps the rating and the review
        store.updateAttractionVisit(dest.id, thing) { it.copy(visitedOn = null) }
        assertEquals(AttractionVisit(null, 4, "Lovely"), store.data!!.destinations.first { it.id == dest.id }.attractionVisits!![thing])
        // a blank review counts as none; a record with nothing left goes, and so does an empty map
        store.updateAttractionVisit(dest.id, thing) { it.copy(rating = null, note = "  ") }
        assertNull(store.data!!.destinations.first { it.id == dest.id }.attractionVisits)

        store.updateAttractionVisit(BASE_STOP_ID, "Chevalier: A bar.") { it.copy(visitedOn = "2026-11-30", rating = 5) }
        assertEquals(AttractionVisit("2026-11-30", 5), store.data!!.mainLocation!!.attractionVisits!!["Chevalier: A bar."])
    }

    @Test
    fun tickAndRateOnPlaceAndBaseScreens() {
        val store = storeWithThings()
        val dest = store.data!!.destinations.first { it.name == "Perama" }
        val thing = dest.attractions.first()
        compose.setContent { VacationMapRoot(testServices(store)) }

        compose.onNodeWithText("Places").performClick()
        compose.onAllNodesWithText(dest.name)[0].performClick()
        compose.onNodeWithText(thing).performScrollTo().assertIsOff().performClick()
        compose.onNodeWithText(thing).assertIsOn()
        // the stars show once it is ticked
        compose.onNodeWithContentDescription("Rate 4 of 5").performScrollTo().performClick()
        compose.onNodeWithText("1 of ${dest.attractions.size} done").assertExists()
        compose.waitForIdle()
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/30-place-things-done.png")
        assertEquals(AttractionVisit(todayIso(), 4), store.data!!.destinations.first { it.id == dest.id }.attractionVisits!![thing])
        // the same star again clears the rating
        compose.onNodeWithContentDescription("Rate 4 of 5").performClick()
        assertEquals(AttractionVisit(todayIso()), store.data!!.destinations.first { it.id == dest.id }.attractionVisits!![thing])

        compose.onNodeWithContentDescription("Back").performClick()
        compose.onNodeWithText("2 things to do").performClick()
        compose.onNodeWithText("Chevalier: A bar.").performScrollTo().performClick()
        compose.onNodeWithContentDescription("Rate 5 of 5").performScrollTo().performClick()
        compose.onNodeWithText("1 of 2 done").assertExists()
        compose.waitForIdle()
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/31-base-things-done.png")
        assertEquals(AttractionVisit(todayIso(), 5), store.data!!.mainLocation!!.attractionVisits!!["Chevalier: A bar."])
    }
}

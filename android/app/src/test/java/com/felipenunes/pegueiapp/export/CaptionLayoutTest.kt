package com.felipenunes.pegueiapp.export

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class CaptionLayoutTest {
    // A bottom-right mark as the export draws it: 0.22 W wide, 0.04 W margins, ~0.106 W tall.
    private fun bottomRightMark(w: Int) = CaptionLayout.Mark(
        left = w * 0.96f - w * 0.22f,
        width = w * 0.22f,
        top = w * 0.04f + w * 0.22f * 271f / 563f,
    )

    @Test
    fun portraitKeepsTheCurrentLayout() {
        assertEquals(1f, CaptionLayout.scale(1080, 1920), 0.0001f)
        assertEquals(1080 * 0.16f, CaptionLayout.bottomLift(1080, 1920, 300f, listOf(bottomRightMark(1080))), 0.01f)
    }

    @Test
    fun landscapeSizesAndLiftsFromTheShortSide() {
        // Before: scale 1.78 and a lift of 0.16 W = 307 px, 28% of the height.
        assertEquals(1f, CaptionLayout.scale(1920, 1080), 0.0001f)
        val lift = CaptionLayout.bottomLift(1920, 1080, 300f, listOf(bottomRightMark(1920)))
        assertEquals(1080 * 0.16f, lift, 0.01f)
        assertTrue(lift / 1080 < 0.17f)
    }

    @Test
    fun aWideCaptionClimbsAboveTheMarkItWouldHit() {
        val mark = bottomRightMark(1920)
        val lift = CaptionLayout.bottomLift(1920, 1080, 1920 * 0.9f, listOf(mark))
        assertEquals(mark.top + 1080 * 0.02f, lift, 0.01f)
    }

    @Test
    fun aBottomLeftMarkIsClearedInLandscape() {
        val w = 1920
        val mark = CaptionLayout.Mark(left = w * 0.04f, width = w * 0.22f, top = w * 0.04f + w * 0.106f)
        val lift = CaptionLayout.bottomLift(w, 1080, 300f, listOf(mark))
        assertTrue(lift >= mark.top)
    }

    @Test
    fun noMarksMeansTheDefaultLift() {
        assertEquals(1080 * 0.16f, CaptionLayout.bottomLift(1920, 1080, 1800f, emptyList()), 0.01f)
    }
}

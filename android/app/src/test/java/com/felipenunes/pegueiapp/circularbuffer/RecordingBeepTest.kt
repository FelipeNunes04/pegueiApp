package com.felipenunes.pegueiapp.circularbuffer

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs
import kotlin.math.sqrt

class RecordingBeepTest {
    private val notes = listOf(BeepNote(880.0, 0.09), BeepNote(660.0, 0.09))

    private fun rms(level: BeepLevel): Double =
        sqrt(beepSamples(notes, level).map { it.toDouble() * it }.average())

    @Test
    fun `each level is clearly louder than the one before`() {
        assertTrue(rms(BeepLevel.NORMAL) > rms(BeepLevel.LOW) * 2)
        assertTrue(rms(BeepLevel.HIGH) > rms(BeepLevel.NORMAL) * 1.7)
        assertTrue(rms(BeepLevel.MAX) > rms(BeepLevel.HIGH) * 1.1)
    }

    @Test
    fun `max is higher pitched and longer, start stays one tone and stop two descending`() {
        assertTrue(BeepLevel.MAX.startNotes.single().frequency > 1500)
        assertTrue(BeepLevel.MAX.startNotes.sumOf { it.seconds } > BeepLevel.HIGH.startNotes.sumOf { it.seconds })
        BeepLevel.entries.forEach { level ->
            assertEquals(1, level.startNotes.size)
            val (first, second) = level.stopNotes
            assertTrue(first.frequency > second.frequency)
        }
    }

    @Test
    fun `the lead-in is silence before the first note`() {
        val leadIn = (BEEP_LEAD_IN_SECONDS * BEEP_SAMPLE_RATE).toInt()
        val samples = beepSamples(notes, BeepLevel.NORMAL, BEEP_LEAD_IN_SECONDS)
        assertEquals(beepSamples(notes, BeepLevel.NORMAL).size + leadIn, samples.size)
        assertTrue(samples.take(leadIn).all { it.toInt() == 0 })
        assertTrue(samples.drop(leadIn).any { abs(it.toInt()) > 1000 })
    }

    @Test
    fun `notes play back to back without clicks or clipping`() {
        val samples = beepSamples(notes, BeepLevel.HIGH)
        assertEquals(2 * (0.09 * BEEP_SAMPLE_RATE).toInt(), samples.size)
        assertEquals(0, samples.first().toInt())
        assertTrue(abs(samples.last().toInt()) < 200)
        assertTrue(samples.all { abs(it.toInt()) < Short.MAX_VALUE })
    }

    @Test
    fun `an unknown level falls back to normal`() {
        assertEquals(BeepLevel.HIGH, BeepLevel.fromWire("high"))
        assertEquals(BeepLevel.MAX, BeepLevel.fromWire("max"))
        assertEquals(BeepLevel.NORMAL, BeepLevel.fromWire("???"))
    }
}

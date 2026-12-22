package com.felipenunes.pegueiapp.circularbuffer

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class BackgroundGuardTest {
    private fun reason(
        enabled: Boolean = true,
        idleMs: Long? = 0,
        recording: Boolean = false,
        batteryPct: Int? = 80,
        charging: Boolean = false,
        powerSave: Boolean = false,
    ) = backgroundStopReason(enabled, idleMs, recording, batteryPct, charging, powerSave)

    @Test
    fun `does nothing unless the user turned it on`() {
        assertNull(reason(enabled = false, idleMs = BACKGROUND_IDLE_LIMIT_MS * 10, batteryPct = 1))
    }

    @Test
    fun `never acts in the foreground`() {
        assertNull(reason(idleMs = null, batteryPct = 3))
    }

    @Test
    fun `stops after an hour idle in the background, not before`() {
        assertNull(reason(idleMs = BACKGROUND_IDLE_LIMIT_MS - 1))
        assertEquals(BackgroundStopReason.IDLE, reason(idleMs = BACKGROUND_IDLE_LIMIT_MS))
    }

    @Test
    fun `battery saver shortens the limit to 15 minutes`() {
        assertNull(reason(idleMs = BACKGROUND_IDLE_LIMIT_POWER_SAVE_MS - 1, powerSave = true))
        assertEquals(BackgroundStopReason.IDLE, reason(idleMs = BACKGROUND_IDLE_LIMIT_POWER_SAVE_MS, powerSave = true))
    }

    @Test
    fun `low battery stops right away, unknown battery does not`() {
        assertEquals(BackgroundStopReason.LOW_BATTERY, reason(batteryPct = BACKGROUND_LOW_BATTERY_PCT))
        assertNull(reason(batteryPct = BACKGROUND_LOW_BATTERY_PCT + 1))
        assertNull(reason(batteryPct = null))
    }

    @Test
    fun `a recording in progress or a charging phone is never stopped`() {
        assertNull(reason(idleMs = 10 * BACKGROUND_IDLE_LIMIT_MS, recording = true, batteryPct = 2))
        assertNull(reason(idleMs = 10 * BACKGROUND_IDLE_LIMIT_MS, charging = true, batteryPct = 2))
    }
}

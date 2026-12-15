package com.felipenunes.pegueiapp.voice

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.sin
import kotlin.math.sqrt

class PcmResamplerTest {

    private fun tone(frequency: Double, rate: Int, seconds: Double, amplitude: Double = 10_000.0) =
        ShortArray((rate * seconds).toInt()) { n -> (amplitude * sin(2 * PI * frequency * n / rate)).toInt().toShort() }

    private fun rms(samples: ShortArray, skip: Int = 0): Double {
        val body = samples.drop(skip)
        return sqrt(body.sumOf { it.toDouble() * it } / body.size)
    }

    private fun zeroCrossings(samples: ShortArray, skip: Int): Int =
        samples.drop(skip).zipWithNext().count { (a, b) -> (a < 0) != (b < 0) }

    @Test
    fun `output length follows the rate ratio`() {
        val resampler = PcmResampler(44_100, 16_000)
        val out = resampler.process(ShortArray(44_100))
        // Up to halfTaps of look-ahead may still be pending.
        assertTrue("got ${out.size}", out.size in 15_990..16_000)
    }

    @Test
    fun `a speech-band tone keeps its frequency and level`() {
        val out = PcmResampler(44_100, 16_000).process(tone(1_000.0, 44_100, 1.0))
        val skip = 100
        // 1 kHz = 2000 zero crossings per second.
        val crossings = zeroCrossings(out, skip)
        val expected = 2_000.0 * (out.size - skip) / 16_000
        assertTrue("crossings $crossings vs $expected", abs(crossings - expected) <= 4)
        assertEquals(10_000 / sqrt(2.0), rms(out, skip), 300.0)
    }

    @Test
    fun `content above the output Nyquist is filtered, not aliased`() {
        // 12 kHz would alias to 4 kHz -- right in the speech band.
        val out = PcmResampler(44_100, 16_000).process(tone(12_000.0, 44_100, 1.0))
        assertTrue("rms ${rms(out, 100)}", rms(out, 100) < 0.05 * 10_000 / sqrt(2.0))
    }

    @Test
    fun `constant input stays constant`() {
        val out = PcmResampler(44_100, 16_000).process(ShortArray(4_410) { 1_234 })
        out.drop(32).forEach { assertEquals(1_234.0, it.toDouble(), 1.0) }
    }

    @Test
    fun `chunked processing matches one-shot processing`() {
        val input = tone(700.0, 48_000, 0.5)
        val whole = PcmResampler(48_000, 16_000).process(input)
        val chunked = PcmResampler(48_000, 16_000)
        val pieces = mutableListOf<Short>()
        var offset = 0
        val sizes = intArrayOf(1, 7, 2048, 333, 4096)
        var i = 0
        while (offset < input.size) {
            val n = minOf(sizes[i++ % sizes.size], input.size - offset)
            pieces += chunked.process(input.copyOfRange(offset, offset + n)).toList()
            offset += n
        }
        assertArrayEquals(whole, pieces.toShortArray())
    }

    @Test
    fun `same rate passes through untouched`() {
        val input = tone(440.0, 16_000, 0.1)
        assertArrayEquals(input, PcmResampler(16_000, 16_000).process(input))
    }

    @Test
    fun `frame assembler emits fixed frames and carries the remainder`() {
        val assembler = FrameAssembler(512)
        val frames = mutableListOf<ShortArray>()
        assembler.push(ShortArray(300) { it.toShort() }) { frames += it }
        assertEquals(0, frames.size)
        assembler.push(ShortArray(800) { (300 + it).toShort() }) { frames += it }
        assertEquals(2, frames.size)
        assertEquals(0.toShort(), frames[0][0])
        assertEquals(511.toShort(), frames[0][511])
        assertEquals(512.toShort(), frames[1][0])
        assertEquals(1023.toShort(), frames[1][511])
    }

    @Test
    fun `cooldown drops a second detection of the same utterance`() {
        val cooldown = DetectionCooldown(1_500)
        assertTrue(cooldown.accept(10_000))
        assertFalse(cooldown.accept(10_032))
        assertFalse(cooldown.accept(11_499))
        assertTrue(cooldown.accept(11_500))
    }

    @Test
    fun `little-endian bytes become signed samples`() {
        val bytes = byteArrayOf(0x34, 0x12, 0xFF.toByte(), 0xFF.toByte(), 0x00, 0x80.toByte(), 0x7F)
        assertArrayEquals(shortArrayOf(0x1234, -1, Short.MIN_VALUE), pcm16LeToShorts(bytes, bytes.size))
    }

    @Test
    fun `sensitivity levels map to threshold and patience gate configs`() {
        assertEquals(WakeWordGateConfig(threshold = 0.8f, patience = 4), wakeWordGate("low"))
        assertEquals(WakeWordGateConfig(threshold = 0.7f, patience = 3), wakeWordGate("medium"))
        assertEquals(WakeWordGateConfig(threshold = 0.5f, patience = 2), wakeWordGate("high"))
        assertEquals(WakeWordGateConfig(threshold = 0.7f, patience = 3), wakeWordGate(null))
        assertEquals(WakeWordGateConfig(threshold = 0.7f, patience = 3), wakeWordGate("unknown"))
    }

    @Test
    fun `patience gate honors each sensitivity level's threshold and patience`() {
        for (level in listOf("low", "medium", "high")) {
            val config = wakeWordGate(level)
            val gate = PatienceGate(config.patience)
            // Scores just below threshold never fire even after `patience` frames.
            repeat(config.patience) {
                assertEquals(-1, gate.update(floatArrayOf(config.threshold - 0.01f), config.threshold))
            }
            // Needs `patience` consecutive frames at/above threshold to fire.
            repeat(config.patience - 1) {
                assertEquals(-1, gate.update(floatArrayOf(config.threshold), config.threshold))
            }
            assertEquals(0, gate.update(floatArrayOf(config.threshold), config.threshold))
        }
    }

    @Test
    fun `patience gate needs consecutive frames and rearms after firing`() {
        val gate = PatienceGate(2)
        assertEquals(-1, gate.update(floatArrayOf(0.9f), 0.5f))
        assertEquals(-1, gate.update(floatArrayOf(0.2f), 0.5f))
        assertEquals(-1, gate.update(floatArrayOf(0.6f), 0.5f))
        assertEquals(0, gate.update(floatArrayOf(0.7f), 0.5f))
        assertEquals(-1, gate.update(floatArrayOf(0.8f), 0.5f))
        assertEquals(0, gate.update(floatArrayOf(0.8f), 0.5f))
    }

    @Test
    fun `patience gate picks the stronger keyword`() {
        val gate = PatienceGate(1)
        assertEquals(1, gate.update(floatArrayOf(0.6f, 0.9f), 0.5f))
        gate.reset()
        assertEquals(-1, gate.update(floatArrayOf(0.1f, 0.2f), 0.5f))
    }
}

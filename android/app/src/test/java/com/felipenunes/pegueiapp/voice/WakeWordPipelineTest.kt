package com.felipenunes.pegueiapp.voice

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WakeWordPipelineTest {
    /**
     * Fake models that expose what the pipeline fed them:
     * - mel returns 8 frames filled with the mean of its input;
     * - embedding returns 96 copies of the last mel frame's first value;
     * - the keyword score is the first value of the newest feature vector.
     */
    private class FakeModels(private val frames: IntArray = intArrayOf(16)) : WakeWordModels {
        val melInputs = mutableListOf<FloatArray>()
        val embeddingInputs = mutableListOf<Array<FloatArray>>()
        val scoreInputs = mutableListOf<Array<FloatArray>>()
        var closed = false

        override fun melspectrogram(samples: FloatArray): Array<FloatArray> {
            melInputs += samples.copyOf()
            val mean = samples.average().toFloat()
            return Array(8) { FloatArray(WakeWordModels.MEL_BINS) { mean } }
        }

        override fun embedding(melWindow: Array<FloatArray>): FloatArray {
            embeddingInputs += melWindow
            return FloatArray(WakeWordModels.EMBEDDING_SIZE) { melWindow.last()[0] }
        }

        override val keywordCount get() = frames.size

        override fun featureFrames(index: Int) = frames[index]

        override fun keywordScore(index: Int, features: Array<FloatArray>): Float {
            scoreInputs += features
            return features.last()[0]
        }

        override fun close() {
            closed = true
        }
    }

    private fun chunk(value: Int) = ShortArray(WakeWordPipeline.CHUNK) { value.toShort() }

    @Test
    fun `no score until the context and a full feature window exist`() {
        val pipeline = WakeWordPipeline(FakeModels(), quietGate = null)
        // Chunk 1 only fills the mel context; chunks 2..16 produce features 1..15.
        repeat(16) { assertNull("chunk ${it + 1}", pipeline.process(chunk(0))) }
        assertNotNull(pipeline.process(chunk(0)))
    }

    @Test
    fun `mel input is the previous 480 samples plus the new chunk, unscaled`() {
        val models = FakeModels()
        val pipeline = WakeWordPipeline(models, quietGate = null)
        pipeline.process(chunk(100))
        pipeline.process(chunk(-200))
        val input = models.melInputs.single()
        assertEquals(WakeWordPipeline.MEL_INPUT, input.size)
        assertEquals(100f, input.first())
        assertEquals(100f, input[WakeWordPipeline.MEL_CONTEXT - 1])
        assertEquals(-200f, input[WakeWordPipeline.MEL_CONTEXT])
        assertEquals(-200f, input.last())
    }

    @Test
    fun `mel frames are transformed and windowed to the last 76`() {
        val models = FakeModels()
        val pipeline = WakeWordPipeline(models, quietGate = null)
        pipeline.process(chunk(30))
        pipeline.process(chunk(30))
        val window = models.embeddingInputs.single()
        assertEquals(WakeWordPipeline.MEL_WINDOW, window.size)
        // Seeded with ones like the Python package, then 8 real frames: 30 / 10 + 2.
        assertEquals(1f, window.first()[0])
        assertEquals(5f, window.last()[0])
        assertEquals(68, window.count { it[0] == 1f })
    }

    @Test
    fun `the classifier sees the newest features in order`() {
        val models = FakeModels()
        val pipeline = WakeWordPipeline(models, quietGate = null)
        repeat(17) { pipeline.process(chunk(0)) }
        val scores = pipeline.process(chunk(50))!!
        // mean of [480 zeros, 1280 x 50] = 36.36..., / 10 + 2.
        val expected = (50f * WakeWordPipeline.CHUNK / WakeWordPipeline.MEL_INPUT) / 10f + 2f
        assertEquals(expected, scores[0], 1e-4f)
        val features = models.scoreInputs.last()
        assertEquals(16, features.size)
        assertEquals(2f, features[14][0], 1e-4f)
        assertEquals(expected, features[15][0], 1e-4f)
    }

    @Test
    fun `each keyword gets its own window length`() {
        val models = FakeModels(intArrayOf(16, 4))
        val pipeline = WakeWordPipeline(models, quietGate = null)
        repeat(16) { assertNull(pipeline.process(chunk(0))) }
        val scores = pipeline.process(chunk(0))!!
        assertEquals(2, scores.size)
        assertArrayEquals(intArrayOf(16, 4), models.scoreInputs.map { it.size }.toIntArray())
    }

    @Test
    fun `reset starts the warm-up over`() {
        val pipeline = WakeWordPipeline(FakeModels(), quietGate = null)
        repeat(17) { pipeline.process(chunk(0)) }
        pipeline.reset()
        repeat(16) { assertNull(pipeline.process(chunk(0))) }
        assertNotNull(pipeline.process(chunk(0)))
    }

    @Test(expected = IllegalArgumentException::class)
    fun `rejects chunks of the wrong size`() {
        WakeWordPipeline(FakeModels(), quietGate = null).process(ShortArray(512))
    }

    @Test
    fun `keyword files exclude the shared feature models`() {
        val files = listOf("melspectrogram.tflite", "peguei.tflite", "embedding_model.tflite", "fisgou_v2.tflite", "notes.txt")
        assertEquals(listOf("fisgou_v2.tflite", "peguei.tflite"), WakeWordDetector.keywordFiles(files))
    }

    @Test
    fun `keyword label is the capitalised file name up to the first underscore`() {
        assertEquals("Peguei", WakeWordDetector.keywordLabel("peguei.tflite"))
        assertEquals("Fisgou", WakeWordDetector.keywordLabel("fisgou_v2.tflite"))
    }

    // --- QuietGate ---

    /** A 440 Hz tone at [amplitude], or digital silence at 0. */
    private fun tone(amplitude: Int) = ShortArray(WakeWordPipeline.CHUNK) {
        (amplitude * kotlin.math.sin(2 * Math.PI * 440 * it / WakeWordPipeline.SAMPLE_RATE)).toInt().toShort()
    }

    @Test
    fun `the gate opens only after a full window of quiet`() {
        val gate = QuietGate()
        repeat(QuietGate.QUIET_CHUNKS - 1) { assertEquals("chunk $it", false, gate.update(tone(0))) }
        assertEquals(true, gate.update(tone(0)))
        assertEquals(false, gate.update(tone(8000)))
    }

    @Test
    fun `steady engine noise becomes the floor, a voice over it still counts as sound`() {
        val gate = QuietGate()
        repeat(200) { gate.update(tone(2000)) }
        assertEquals(true, gate.update(tone(2000)))
        assertEquals(false, gate.update(tone(3600)))
    }

    @Test
    fun `quiet chunks skip the embedding and classifiers and score 0, sound runs them again`() {
        val models = FakeModels()
        val pipeline = WakeWordPipeline(models)
        repeat(40) { pipeline.process(tone(0)) }
        val embeddingsBefore = models.embeddingInputs.size
        val scoresBefore = models.scoreInputs.size
        val skippedBefore = pipeline.skippedChunks

        // 10 quiet chunks: all skipped (score 0) except at most one background refresh.
        val results = (1..10).map { pipeline.process(tone(0)) }
        val refreshed = models.embeddingInputs.size - embeddingsBefore
        assertTrue(refreshed <= 1)
        assertEquals(refreshed, models.scoreInputs.size - scoresBefore)
        assertEquals(skippedBefore + 10 - refreshed, pipeline.skippedChunks)
        assertEquals(10 - refreshed, results.count { it != null && it.all { score -> score == 0f } })
        val embeddingsAfterQuiet = models.embeddingInputs.size
        val scoresAfterQuiet = models.scoreInputs.size

        pipeline.process(tone(8000))
        assertEquals(embeddingsAfterQuiet + 1, models.embeddingInputs.size)
        assertEquals(scoresAfterQuiet + 1, models.scoreInputs.size)
        // The mel step never stopped (every chunk but the first, which only fills the
        // context): the window the embedding saw is current.
        assertEquals(40 + 10 + 1 - 1, models.melInputs.size)
    }

    @Test
    fun `a long quiet stretch still refreshes the background embedding`() {
        val models = FakeModels()
        val pipeline = WakeWordPipeline(models)
        repeat(30) { pipeline.process(tone(0)) }
        val before = models.embeddingInputs.size
        repeat(QuietGate.REFRESH_CHUNKS * 4) { pipeline.process(tone(0)) }
        assertEquals(4, models.embeddingInputs.size - before)
    }
}


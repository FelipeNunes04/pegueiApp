package com.felipenunes.pegueiapp.voice

/**
 * The three openWakeWord models, behind an interface so [WakeWordPipeline]
 * stays runtime-free (unit-tested with fakes; LiteRT in [WakeWordDetector]).
 */
interface WakeWordModels {
    /** [WakeWordPipeline.MEL_INPUT] samples (PCM16 values as floats, not scaled) -> mel frames of [MEL_BINS], untransformed. */
    fun melspectrogram(samples: FloatArray): Array<FloatArray>

    /** [WakeWordPipeline.MEL_WINDOW] mel frames -> one [EMBEDDING_SIZE] feature vector. */
    fun embedding(melWindow: Array<FloatArray>): FloatArray

    val keywordCount: Int

    /** How many feature vectors keyword [index]'s classifier takes (16 for stock openWakeWord training). */
    fun featureFrames(index: Int): Int

    /** Last [featureFrames] feature vectors -> score 0..1. */
    fun keywordScore(index: Int, features: Array<FloatArray>): Float

    fun close()

    companion object {
        const val MEL_BINS = 32
        const val EMBEDDING_SIZE = 96
    }
}

/**
 * openWakeWord's streaming feature pipeline (openwakeword/utils.py
 * AudioFeatures + model.py predict), for exactly one 80 ms chunk per call:
 *
 * 1. melspectrogram of the chunk plus 480 samples of context (1760 in, 8
 *    frames out), transformed `x / 10 + 2` like the Python package;
 * 2. Google speech_embedding over the last 76 mel frames -> one 96-float
 *    feature vector per chunk;
 * 3. each keyword classifier over the last N feature vectors -> score.
 *
 * Differences from the Python streaming code, both start-up only: the first
 * chunk only fills the context (the mel model is always run at its fixed
 * 1760-sample size), and no score is produced until N real feature vectors
 * exist (Python pre-fills with embeddings of random noise and zeroes the
 * first 5 scores instead). Checked against the reference models: the stock
 * "hey jarvis" classifier scores 0.999 on a spoken "hey jarvis" and 0.0 on
 * other speech through this exact sequence.
 *
 * Not thread-safe: one worker thread owns it.
 */
class WakeWordPipeline(private val models: WakeWordModels) {
    private val raw = FloatArray(MEL_INPUT)
    private var rawFilled = 0
    private val melFrames = ArrayDeque<FloatArray>()
    private val features = ArrayDeque<FloatArray>()
    private val maxFeatureFrames = (0 until models.keywordCount).maxOfOrNull { models.featureFrames(it) } ?: 0

    init {
        reset()
    }

    fun reset() {
        rawFilled = 0
        melFrames.clear()
        // Same seed as Python: a window of ones, so the first embedding needs no warm-up of its own.
        repeat(MEL_WINDOW) { melFrames.addLast(FloatArray(WakeWordModels.MEL_BINS) { 1f }) }
        features.clear()
    }

    /**
     * @param chunk exactly [CHUNK] samples at 16 kHz.
     * @return one score per keyword, or null while still warming up.
     */
    fun process(chunk: ShortArray): FloatArray? {
        require(chunk.size == CHUNK) { "chunk must be $CHUNK samples, was ${chunk.size}" }
        // Slide the 1760-sample window left by one chunk and append.
        System.arraycopy(raw, CHUNK, raw, 0, MEL_CONTEXT)
        for (i in 0 until CHUNK) raw[MEL_CONTEXT + i] = chunk[i].toFloat()
        rawFilled = minOf(MEL_INPUT, rawFilled + CHUNK)
        if (rawFilled < MEL_INPUT) return null

        for (frame in models.melspectrogram(raw)) {
            melFrames.addLast(FloatArray(frame.size) { frame[it] / 10f + 2f })
        }
        while (melFrames.size > MEL_WINDOW) melFrames.removeFirst()

        features.addLast(models.embedding(melFrames.toTypedArray()))
        while (features.size > maxFeatureFrames) features.removeFirst()
        if (features.size < maxFeatureFrames) return null

        return FloatArray(models.keywordCount) { index ->
            val n = models.featureFrames(index)
            models.keywordScore(index, features.toList().takeLast(n).toTypedArray())
        }
    }

    companion object {
        /** 80 ms at 16 kHz: openWakeWord's step. */
        const val CHUNK = 1280
        const val SAMPLE_RATE = 16_000
        const val MEL_CONTEXT = 480
        const val MEL_INPUT = CHUNK + MEL_CONTEXT
        const val MEL_WINDOW = 76
    }
}

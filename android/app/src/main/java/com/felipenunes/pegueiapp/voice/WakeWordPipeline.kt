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
 * With a [QuietGate], the embedding and the classifiers (nearly all the CPU)
 * are skipped while the mic has heard only steady background for longer than
 * the embedding's window: a cached embedding of that background stands in
 * for the skipped ones (refreshed every [QuietGate.REFRESH_CHUNKS]), and the
 * scores are 0. The mel step always runs, so the windows stay exact for the
 * first chunk that isn't quiet.
 *
 * Not thread-safe: one worker thread owns it.
 */
class WakeWordPipeline(private val models: WakeWordModels, private val quietGate: QuietGate? = QuietGate()) {
    private val raw = FloatArray(MEL_INPUT)
    private var rawFilled = 0
    private val melFrames = ArrayDeque<FloatArray>()
    private val features = ArrayDeque<FloatArray>()
    private val maxFeatureFrames = (0 until models.keywordCount).maxOfOrNull { models.featureFrames(it) } ?: 0
    private var quietFeature: FloatArray? = null
    private var quietSinceRefresh = 0

    /** Chunks whose embedding and classifiers were skipped, and all scored chunks (for metrics/tests). */
    var skippedChunks = 0L
        private set
    var scoredChunks = 0L
        private set

    init {
        reset()
    }

    fun reset() {
        rawFilled = 0
        melFrames.clear()
        // Same seed as Python: a window of ones, so the first embedding needs no warm-up of its own.
        repeat(MEL_WINDOW) { melFrames.addLast(FloatArray(WakeWordModels.MEL_BINS) { 1f }) }
        features.clear()
        quietGate?.reset()
        quietFeature = null
        quietSinceRefresh = 0
    }

    /**
     * @param chunk exactly [CHUNK] samples at 16 kHz.
     * @return one score per keyword, or null while still warming up.
     */
    fun process(chunk: ShortArray): FloatArray? {
        require(chunk.size == CHUNK) { "chunk must be $CHUNK samples, was ${chunk.size}" }
        val quiet = quietGate?.update(chunk) == true
        // Slide the 1760-sample window left by one chunk and append.
        System.arraycopy(raw, CHUNK, raw, 0, MEL_CONTEXT)
        for (i in 0 until CHUNK) raw[MEL_CONTEXT + i] = chunk[i].toFloat()
        rawFilled = minOf(MEL_INPUT, rawFilled + CHUNK)
        if (rawFilled < MEL_INPUT) return null

        for (frame in models.melspectrogram(raw)) {
            melFrames.addLast(FloatArray(frame.size) { frame[it] / 10f + 2f })
        }
        while (melFrames.size > MEL_WINDOW) melFrames.removeFirst()

        val cached = quietFeature
        if (quiet && cached != null && quietSinceRefresh < QuietGate.REFRESH_CHUNKS && features.size >= maxFeatureFrames) {
            quietSinceRefresh++
            features.addLast(cached)
            while (features.size > maxFeatureFrames) features.removeFirst()
            skippedChunks++
            scoredChunks++
            return FloatArray(models.keywordCount)
        }

        val feature = models.embedding(melFrames.toTypedArray())
        if (quiet) {
            quietFeature = feature
            quietSinceRefresh = 0
        } else {
            quietFeature = null
        }
        features.addLast(feature)
        while (features.size > maxFeatureFrames) features.removeFirst()
        if (features.size < maxFeatureFrames) return null
        scoredChunks++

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

/**
 * "Nothing but steady background for the last [quietChunks] chunks": RMS of
 * each 80 ms chunk against an adaptive noise floor (falls fast, rises slowly,
 * so a boat engine becomes the floor and speech over it still stands out).
 * [quietChunks] covers the embedding's 76 mel frames plus the mel context
 * (~790 ms), so a skipped embedding never had speech in its window.
 * Deliberately permissive: anything [ratio] above the floor (about +4 dB)
 * counts as sound. Pure Kotlin, unit-tested; twin of QuietGate in
 * WakeWordPipeline.swift.
 */
class QuietGate(
    private val minRms: Double = MIN_RMS,
    private val ratio: Double = RATIO,
    private val quietChunks: Int = QUIET_CHUNKS,
) {
    private var floor = -1.0
    private var quietRun = 0

    fun reset() {
        floor = -1.0
        quietRun = 0
    }

    /** Feeds one chunk; true when the last [quietChunks] chunks were all quiet. */
    fun update(chunk: ShortArray): Boolean {
        var sum = 0.0
        for (s in chunk) sum += s.toDouble() * s
        val rms = kotlin.math.sqrt(sum / chunk.size)
        val loud = rms > maxOf(minRms, if (floor < 0) Double.MAX_VALUE else floor * ratio)
        floor = when {
            floor < 0 -> rms
            rms < floor -> floor + (rms - floor) * FLOOR_FALL
            else -> floor + (rms - floor) * FLOOR_RISE
        }
        quietRun = if (loud) 0 else quietRun + 1
        return quietRun >= quietChunks
    }

    companion object {
        /** PCM16 RMS below which a chunk is always quiet (about -55 dBFS). */
        const val MIN_RMS = 60.0
        const val RATIO = 1.6
        const val QUIET_CHUNKS = 11
        /** A fresh background embedding every 2 s of quiet, in case the background changes. */
        const val REFRESH_CHUNKS = 25
        private const val FLOOR_FALL = 0.1
        private const val FLOOR_RISE = 0.002
    }
}

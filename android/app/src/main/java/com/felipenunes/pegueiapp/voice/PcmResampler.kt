package com.felipenunes.pegueiapp.voice

import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin

/**
 * Streaming mono 16-bit PCM resampler, arbitrary ratio, windowed-sinc.
 *
 * The camera's mic runs at 44.1 kHz (CameraEncoderController.AUDIO_SAMPLE_RATE)
 * and openWakeWord only takes 16 kHz, and the wake word has to reuse that
 * capture rather than open a second AudioRecord (DECISIONS.md "Voice
 * command"). Plain linear interpolation would fold everything between 8 and
 * 22 kHz (wind, motor whine, reel clicks) back into the speech band, so each
 * output sample is a low-passed sinc interpolation of the input instead.
 *
 * The kernel is precomputed for [PHASES] fractional offsets (nearest-phase
 * lookup): ~16k outputs/s x 2*[halfTaps] multiply-adds, no trig at runtime.
 * State (unconsumed input history + fractional read position) carries over
 * between [process] calls, so chunk boundaries don't click.
 *
 * SDK-free so it runs under plain JVM unit tests. Not thread-safe: one
 * instance per consumer thread.
 */
class PcmResampler(
    val inputRate: Int,
    val outputRate: Int,
    private val halfTaps: Int = 16,
) {
    init {
        require(inputRate > 0 && outputRate > 0) { "sample rates must be positive" }
        require(halfTaps > 0) { "halfTaps must be positive" }
    }

    private val passthrough = inputRate == outputRate

    /** Input samples advanced per output sample. */
    private val step = inputRate.toDouble() / outputRate

    /** Cutoff as a fraction of the input Nyquist; a little under the output
     *  Nyquist when downsampling so the transition band stays out of it. */
    private val cutoff = if (outputRate < inputRate) 0.95 * outputRate / inputRate else 1.0

    /** kernel[phase * taps + i] = weight of input sample (base - halfTaps + 1 + i)
     *  for an output at base + phase/PHASES. */
    private val taps = 2 * halfTaps
    private val kernel = FloatArray((PHASES + 1) * taps).also { table ->
        for (phase in 0..PHASES) {
            val frac = phase.toDouble() / PHASES
            var sum = 0.0
            for (i in 0 until taps) {
                val d = (i - halfTaps + 1) - frac // distance input -> output, in input samples
                val w = windowedSinc(d)
                table[phase * taps + i] = w.toFloat()
                sum += w
            }
            // Normalise each phase to unity DC gain so a constant input stays
            // exactly constant (no ripple from the phase quantisation).
            if (sum != 0.0) {
                for (i in 0 until taps) table[phase * taps + i] = (table[phase * taps + i] / sum).toFloat()
            }
        }
    }

    private fun windowedSinc(d: Double): Double {
        if (kotlin.math.abs(d) >= halfTaps) return 0.0
        val x = cutoff * d
        val sinc = if (x == 0.0) 1.0 else sin(PI * x) / (PI * x)
        val window = 0.5 + 0.5 * cos(PI * d / halfTaps) // Hann
        return cutoff * sinc * window
    }

    /** Unconsumed input, already offset so index 0 is the oldest kept sample. */
    private var history = FloatArray(1024)
    private var historyLen = 0

    /** Position (in [history] indices) of the next output sample. */
    private var position = 0.0

    init {
        reset()
    }

    /** Drops all carried-over state, e.g. after a gap in the input. */
    fun reset() {
        // Start with halfTaps - 1 zeros of left context so the very first
        // input sample can be the first output's centre.
        historyLen = halfTaps - 1
        history.fill(0f, 0, historyLen)
        position = (halfTaps - 1).toDouble()
    }

    /**
     * Resamples [count] samples of [input] (from index 0) and returns the
     * output produced so far. May return an empty array when there isn't
     * enough look-ahead yet; the remainder comes out of a later call.
     */
    fun process(input: ShortArray, count: Int = input.size): ShortArray {
        require(count in 0..input.size) { "count out of range" }
        if (passthrough) return input.copyOf(count)

        ensureCapacity(historyLen + count)
        for (i in 0 until count) history[historyLen + i] = input[i].toFloat()
        historyLen += count

        // An output at `position` needs inputs up to floor(position) + halfTaps.
        val available = ((historyLen - halfTaps - position) / step).let { if (it < 0) 0 else floor(it).toInt() + 1 }
        val out = ShortArray(available)
        var produced = 0
        while (produced < available) {
            val base = floor(position).toInt()
            if (base + halfTaps >= historyLen) break
            val phase = ((position - base) * PHASES).roundToInt()
            val kOffset = phase * taps
            val start = base - halfTaps + 1
            var acc = 0f
            for (i in 0 until taps) acc += history[start + i] * kernel[kOffset + i]
            out[produced++] = clampToShort(acc)
            position += step
        }

        // Drop input nobody will look at again (keep the left context of the
        // next output).
        val keepFrom = (floor(position).toInt() - halfTaps + 1).coerceIn(0, historyLen)
        if (keepFrom > 0) {
            System.arraycopy(history, keepFrom, history, 0, historyLen - keepFrom)
            historyLen -= keepFrom
            position -= keepFrom
        }
        return if (produced == out.size) out else out.copyOf(produced)
    }

    private fun ensureCapacity(needed: Int) {
        if (needed <= history.size) return
        var size = history.size
        while (size < needed) size *= 2
        history = history.copyOf(size)
    }

    companion object {
        /** Fractional-offset resolution of the precomputed kernel. */
        const val PHASES = 128

        internal fun clampToShort(value: Float): Short {
            val rounded = value.roundToInt()
            return min(Short.MAX_VALUE.toInt(), maxOf(Short.MIN_VALUE.toInt(), rounded)).toShort()
        }
    }
}

/**
 * Cuts a stream of samples into the wake word's fixed-size frames (80 ms), carrying the
 * remainder between calls. SDK-free.
 */
class FrameAssembler(val frameLength: Int) {
    init {
        require(frameLength > 0) { "frameLength must be positive" }
    }

    private var frame = ShortArray(frameLength)
    private var filled = 0

    fun reset() {
        filled = 0
    }

    /** Calls [onFrame] once per complete frame; the array is fresh each time. */
    fun push(samples: ShortArray, onFrame: (ShortArray) -> Unit) {
        var offset = 0
        while (offset < samples.size) {
            val n = min(frameLength - filled, samples.size - offset)
            System.arraycopy(samples, offset, frame, filled, n)
            filled += n
            offset += n
            if (filled == frameLength) {
                onFrame(frame)
                frame = ShortArray(frameLength)
                filled = 0
            }
        }
    }
}

/**
 * Debounce for detections: the score stays above the threshold for several
 * consecutive 80 ms frames of one utterance, and the JS side toggles
 * recording on every event, so a double fire would start and immediately
 * stop a clip. SDK-free.
 */
class DetectionCooldown(private val cooldownMs: Long) {
    private var lastAcceptedAt = Long.MIN_VALUE

    /** @return true if a detection at [nowMs] should be reported. */
    fun accept(nowMs: Long): Boolean {
        if (lastAcceptedAt != Long.MIN_VALUE && nowMs - lastAcceptedAt < cooldownMs) return false
        lastAcceptedAt = nowMs
        return true
    }
}

/**
 * A keyword fires only after [patience] consecutive 80 ms scores at or above
 * the threshold (openWakeWord's "patience"). On the validation audio this cut
 * false triggers 3-4x for a modest loss in detection (tools/wakeword).
 * SDK-free.
 */
class PatienceGate(private val patience: Int) {
    private var runs = IntArray(0)

    fun reset() {
        runs.fill(0)
    }

    /** @return the keyword index that just fired, or -1. */
    fun update(scores: FloatArray, threshold: Float): Int {
        if (runs.size != scores.size) runs = IntArray(scores.size)
        var fired = -1
        for (i in scores.indices) {
            runs[i] = if (scores[i] >= threshold) runs[i] + 1 else 0
            if (runs[i] >= patience && (fired < 0 || scores[i] > scores[fired])) fired = i
        }
        if (fired >= 0) runs[fired] = 0
        return fired
    }
}

/** Little-endian 16-bit PCM bytes -> samples (AudioRecord ENCODING_PCM_16BIT). */
fun pcm16LeToShorts(bytes: ByteArray, length: Int): ShortArray {
    val out = ShortArray(length / 2)
    for (i in out.indices) {
        val lo = bytes[2 * i].toInt() and 0xFF
        val hi = bytes[2 * i + 1].toInt()
        out[i] = ((hi shl 8) or lo).toShort()
    }
    return out
}

/**
 * Gate parameters for a wake-word sensitivity level: score [threshold]
 * (0..1) and consecutive 80 ms frames required ([patience]). SDK-free.
 */
data class WakeWordGateConfig(val threshold: Float, val patience: Int)

/**
 * Maps the JS sensitivity level to its score threshold and patience: higher
 * sensitivity lowers both so quieter/farther speech triggers more easily, at
 * the cost of more false positives in noise. Unknown/null defaults to "medium".
 */
fun wakeWordGate(level: String?): WakeWordGateConfig = when (level) {
    "low" -> WakeWordGateConfig(threshold = 0.8f, patience = 4)
    "high" -> WakeWordGateConfig(threshold = 0.5f, patience = 2)
    else -> WakeWordGateConfig(threshold = 0.7f, patience = 3)
}

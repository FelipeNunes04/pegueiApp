package com.felipenunes.pegueiapp.circularbuffer

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.util.Log
import kotlin.math.PI
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.tanh

/**
 * The audible beep levels. HIGH saturates the sine, which adds harmonics a
 * phone speaker reproduces well: it sounds clearly louder than a plain sine
 * at full scale. MAX goes further for a boat engine or running water: higher
 * notes (around 2 kHz, where phone speakers and ears are most efficient and
 * engine rumble isn't), longer, and nearly square. Kept in step with
 * BeepVolume in CircularBufferModule.swift.
 */
enum class BeepLevel(private val wire: String) {
    LOW("low"),
    NORMAL("normal"),
    HIGH("high"),
    MAX("max");

    fun shape(sample: Double): Double = when (this) {
        LOW -> sample * 0.2
        NORMAL -> sample * 0.6
        HIGH -> tanh(3 * sample) / tanh(3.0) * 0.95
        MAX -> tanh(6 * sample) / tanh(6.0) * 0.98
    }

    /** One tone to start, two descending to stop, at every level. */
    val startNotes: List<BeepNote>
        get() = if (this == MAX) listOf(BeepNote(2093.0, 0.22)) else listOf(BeepNote(880.0, 0.12))

    val stopNotes: List<BeepNote>
        get() = if (this == MAX) {
            listOf(BeepNote(2093.0, 0.13), BeepNote(1568.0, 0.13))
        } else {
            listOf(BeepNote(880.0, 0.09), BeepNote(660.0, 0.09))
        }

    companion object {
        fun fromWire(value: String): BeepLevel = entries.firstOrNull { it.wire == value } ?: NORMAL
    }
}

data class BeepNote(val frequency: Double, val seconds: Double)

internal const val BEEP_SAMPLE_RATE = 44_100

/**
 * Silence before the first note. An idle Android output goes to standby, and
 * waking it (speaker amp, protection ramp on some phones) eats the first tens
 * of milliseconds: a 120 ms beep could lose most of itself. The lead-in is
 * what gets eaten instead.
 */
internal const val BEEP_LEAD_IN_SECONDS = 0.08

/** Notes back to back as mono PCM16, each with a 10 ms fade in/out so it doesn't click. */
internal fun beepSamples(notes: List<BeepNote>, level: BeepLevel, leadInSeconds: Double = 0.0): ShortArray {
    val fade = BEEP_SAMPLE_RATE / 100
    val leadIn = ShortArray((leadInSeconds * BEEP_SAMPLE_RATE).toInt())
    val tones = notes.flatMap { note ->
        val count = (note.seconds * BEEP_SAMPLE_RATE).toInt()
        (0 until count).map { n ->
            val envelope = min(1.0, min(n, count - n).toDouble() / fade)
            val wave = sin(2 * PI * note.frequency * n / BEEP_SAMPLE_RATE)
            (level.shape(wave) * envelope * Short.MAX_VALUE).toInt().toShort()
        }
    }
    return leadIn + tones.toShortArray()
}

/**
 * Record start/stop beeps. USAGE_MEDIA so they follow the media volume and
 * aren't muted by the ringer's silent mode -- muting is the app's own "Sem
 * som" setting. Tracks are built ahead of time (setLevel/prepare), so the
 * first beep doesn't wait for one. Never throws: a beep must not get in the
 * way of a recording.
 */
class RecordingBeep {
    private var level = BeepLevel.NORMAL
    private var startTrack: AudioTrack? = null
    private var stopTrack: AudioTrack? = null

    /** Changes the level and builds the tracks for it right away. */
    @Synchronized
    fun setLevel(newLevel: BeepLevel) {
        if (newLevel != level) {
            level = newLevel
            release()
        }
        prepare()
    }

    /** Builds whatever track is missing. Cheap to call again. */
    @Synchronized
    fun prepare() {
        if (startTrack == null) startTrack = tryBuild(level.startNotes)
        if (stopTrack == null) stopTrack = tryBuild(level.stopNotes)
    }

    @Synchronized
    fun playStart() {
        startTrack = play(startTrack, level.startNotes)
    }

    @Synchronized
    fun playStop() {
        stopTrack = play(stopTrack, level.stopNotes)
    }

    @Synchronized
    fun release() {
        safeRelease(startTrack)
        safeRelease(stopTrack)
        startTrack = null
        stopTrack = null
    }

    private fun safeRelease(track: AudioTrack?) {
        try {
            track?.release()
        } catch (t: Throwable) {
            Log.w(TAG, "Recording beep track could not be released", t)
        }
    }

    /**
     * Rewinds and plays a ready track. If it can't be rewound (reloadStaticData
     * refuses unless the track is really stopped) or play fails, it is rebuilt
     * once and played fresh instead of staying silent.
     */
    private fun play(existing: AudioTrack?, notes: List<BeepNote>): AudioTrack? {
        if (existing != null) {
            val rewound = try {
                existing.stop()
                existing.reloadStaticData() == AudioTrack.SUCCESS && startPlaying(existing)
            } catch (t: Throwable) {
                Log.w(TAG, "Recording beep could not be replayed, rebuilding it", t)
                false
            }
            if (rewound) return existing
            safeRelease(existing)
        }
        val fresh = tryBuild(notes) ?: return null
        return try {
            if (startPlaying(fresh)) {
                fresh
            } else {
                Log.e(TAG, "Recording beep did not start playing")
                fresh.release()
                null
            }
        } catch (t: Throwable) {
            Log.e(TAG, "Failed to play the recording beep", t)
            fresh.release()
            null
        }
    }

    private fun startPlaying(track: AudioTrack): Boolean {
        track.play()
        return track.playState == AudioTrack.PLAYSTATE_PLAYING
    }

    private fun tryBuild(notes: List<BeepNote>): AudioTrack? = try {
        build(notes)
    } catch (t: Throwable) {
        Log.e(TAG, "Failed to build the recording beep", t)
        null
    }

    private fun build(notes: List<BeepNote>): AudioTrack {
        val samples = beepSamples(notes, level, BEEP_LEAD_IN_SECONDS)
        val track = AudioTrack.Builder()
            .setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build(),
            )
            .setAudioFormat(
                AudioFormat.Builder()
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .setSampleRate(BEEP_SAMPLE_RATE)
                    .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                    .build(),
            )
            .setTransferMode(AudioTrack.MODE_STATIC)
            .setBufferSizeInBytes(samples.size * 2)
            .build()
        val written = track.write(samples, 0, samples.size)
        if (written != samples.size || track.state != AudioTrack.STATE_INITIALIZED) {
            track.release()
            throw IllegalStateException("AudioTrack not ready: wrote $written of ${samples.size}, state ${track.state}")
        }
        return track
    }

    private companion object {
        const val TAG = "CircularBuffer"
    }
}

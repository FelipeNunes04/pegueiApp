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
 * The three audible beep levels. HIGH saturates the sine, which adds harmonics
 * a phone speaker reproduces well: it sounds clearly louder than a plain sine
 * at full scale. Kept in step with BeepVolume in CircularBufferModule.swift.
 */
enum class BeepLevel(private val wire: String) {
    LOW("low"),
    NORMAL("normal"),
    HIGH("high");

    fun shape(sample: Double): Double = when (this) {
        LOW -> sample * 0.2
        NORMAL -> sample * 0.6
        HIGH -> tanh(3 * sample) / tanh(3.0) * 0.95
    }

    companion object {
        fun fromWire(value: String): BeepLevel = entries.firstOrNull { it.wire == value } ?: NORMAL
    }
}

data class BeepNote(val frequency: Double, val seconds: Double)

internal const val BEEP_SAMPLE_RATE = 44_100

/** Notes back to back as mono PCM16, each with a 10 ms fade in/out so it doesn't click. */
internal fun beepSamples(notes: List<BeepNote>, level: BeepLevel): ShortArray {
    val fade = BEEP_SAMPLE_RATE / 100
    return notes.flatMap { note ->
        val count = (note.seconds * BEEP_SAMPLE_RATE).toInt()
        (0 until count).map { n ->
            val envelope = min(1.0, min(n, count - n).toDouble() / fade)
            val wave = sin(2 * PI * note.frequency * n / BEEP_SAMPLE_RATE)
            (level.shape(wave) * envelope * Short.MAX_VALUE).toInt().toShort()
        }
    }.toShortArray()
}

/**
 * Record start/stop beeps. USAGE_MEDIA so they follow the media volume (the
 * one the volume keys change) and aren't muted by the ringer's silent mode --
 * muting is the app's own "Sem som" setting. Never throws: a beep must not
 * get in the way of a recording.
 */
class RecordingBeep {
    private var level = BeepLevel.NORMAL
    private var startTrack: AudioTrack? = null
    private var stopTrack: AudioTrack? = null

    @Synchronized
    fun setLevel(newLevel: BeepLevel) {
        if (newLevel == level) return
        level = newLevel
        release()
    }

    @Synchronized
    fun playStart() {
        startTrack = play(startTrack, START_NOTES)
    }

    @Synchronized
    fun playStop() {
        stopTrack = play(stopTrack, STOP_NOTES)
    }

    @Synchronized
    fun release() {
        startTrack?.release()
        stopTrack?.release()
        startTrack = null
        stopTrack = null
    }

    private fun play(existing: AudioTrack?, notes: List<BeepNote>): AudioTrack? {
        var track = existing
        return try {
            if (track == null) {
                track = build(notes)
            } else {
                track.stop()
                track.reloadStaticData()
            }
            track.play()
            track
        } catch (t: Throwable) {
            Log.e("CircularBuffer", "Failed to play the recording beep", t)
            track?.release()
            null
        }
    }

    private fun build(notes: List<BeepNote>): AudioTrack {
        val samples = beepSamples(notes, level)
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
        track.write(samples, 0, samples.size)
        return track
    }

    private companion object {
        val START_NOTES = listOf(BeepNote(880.0, 0.12))
        val STOP_NOTES = listOf(BeepNote(880.0, 0.09), BeepNote(660.0, 0.09))
    }
}

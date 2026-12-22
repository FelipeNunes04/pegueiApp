package com.felipenunes.pegueiapp.voice

import android.content.Context
import android.os.SystemClock
import android.util.Log
import org.tensorflow.lite.Interpreter
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.TimeUnit

/**
 * "Peguei!" wake word on openWakeWord models run by LiteRT, fed from the
 * camera's own AudioRecord (CameraEncoderController.pcmTap) -- never a second
 * mic, which would fight the CAMCORDER source for the input on many devices
 * and drain more battery. Since that mic runs inside the camera/microphone
 * foreground service, detection keeps working with the screen off and the
 * phone locked, unlike the hardware keys (DECISIONS.md "Voice command").
 *
 * Threading: [offer] is called on the camera's audio thread and only copies
 * the chunk into a bounded queue (dropping it if the worker is behind -- a
 * missed half-second beats stalling the AAC encoder). One worker thread owns
 * the models, the resampler and the frame assembler.
 *
 * Assets in `assets/wakeword/`: the two shared openWakeWord feature models
 * (`melspectrogram.tflite`, `embedding_model.tflite`, Apache-2.0, from the
 * openWakeWord v0.5.1 release) and every other `*.tflite` there is a keyword
 * classifier (e.g. `peguei.tflite`, trained with openWakeWord). The same files
 * work on iOS. Missing any of them just makes the feature unavailable; the
 * app never fails because of it. No key, no network, no per-user licence.
 */
class WakeWordDetector private constructor(
    private val context: Context,
    private val keywordAssets: List<String>,
    private val gateConfig: WakeWordGateConfig,
    private val listener: Listener,
) {
    interface Listener {
        /** A keyword was heard; [keyword] is its label (see [keywordLabel]). */
        fun onDetected(keyword: String)

        /** The models couldn't load (corrupt file) or inference failed. */
        fun onError(reason: String, message: String?)
    }

    private val queue = ArrayBlockingQueue<Chunk>(QUEUE_CAPACITY)
    private val cooldown = DetectionCooldown(DETECTION_COOLDOWN_MS)
    private val gate = PatienceGate(gateConfig.patience)

    @Volatile
    private var running = true
    private val worker = Thread({ runWorker() }, "PegueiWakeWord").apply { start() }

    private class Chunk(val samples: ShortArray, val sampleRate: Int)

    /** Audio thread: copy and enqueue, never block. */
    fun offer(pcm: ByteArray, length: Int, sampleRate: Int) {
        if (!running || length < 2) return
        queue.offer(Chunk(pcm16LeToShorts(pcm, length), sampleRate))
    }

    fun release() {
        running = false
        worker.interrupt()
    }

    private fun runWorker() {
        val models = try {
            LiteRtWakeWordModels.load(context, keywordAssets)
        } catch (t: Throwable) {
            Log.e(TAG, "Wake word models failed to load", t)
            listener.onError("init_failed", t.message)
            running = false
            return
        }
        try {
            // No QuietGate yet: it saves ~0.3% of power and was only tested on
            // synthetic audio; a missed "Peguei!" costs a catch. On after field tests.
            val pipeline = WakeWordPipeline(models, quietGate = null)
            val assembler = FrameAssembler(WakeWordPipeline.CHUNK)
            var resampler: PcmResampler? = null
            while (running) {
                val chunk = try {
                    queue.poll(500, TimeUnit.MILLISECONDS)
                } catch (_: InterruptedException) {
                    break
                } ?: continue
                // An audio route change (Bluetooth mic) can change the rate.
                if (resampler == null || resampler.inputRate != chunk.sampleRate) {
                    resampler = PcmResampler(chunk.sampleRate, WakeWordPipeline.SAMPLE_RATE)
                    assembler.reset()
                    pipeline.reset()
                    gate.reset()
                }
                assembler.push(resampler.process(chunk.samples)) { frame ->
                    val scores = pipeline.process(frame) ?: return@push
                    val fired = gate.update(scores, gateConfig.threshold)
                    if (fired >= 0 && cooldown.accept(SystemClock.elapsedRealtime())) {
                        listener.onDetected(keywordLabel(keywordAssets[fired]))
                    }
                }
            }
        } catch (t: Throwable) {
            if (running) {
                Log.e(TAG, "Wake word processing stopped", t)
                listener.onError("process_failed", t.message)
            }
        } finally {
            running = false
            queue.clear()
            models.close()
        }
    }

    companion object {
        private const val TAG = "WakeWordDetector"
        const val ASSET_DIR = "wakeword"
        const val MEL_MODEL = "melspectrogram.tflite"
        const val EMBEDDING_MODEL = "embedding_model.tflite"

        /** ~6 s of 44.1 kHz audio in AudioRecord-sized chunks. */
        private const val QUEUE_CAPACITY = 64
        const val DETECTION_COOLDOWN_MS = 1_500L

        data class Availability(val available: Boolean, val reason: String, val keywords: List<String>)

        /** Cheap check (no model loading): files present. */
        fun availability(context: Context): Availability {
            val files = assetFiles(context)
            val keywords = keywordFiles(files)
            val reason = when {
                keywords.isEmpty() -> "no_keyword"
                MEL_MODEL !in files || EMBEDDING_MODEL !in files -> "no_model"
                else -> "ok"
            }
            return Availability(reason == "ok", reason, keywords.map(::keywordLabel))
        }

        /** Null when [availability] says it can't run. */
        fun create(context: Context, gateConfig: WakeWordGateConfig, listener: Listener): WakeWordDetector? {
            if (!availability(context).available) return null
            return WakeWordDetector(context.applicationContext, keywordFiles(assetFiles(context)), gateConfig, listener)
        }

        private fun assetFiles(context: Context): List<String> = try {
            context.assets.list(ASSET_DIR)?.toList() ?: emptyList()
        } catch (_: Throwable) {
            emptyList()
        }

        /** Every .tflite except the two shared feature models, sorted. */
        fun keywordFiles(files: List<String>): List<String> =
            files.filter { it.endsWith(".tflite") && it != MEL_MODEL && it != EMBEDDING_MODEL }.sorted()

        /** "peguei.tflite" / "peguei_v2.tflite" -> "Peguei". */
        fun keywordLabel(fileName: String): String =
            fileName.substringBefore('_').substringBefore(".tflite").replaceFirstChar { it.uppercaseChar() }
    }
}

/** [WakeWordModels] on LiteRT interpreters (XNNPACK on the CPU, one thread). */
private class LiteRtWakeWordModels(
    private val mel: Interpreter,
    private val embedding: Interpreter,
    private val keywords: List<Interpreter>,
) : WakeWordModels {
    private val melIn = floatBuffer(WakeWordPipeline.MEL_INPUT)
    private val melOut = floatBuffer(mel.getOutputTensor(0).numElements())
    private val embIn = floatBuffer(WakeWordPipeline.MEL_WINDOW * WakeWordModels.MEL_BINS)
    private val embOut = floatBuffer(WakeWordModels.EMBEDDING_SIZE)
    private val keywordFrames = keywords.map { it.getInputTensor(0).shape()[1] }
    private val keywordIn = keywordFrames.map { floatBuffer(it * WakeWordModels.EMBEDDING_SIZE) }
    private val keywordOut = keywords.map { floatBuffer(it.getOutputTensor(0).numElements()) }

    override val keywordCount get() = keywords.size

    override fun featureFrames(index: Int) = keywordFrames[index]

    override fun melspectrogram(samples: FloatArray): Array<FloatArray> {
        melIn.clear()
        melIn.asFloatBuffer().put(samples)
        melOut.clear()
        mel.run(melIn, melOut)
        val values = readFloats(melOut)
        return Array(values.size / WakeWordModels.MEL_BINS) { row ->
            values.copyOfRange(row * WakeWordModels.MEL_BINS, (row + 1) * WakeWordModels.MEL_BINS)
        }
    }

    override fun embedding(melWindow: Array<FloatArray>): FloatArray {
        embIn.clear()
        val floats = embIn.asFloatBuffer()
        melWindow.forEach { floats.put(it) }
        embOut.clear()
        embedding.run(embIn, embOut)
        return readFloats(embOut)
    }

    override fun keywordScore(index: Int, features: Array<FloatArray>): Float {
        val input = keywordIn[index]
        input.clear()
        val floats = input.asFloatBuffer()
        features.forEach { floats.put(it) }
        val output = keywordOut[index]
        output.clear()
        keywords[index].run(input, output)
        return output.getFloat(0)
    }

    override fun close() {
        mel.close()
        embedding.close()
        keywords.forEach { it.close() }
    }

    companion object {
        fun load(context: Context, keywordAssets: List<String>): LiteRtWakeWordModels {
            val opened = mutableListOf<Interpreter>()
            try {
                val mel = open(context, WakeWordDetector.MEL_MODEL).also { opened += it }
                // The mel model's input is dynamic; XNNPACK needs the size fixed before allocation.
                mel.resizeInput(0, intArrayOf(1, WakeWordPipeline.MEL_INPUT), true)
                mel.allocateTensors()
                val embedding = open(context, WakeWordDetector.EMBEDDING_MODEL).also { opened += it }
                embedding.allocateTensors()
                val keywords = keywordAssets.map { file -> open(context, file).also { opened += it; it.allocateTensors() } }
                return LiteRtWakeWordModels(mel, embedding, keywords)
            } catch (t: Throwable) {
                opened.forEach { runCatching { it.close() } }
                throw t
            }
        }

        /** Read into a direct buffer: assets may be compressed, so no memory-mapping. */
        private fun open(context: Context, file: String): Interpreter {
            val bytes = context.assets.open("${WakeWordDetector.ASSET_DIR}/$file").use { it.readBytes() }
            val model = ByteBuffer.allocateDirect(bytes.size).order(ByteOrder.nativeOrder())
            model.put(bytes).rewind()
            return Interpreter(model, Interpreter.Options().setNumThreads(1))
        }

        private fun floatBuffer(count: Int): ByteBuffer =
            ByteBuffer.allocateDirect(count * 4).order(ByteOrder.nativeOrder())

        private fun readFloats(buffer: ByteBuffer): FloatArray {
            buffer.rewind()
            val out = FloatArray(buffer.capacity() / 4)
            buffer.asFloatBuffer().get(out)
            return out
        }
    }
}

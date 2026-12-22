package com.felipenunes.pegueiapp.circularbuffer

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.media.AudioManager
import android.net.Uri
import android.os.PowerManager
import android.provider.Settings
import android.util.Log
import android.view.WindowManager
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.WritableNativeArray
import com.facebook.react.bridge.WritableNativeMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.felipenunes.pegueiapp.FeatureFlags
import com.felipenunes.pegueiapp.voice.WakeWordDetector
import com.felipenunes.pegueiapp.voice.wakeWordGate
import java.io.File

class CircularBufferModule(reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String = "CircularBufferModule"

    // Synthesized tones, the same as iOS. MediaActionSound (the stock camera
    // cue) has no volume control, which the beep volume setting needs.
    private val recordingBeep = RecordingBeep()

    // Must match RNFS.DocumentDirectoryPath + "/PegueiClips" (files.ts CLIPS_DIR),
    // which is what the JS gallery reads from -- mirrors the iOS module's
    // documentDirectory/PegueiClips. Previously this pointed at
    // getExternalFilesDir(Movies), a different directory entirely, so saved
    // clips never showed up in the app's gallery.
    private fun moviesDir(): File {
        val dir = File(reactApplicationContext.filesDir, "PegueiClips")
        if (!dir.exists()) dir.mkdirs()
        return dir
    }

    /**
     * Camera errors (busy, disconnected) surface asynchronously, well after
     * startBuffering's promise already resolved -- there is no pending
     * Promise left to reject, so they're emitted as a JS event instead.
     * useCircularBuffer.ts subscribes via circularBufferEvents and routes
     * this into the same error banner as a rejected saveClip().
     */
    private fun emitError(code: String, message: String) {
        val params = WritableNativeMap()
        params.putString("code", code)
        params.putString("message", message)
        if (reactApplicationContext.hasActiveReactInstance()) {
            reactApplicationContext
                .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit("CircularBufferError", params)
        }
    }

    /**
     * `CircularBufferHealth` (bridge contract): `{ state, reason? }`, emitted by
     * CameraEncoderController only on transitions -- see BufferHealth /
     * resolveBufferHealth in BufferPolicies.kt for the states and their
     * precedence. Same emission path as [emitError].
     */
    private fun emitHealth(state: String, reason: String?) {
        val params = Arguments.createMap()
        params.putString("state", state)
        if (reason != null) params.putString("reason", reason)
        if (reactApplicationContext.hasActiveReactInstance()) {
            reactApplicationContext
                .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit(EVENT_HEALTH, params)
        }
    }

    /**
     * `CircularBufferRecordingFinalized` (shared contract with iOS/JS):
     * `{ reason, path?, durationSeconds?, error? }`, emitted when native ends an
     * in-flight manual recording on its own. Same emission path as [emitError].
     */
    private fun emitRecordingFinalized(reason: String, path: String?, durationSeconds: Double?, error: String?) {
        val params = Arguments.createMap()
        params.putString("reason", reason)
        if (path != null) params.putString("path", path)
        if (durationSeconds != null) params.putDouble("durationSeconds", durationSeconds)
        if (error != null) params.putString("error", error)
        if (reactApplicationContext.hasActiveReactInstance()) {
            reactApplicationContext
                .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit(EVENT_RECORDING_FINALIZED, params)
        }
    }

    /**
     * RN reload/teardown: JS is gone, so nothing would ever call stopBuffering()
     * or undo pocket mode. Saves any in-flight recording (the clip lands in
     * PegueiClips even though no JS is left to hear about it) and stops the
     * camera, service and wake lock; a reload's JS starts the buffer afresh.
     * Not reached by merely destroying the Activity (swipe from Recents), which
     * must keep recording -- that doesn't tear down the ReactHost.
     */
    override fun invalidate() {
        CameraEncoderController.hardwareTriggerEnabled = false
        stopWakeWord()
        recordingBeep.release()
        try {
            CameraEncoderController.stop()
        } catch (t: Throwable) {
            Log.e(TAG, "Failed to stop buffering on invalidate", t)
        }
        try {
            CircularBufferForegroundService.stop(reactApplicationContext)
        } catch (t: Throwable) {
            Log.e(TAG, "Failed to stop foreground service on invalidate", t)
        }
        applyPocketBrightness(false)
        super.invalidate()
    }

    @ReactMethod
    fun startBuffering(config: ReadableMap, promise: Promise) {
        try {
            val bufferConfig = BufferConfig(
                bufferSeconds = config.getInt("bufferSeconds"),
                width = config.getInt("width"),
                height = config.getInt("height"),
                fps = config.getInt("fps"),
            )
            // Always started alongside buffering (never only-when-backgrounded), so it's
            // always started from this foreground-privileged call -- sidesteps Android
            // 12+'s restriction on starting a foreground service from the background
            // entirely. Wrapped defensively: if the OS refuses foreground promotion for
            // any reason, buffering still works fine while the app stays foregrounded --
            // only background survival degrades, not the core feature. Started before
            // arming so an open that fails synchronously in there can release it again.
            if (FeatureFlags.BACKGROUND_RECORDING_ENABLED) {
                try {
                    CircularBufferForegroundService.start(reactApplicationContext)
                } catch (_: Throwable) {
                    // non-fatal, see comment above
                }
            }
            CameraEncoderController.configureAndArm(
                reactApplicationContext,
                bufferConfig,
                object : CameraEncoderCallback {
                    override fun onError(code: String, message: String) {
                        emitError(code, message)
                    }

                    override fun onHealth(state: String, reason: String?) {
                        emitHealth(state, reason)
                    }

                    override fun onRecordingFinalized(reason: String, path: String?, durationSeconds: Double?, error: String?) {
                        emitRecordingFinalized(reason, path, durationSeconds, error)
                    }
                },
            )
            promise.resolve(null)
        } catch (t: Throwable) {
            try {
                CircularBufferForegroundService.stop(reactApplicationContext)
            } catch (_: Throwable) {
            }
            promise.reject(CircularBufferErrorCodes.ENCODER_INIT_FAILED, t.message, t)
        }
    }

    // NativeEventEmitter(NativeModules.CircularBufferModule) on the JS side
    // calls these on subscribe/unsubscribe; they're no-ops because events are
    // emitted straight through RCTDeviceEventEmitter above, not tracked here.
    @ReactMethod
    fun addListener(eventName: String) {}

    @ReactMethod
    fun removeListeners(count: Int) {}

    @ReactMethod
    fun stopBuffering(promise: Promise) {
        try {
            CameraEncoderController.stop()
            CircularBufferForegroundService.stop(reactApplicationContext)
            // stop() also clears the controller's pocket-mode flag; never leave the
            // window dimmed behind a buffer that's no longer running.
            applyPocketBrightness(false)
            promise.resolve(null)
        } catch (t: Throwable) {
            promise.reject(CircularBufferErrorCodes.SAVE_FAILED, t.message, t)
        }
    }

    @ReactMethod
    fun startManualRecording(promise: Promise) {
        CameraEncoderController.startManualRecording(
            moviesDir(),
            object : StartRecordingCallback {
                override fun onStarted() {
                    promise.resolve(null)
                }

                override fun onFailed(code: String, message: String) {
                    promise.reject(code, message)
                }
            },
        )
    }

    @ReactMethod
    fun stopManualRecording(promise: Promise) {
        CameraEncoderController.stopManualRecording(
            object : SaveClipCallback {
                override fun onSaved(path: String, durationSeconds: Double) {
                    val result = WritableNativeMap()
                    result.putString("path", path)
                    result.putDouble("durationSeconds", durationSeconds)
                    promise.resolve(result)
                }

                override fun onFailed(code: String, message: String) {
                    promise.reject(code, message)
                }
            },
        )
    }

    @ReactMethod
    fun playRecordingStartSound() {
        recordingBeep.playStart()
    }

    @ReactMethod
    fun playRecordingStopSound() {
        recordingBeep.playStop()
    }

    /** "Pausar fora da tela" (off by default): whether the background guard may stop buffering. */
    @ReactMethod
    fun setBackgroundSaverEnabled(enabled: Boolean, promise: Promise) {
        CircularBufferForegroundService.backgroundSaverEnabled = enabled
        promise.resolve(null)
    }

    /** "low" | "normal" | "high" | "max" ("off" never reaches native: JS just doesn't play). Builds the tracks right away. */
    @ReactMethod
    fun setBeepVolume(level: String) {
        recordingBeep.setLevel(BeepLevel.fromWire(level))
    }

    /**
     * The beep follows the media volume, 0..1. On the camera the volume keys
     * are record triggers, so a muted media stream can't be fixed there: the
     * Sound settings show this and offer [raiseMediaVolume].
     */
    @ReactMethod
    fun getMediaVolume(promise: Promise) {
        val audio = reactApplicationContext.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
        if (audio == null) {
            promise.resolve(null)
            return
        }
        val max = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
        val current = audio.getStreamVolume(AudioManager.STREAM_MUSIC)
        promise.resolve(if (max > 0) current.toDouble() / max else null)
    }

    /** One step up on the media volume, with the system volume panel so the user sees it. */
    @ReactMethod
    fun raiseMediaVolume(promise: Promise) {
        val audio = reactApplicationContext.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
        if (audio == null) {
            promise.resolve(null)
            return
        }
        try {
            audio.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_RAISE, AudioManager.FLAG_SHOW_UI)
            val max = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
            promise.resolve(if (max > 0) audio.getStreamVolume(AudioManager.STREAM_MUSIC).toDouble() / max else null)
        } catch (t: Throwable) {
            // Some vendors' volume policies throw (e.g. a do-not-disturb rule).
            Log.w(TAG, "Could not raise the media volume", t)
            promise.resolve(null)
        }
    }

    /** `{ bufferedSeconds, torchAvailable, torchOn }`, polled by useBufferStatus.ts. */
    @ReactMethod
    fun getBufferStatus(promise: Promise) {
        val status = CameraEncoderController.bufferStatus()
        val result = WritableNativeMap()
        result.putDouble("bufferedSeconds", status.bufferedSeconds)
        result.putBoolean("torchAvailable", status.torchAvailable)
        result.putBoolean("torchOn", status.torchOn)
        promise.resolve(result)
    }

    @ReactMethod
    fun setTorch(enabled: Boolean, promise: Promise) {
        try {
            promise.resolve(CameraEncoderController.setTorch(enabled))
        } catch (t: Throwable) {
            promise.reject(CircularBufferErrorCodes.TORCH_UNAVAILABLE, t.message, t)
        }
    }

    @ReactMethod
    fun isBuffering(promise: Promise) {
        promise.resolve(CameraEncoderController.isBuffering())
    }

    @ReactMethod
    fun setZoom(factor: Double, promise: Promise) {
        try {
            val applied = CameraEncoderController.setZoom(factor.toFloat())
            promise.resolve(applied.toDouble())
        } catch (t: Throwable) {
            promise.reject(CircularBufferErrorCodes.NOT_BUFFERING, t.message, t)
        }
    }

    @ReactMethod
    fun getZoomInfo(promise: Promise) {
        val info = CameraEncoderController.getZoomInfo()
        if (info == null) {
            promise.reject(CircularBufferErrorCodes.NOT_BUFFERING, "O buffer não está ativo.")
            return
        }
        val result = WritableNativeMap()
        result.putDouble("minZoom", info.minZoom)
        result.putDouble("maxZoom", info.maxZoom)
        result.putBoolean("hasUltraWide", info.hasUltraWide)
        promise.resolve(result)
    }

    // Queried once by SettingsScreen (and defensively by useCircularBuffer
    // before starting the buffer) so quality/fps options the hardware
    // doesn't actually support are disabled/clamped instead of silently
    // ignored or failing to start. Reads CameraCharacteristics directly, so
    // this can run standalone without a running buffer.
    @ReactMethod
    fun getCaptureCapabilities(promise: Promise) {
        try {
            val capabilities = CameraEncoderController.captureCapabilities(reactApplicationContext)
            val result = WritableNativeMap()
            val qualities = WritableNativeArray()
            capabilities.supportedQualities.forEach { qualities.pushString(it) }
            result.putArray("supportedQualities", qualities)
            val fpsByQuality = WritableNativeMap()
            capabilities.fpsByQuality.forEach { (quality, fpsList) ->
                val fpsArray = WritableNativeArray()
                fpsList.forEach { fpsArray.pushInt(it) }
                fpsByQuality.putArray(quality, fpsArray)
            }
            result.putMap("fpsByQuality", fpsByQuality)
            promise.resolve(result)
        } catch (t: Throwable) {
            promise.reject(CircularBufferErrorCodes.ENCODER_INIT_FAILED, t.message, t)
        }
    }

    /**
     * Pocket mode (bridge contract): dims this Activity's window to
     * [CameraEncoderController.POCKET_MODE_BRIGHTNESS] -- a per-window
     * override, so no WRITE_SETTINGS permission and the system brightness
     * setting is untouched -- and has the controller drop the preview target
     * from the repeating request (same path as background mode; capture and
     * encoding keep running). Exiting restores BRIGHTNESS_OVERRIDE_NONE (the
     * user's own brightness) and re-adds the preview unless the app is also
     * backgrounded. Resolves even with no current Activity: the camera-side
     * half still applies, and the window will be fresh (undimmed) when one
     * comes back anyway.
     */
    @ReactMethod
    fun setPocketMode(enabled: Boolean, promise: Promise) {
        try {
            CameraEncoderController.setPocketMode(enabled)
            applyPocketBrightness(enabled)
            promise.resolve(null)
        } catch (t: Throwable) {
            promise.reject(CircularBufferErrorCodes.NOT_BUFFERING, t.message, t)
        }
    }

    private fun applyPocketBrightness(enabled: Boolean) {
        val activity = reactApplicationContext.currentActivity ?: return
        activity.runOnUiThread {
            val window = activity.window ?: return@runOnUiThread
            val attributes = window.attributes
            attributes.screenBrightness = if (enabled) {
                CameraEncoderController.POCKET_MODE_BRIGHTNESS
            } else {
                WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
            }
            window.attributes = attributes
            // Pocket mode has to stay "dimmed, not off": once the system screen
            // timeout turns the screen off and the keyguard locks, Android stops
            // routing volume / Bluetooth-remote keys to MainActivity, so the
            // hardware trigger silently stops working until the user unlocks.
            // At POCKET_MODE_BRIGHTNESS over a black overlay the cost is small.
            if (enabled) {
                window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            } else {
                window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            }
        }
    }

    /**
     * The system screen timeout (Settings.System.SCREEN_OFF_TIMEOUT, ms; no
     * permission needed to read it), so usePocketMode can enter pocket mode
     * -- which is what keeps the screen on -- before the screen turns off and
     * locks. Battery saver on some OEMs forces 15-30 s, shorter than the
     * pocket-mode delay. Resolves null when it can't be read.
     */
    @ReactMethod
    fun getScreenOffTimeout(promise: Promise) {
        try {
            val timeout = Settings.System.getInt(reactApplicationContext.contentResolver, Settings.System.SCREEN_OFF_TIMEOUT)
            promise.resolve(if (timeout > 0) timeout.toDouble() else null)
        } catch (_: Throwable) {
            promise.resolve(null)
        }
    }

    /** Guarded by `this`. */
    private var wakeWordDetector: WakeWordDetector? = null

    /**
     * Voice command (bridge contract): `{ available, reason, keywords }`.
     * Cheap -- checks for the model files without loading them. `reason` is
     * "ok" or why it can't run (no_keyword, no_model); the JS side hides the
     * setting unless available.
     */
    @ReactMethod
    fun getVoiceCommandStatus(promise: Promise) {
        val availability = WakeWordDetector.availability(reactApplicationContext)
        val result = Arguments.createMap()
        result.putBoolean("available", availability.available)
        result.putString("reason", availability.reason)
        val keywords = Arguments.createArray()
        availability.keywords.forEach { keywords.pushString(it) }
        result.putArray("keywords", keywords)
        promise.resolve(result)
    }

    /**
     * Starts/stops the wake-word detector and its tap on the camera mic.
     * [sensitivity] is "low" | "medium" | "high". Resolves whether a detector
     * is now running; model loading happens on the detector's thread and
     * reports failure via EVENT_VOICE_ERROR.
     * Audio only flows while the buffer runs, so this can be on all the time
     * the camera screen is up. Keeps working with the screen off (the mic is
     * inside the foreground service), which is the point of the feature.
     */
    @ReactMethod
    fun setVoiceCommandEnabled(enabled: Boolean, sensitivity: String?, promise: Promise) {
        val running = synchronized(this) {
            stopWakeWordLocked()
            if (enabled) {
                val detector = WakeWordDetector.create(
                    reactApplicationContext,
                    wakeWordGate(sensitivity),
                    object : WakeWordDetector.Listener {
                        override fun onDetected(keyword: String) = emitVoiceTrigger(keyword)
                        override fun onError(reason: String, message: String?) = emitVoiceError(reason, message)
                    },
                )
                wakeWordDetector = detector
                CameraEncoderController.pcmTap = detector?.let { d -> { pcm, length, rate -> d.offer(pcm, length, rate) } }
            }
            wakeWordDetector != null
        }
        promise.resolve(running)
    }

    private fun stopWakeWord() = synchronized(this) { stopWakeWordLocked() }

    private fun stopWakeWordLocked() {
        CameraEncoderController.pcmTap = null
        wakeWordDetector?.release()
        wakeWordDetector = null
    }

    /** Same emission path as [emitError]; works with no Activity (screen off). */
    private fun emitVoiceTrigger(keyword: String) {
        if (!reactApplicationContext.hasActiveReactInstance()) return
        val params = WritableNativeMap()
        params.putString("keyword", keyword)
        reactApplicationContext
            .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
            .emit(EVENT_VOICE_TRIGGER, params)
    }

    private fun emitVoiceError(reason: String, message: String?) {
        if (!reactApplicationContext.hasActiveReactInstance()) return
        val params = WritableNativeMap()
        params.putString("reason", reason)
        params.putString("message", message)
        reactApplicationContext
            .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
            .emit(EVENT_VOICE_ERROR, params)
    }

    /**
     * Gates MainActivity.dispatchKeyEvent's interception of volume / camera /
     * media / enter keys (see HardwareKeyTracker in BufferPolicies.kt). Even
     * when enabled, keys are only intercepted while the buffer is actually
     * running, so volume keeps working everywhere else in the app.
     */
    @ReactMethod
    fun setHardwareTriggerEnabled(enabled: Boolean, promise: Promise) {
        CameraEncoderController.hardwareTriggerEnabled = enabled
        promise.resolve(null)
    }

    /**
     * Whether the user has exempted Peguei from Doze/app-standby battery
     * optimizations -- the JS battery card shows only when this is false.
     * Doze can otherwise defer the foreground service's work on some OEMs
     * during long screen-off buffering.
     */
    @ReactMethod
    fun isIgnoringBatteryOptimizations(promise: Promise) {
        try {
            val pm = reactApplicationContext.getSystemService(Context.POWER_SERVICE) as PowerManager
            promise.resolve(pm.isIgnoringBatteryOptimizations(reactApplicationContext.packageName))
        } catch (t: Throwable) {
            promise.reject(CircularBufferErrorCodes.NO_ACTIVITY, t.message, t)
        }
    }

    /**
     * Opens the system's battery-optimization list
     * (ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS) where the user picks
     * Peguei themselves. Deliberately NOT ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS
     * (the one-tap dialog): that needs the REQUEST_IGNORE_BATTERY_OPTIMIZATIONS
     * permission, which Google Play only allows for a narrow set of app
     * categories this app isn't in. Some OEM builds strip that settings
     * screen, so fall back to this app's own App info page (battery is one
     * tap away from there on those builds).
     */
    @ReactMethod
    fun openBatteryOptimizationSettings(promise: Promise) {
        val context = reactApplicationContext
        val activity = context.currentActivity
        fun launch(intent: Intent) {
            if (activity != null) {
                activity.startActivity(intent)
            } else {
                context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            }
        }
        try {
            launch(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
            promise.resolve(null)
        } catch (_: ActivityNotFoundException) {
            try {
                launch(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${context.packageName}")))
                promise.resolve(null)
            } catch (t: Throwable) {
                promise.reject(CircularBufferErrorCodes.NO_ACTIVITY, t.message, t)
            }
        } catch (t: Throwable) {
            promise.reject(CircularBufferErrorCodes.NO_ACTIVITY, t.message, t)
        }
    }

    companion object {
        private const val TAG = "CircularBuffer"
        const val EVENT_HEALTH = "CircularBufferHealth"
        const val EVENT_RECORDING_FINALIZED = "CircularBufferRecordingFinalized"
        const val EVENT_HARDWARE_TRIGGER = "CircularBufferHardwareTrigger"
        const val EVENT_VOICE_TRIGGER = "CircularBufferVoiceTrigger"
        const val EVENT_VOICE_ERROR = "CircularBufferVoiceError"
    }
}

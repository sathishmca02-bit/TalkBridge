package ai.talkbridge.mobile

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.NoiseSuppressor
import android.os.Build
import android.util.Log
import androidx.core.content.ContextCompat
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.log10
import kotlin.math.sqrt

/**
 * Official-API Android native audio engine for TalkBridge AI.
 *
 * Uses only documented Android audio APIs:
 * - AudioManager & Communication Device Routing (API 31+ setCommunicationDevice / API 26-30 SCO fallback)
 * - AudioFocusRequest (USAGE_VOICE_COMMUNICATION)
 * - AudioRecord (VOICE_COMMUNICATION) + hardware AcousticEchoCanceler & NoiseSuppressor
 * - AudioTrack (USAGE_VOICE_COMMUNICATION / CONTENT_TYPE_SPEECH)
 * - Lightweight RMS dBFS Voice Activity Detection (VAD)
 *
 * Intentionally does NOT use Accessibility Services, MediaProjection hacks,
 * hidden APIs, or privileged call-capture bypasses.
 */
class TalkBridgeAudioEngine(private val context: Context) {

    data class VadFrame(
        val rmsDb: Double,
        val speechActive: Boolean,
        val aecEnabled: Boolean,
        val nsEnabled: Boolean
    )

    data class AudioDeviceDescriptor(
        val id: Int,
        val name: String,
        val type: String,
        val isActive: Boolean
    )

    private val audioManager =
        context.getSystemService(Context.AUDIO_SERVICE) as AudioManager

    private val running = AtomicBoolean(false)
    private var monitorThread: Thread? = null
    private var audioRecord: AudioRecord? = null
    private var audioTrack: AudioTrack? = null
    private var echoCanceler: AcousticEchoCanceler? = null
    private var noiseSuppressor: NoiseSuppressor? = null
    private var focusRequest: AudioFocusRequest? = null
    private var previousAudioMode: Int = AudioManager.MODE_NORMAL
    private var hasAudioFocus = false
    private var vadListener: ((VadFrame) -> Unit)? = null

    fun isRunning(): Boolean = running.get()
    fun hasFocus(): Boolean = hasAudioFocus
    fun isHardwareAecAvailable(): Boolean = AcousticEchoCanceler.isAvailable()
    fun isHardwareNsAvailable(): Boolean = NoiseSuppressor.isAvailable()
    fun isEchoCancelerEnabled(): Boolean = echoCanceler?.enabled == true
    fun isNoiseSuppressorEnabled(): Boolean = noiseSuppressor?.enabled == true
    fun getSampleRateHz(): Int = SAMPLE_RATE_HZ

    fun getAudioModeLabel(mode: Int = audioManager.mode): String = when (mode) {
        AudioManager.MODE_NORMAL -> "MODE_NORMAL"
        AudioManager.MODE_RINGTONE -> "MODE_RINGTONE"
        AudioManager.MODE_IN_CALL -> "MODE_IN_CALL"
        AudioManager.MODE_IN_COMMUNICATION -> "MODE_IN_COMMUNICATION"
        AudioManager.MODE_CALL_SCREENING -> "MODE_CALL_SCREENING"
        else -> "MODE_UNKNOWN($mode)"
    }

    fun listCommunicationDevices(): List<AudioDeviceDescriptor> {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val activeId = audioManager.communicationDevice?.id
            return audioManager.availableCommunicationDevices.map { device ->
                AudioDeviceDescriptor(
                    id = device.id,
                    name = device.productName?.toString()?.takeIf { it.isNotBlank() }
                        ?: describeDeviceType(device.type),
                    type = describeDeviceType(device.type),
                    isActive = device.id == activeId
                )
            }
        }

        @Suppress("DEPRECATION")
        val btOn = audioManager.isBluetoothScoOn
        @Suppress("DEPRECATION")
        val speakerOn = audioManager.isSpeakerphoneOn
        val devices = audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS)
        return devices.mapNotNull { device ->
            val label = describeDeviceType(device.type)
            if (label == "other") return@mapNotNull null
            val active = when (label) {
                "speaker" -> speakerOn
                "bluetooth_sco", "bluetooth_le" -> btOn
                "earpiece" -> !speakerOn && !btOn
                else -> false
            }
            AudioDeviceDescriptor(
                id = device.id,
                name = device.productName?.toString()?.takeIf { it.isNotBlank() } ?: label,
                type = label,
                isActive = active
            )
        }
    }

    fun setAudioRoute(routeType: String): Boolean {
        val target = routeType.trim().lowercase()
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                if (target == "default" || target == "clear") {
                    audioManager.clearCommunicationDevice()
                    return true
                }
                val match = audioManager.availableCommunicationDevices.firstOrNull { device ->
                    when (target) {
                        "speaker" -> device.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER
                        "earpiece" -> device.type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE
                        "bluetooth", "bluetooth_sco" ->
                            device.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO ||
                                device.type == AudioDeviceInfo.TYPE_BLE_HEADSET
                        "wired", "headset" ->
                            device.type == AudioDeviceInfo.TYPE_WIRED_HEADSET ||
                                device.type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES ||
                                device.type == AudioDeviceInfo.TYPE_USB_HEADSET
                        else -> false
                    }
                }
                if (match != null) {
                    audioManager.setCommunicationDevice(match)
                } else {
                    Log.w(TAG, "Requested audio route '$target' not available on this device.")
                    false
                }
            } else {
                when (target) {
                    "speaker" -> {
                        stopLegacyBluetoothSco()
                        @Suppress("DEPRECATION")
                        audioManager.isSpeakerphoneOn = true
                        true
                    }
                    "earpiece", "default", "clear" -> {
                        stopLegacyBluetoothSco()
                        @Suppress("DEPRECATION")
                        audioManager.isSpeakerphoneOn = false
                        true
                    }
                    "bluetooth", "bluetooth_sco" -> {
                        @Suppress("DEPRECATION")
                        audioManager.isSpeakerphoneOn = false
                        @Suppress("DEPRECATION")
                        audioManager.startBluetoothSco()
                        @Suppress("DEPRECATION")
                        audioManager.isBluetoothScoOn = true
                        true
                    }
                    else -> false
                }
            }
        } catch (e: SecurityException) {
            Log.w(TAG, "Missing permission for audio route '$target': ${e.message}")
            false
        } catch (e: Exception) {
            Log.w(TAG, "Failed switching audio route '$target': ${e.javaClass.simpleName}")
            false
        }
    }

    fun startMonitor(onVadFrame: (VadFrame) -> Unit): Result<Unit> {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO)
            != PackageManager.PERMISSION_GRANTED
        ) {
            return Result.failure(SecurityException("RECORD_AUDIO permission is required."))
        }

        if (running.get()) {
            vadListener = onVadFrame
            return Result.success(Unit)
        }

        val minBuf = AudioRecord.getMinBufferSize(
            SAMPLE_RATE_HZ,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT
        )
        if (minBuf <= 0) {
            return Result.failure(IllegalStateException("Device rejected 16kHz mono PCM capture config."))
        }

        val recordBufferSize = maxOf(minBuf * 2, FRAME_SIZE_SAMPLES * 2 * 4)
        val recorder = try {
            AudioRecord(
                MediaRecorder.AudioSource.VOICE_COMMUNICATION,
                SAMPLE_RATE_HZ,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT,
                recordBufferSize
            )
        } catch (e: SecurityException) {
            return Result.failure(e)
        }

        if (recorder.state != AudioRecord.STATE_INITIALIZED) {
            recorder.release()
            return Result.failure(IllegalStateException("AudioRecord failed to initialize."))
        }

        vadListener = onVadFrame
        audioRecord = recorder
        attachAudioEffects(recorder.audioSessionId)
        requestCommunicationAudioFocus()

        previousAudioMode = audioManager.mode
        if (previousAudioMode == AudioManager.MODE_NORMAL) {
            try {
                audioManager.mode = AudioManager.MODE_IN_COMMUNICATION
            } catch (e: Exception) {
                Log.w(TAG, "Unable to set MODE_IN_COMMUNICATION: ${e.javaClass.simpleName}")
            }
        }

        running.set(true)
        try {
            recorder.startRecording()
        } catch (e: Exception) {
            stopMonitor()
            return Result.failure(e)
        }

        monitorThread = Thread({
            val pcm = ShortArray(FRAME_SIZE_SAMPLES)
            var lastEmitMs = 0L
            while (running.get()) {
                val read = recorder.read(pcm, 0, pcm.size)
                if (read > 0) {
                    val now = System.currentTimeMillis()
                    if (now - lastEmitMs >= VAD_EMIT_INTERVAL_MS) {
                        lastEmitMs = now
                        val rmsDb = computeRmsDb(pcm, read)
                        val speechActive = rmsDb >= VAD_SPEECH_THRESHOLD_DB
                        vadListener?.invoke(
                            VadFrame(
                                rmsDb = rmsDb,
                                speechActive = speechActive,
                                aecEnabled = isEchoCancelerEnabled(),
                                nsEnabled = isNoiseSuppressorEnabled()
                            )
                        )
                    }
                }
            }
        }, "TalkBridgeAudioVad").apply {
            isDaemon = true
            start()
        }

        Log.i(
            TAG,
            "Audio monitor started (sampleRate=$SAMPLE_RATE_HZ, aec=${isEchoCancelerEnabled()}, ns=${isNoiseSuppressorEnabled()})"
        )
        return Result.success(Unit)
    }

    /**
     * Plays 16kHz mono PCM translated speech on the communication output stream.
     * Note: On Android, this outputs locally (earpiece/speaker/Bluetooth headset).
     * It does NOT inject audio into another app's private call uplink.
     */
    fun playTranslatedPcm(pcm16: ShortArray) {
        if (pcm16.isEmpty()) return
        val track = ensureAudioTrack() ?: return
        try {
            track.write(pcm16, 0, pcm16.size, AudioTrack.WRITE_NON_BLOCKING)
        } catch (e: Exception) {
            Log.w(TAG, "AudioTrack write error: ${e.javaClass.simpleName}")
        }
    }

    fun stopMonitor() {
        val wasRunning = running.getAndSet(false)
        vadListener = null

        monitorThread?.let { thread ->
            try {
                thread.join(350)
            } catch (_: InterruptedException) {
            }
        }
        monitorThread = null

        audioRecord?.let { rec ->
            try {
                if (rec.recordingState == AudioRecord.RECORDSTATE_RECORDING) {
                    rec.stop()
                }
            } catch (_: IllegalStateException) {
            }
            try {
                rec.release()
            } catch (_: Exception) {
            }
        }
        audioRecord = null

        releaseAudioEffects()
        releaseAudioTrack()
        abandonCommunicationAudioFocus()

        if (wasRunning && previousAudioMode == AudioManager.MODE_NORMAL) {
            try {
                audioManager.mode = AudioManager.MODE_NORMAL
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    audioManager.clearCommunicationDevice()
                } else {
                    stopLegacyBluetoothSco()
                }
            } catch (_: Exception) {
            }
        }

        if (wasRunning) {
            Log.i(TAG, "Audio monitor stopped and resources released.")
        }
    }

    private fun ensureAudioTrack(): AudioTrack? {
        audioTrack?.let { if (it.state == AudioTrack.STATE_INITIALIZED) return it }
        val minBuf = AudioTrack.getMinBufferSize(
            SAMPLE_RATE_HZ,
            AudioFormat.CHANNEL_OUT_MONO,
            AudioFormat.ENCODING_PCM_16BIT
        )
        if (minBuf <= 0) return null

        val attrs = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build()
        val format = AudioFormat.Builder()
            .setSampleRate(SAMPLE_RATE_HZ)
            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
            .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
            .build()

        return try {
            AudioTrack(
                attrs,
                format,
                maxOf(minBuf * 2, FRAME_SIZE_SAMPLES * 2 * 4),
                AudioTrack.MODE_STREAM,
                AudioManager.AUDIO_SESSION_ID_GENERATE
            ).also {
                if (it.state == AudioTrack.STATE_INITIALIZED) {
                    it.play()
                    audioTrack = it
                } else {
                    it.release()
                }
            }
        } catch (e: Exception) {
            Log.w(TAG, "Failed creating AudioTrack: ${e.javaClass.simpleName}")
            null
        }
    }

    private fun releaseAudioTrack() {
        audioTrack?.let { track ->
            try {
                track.stop()
            } catch (_: IllegalStateException) {
            }
            try {
                track.release()
            } catch (_: Exception) {
            }
        }
        audioTrack = null
    }

    private fun attachAudioEffects(sessionId: Int) {
        releaseAudioEffects()
        if (AcousticEchoCanceler.isAvailable()) {
            try {
                echoCanceler = AcousticEchoCanceler.create(sessionId)?.apply { enabled = true }
            } catch (e: Exception) {
                Log.w(TAG, "Failed enabling hardware AEC: ${e.javaClass.simpleName}")
            }
        }
        if (NoiseSuppressor.isAvailable()) {
            try {
                noiseSuppressor = NoiseSuppressor.create(sessionId)?.apply { enabled = true }
            } catch (e: Exception) {
                Log.w(TAG, "Failed enabling hardware NS: ${e.javaClass.simpleName}")
            }
        }
    }

    private fun releaseAudioEffects() {
        try {
            echoCanceler?.release()
        } catch (_: Exception) {
        }
        echoCanceler = null

        try {
            noiseSuppressor?.release()
        } catch (_: Exception) {
        }
        noiseSuppressor = null
    }

    private fun requestCommunicationAudioFocus() {
        val attrs = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build()
        val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE)
            .setAudioAttributes(attrs)
            .setAcceptsDelayedFocusGain(false)
            .setOnAudioFocusChangeListener { change ->
                hasAudioFocus = change == AudioManager.AUDIOFOCUS_GAIN
            }
            .build()
        focusRequest = req
        hasAudioFocus =
            audioManager.requestAudioFocus(req) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
    }

    private fun abandonCommunicationAudioFocus() {
        focusRequest?.let { req ->
            try {
                audioManager.abandonAudioFocusRequest(req)
            } catch (_: Exception) {
            }
        }
        focusRequest = null
        hasAudioFocus = false
    }

    private fun stopLegacyBluetoothSco() {
        try {
            @Suppress("DEPRECATION")
            if (audioManager.isBluetoothScoOn) {
                @Suppress("DEPRECATION")
                audioManager.isBluetoothScoOn = false
                @Suppress("DEPRECATION")
                audioManager.stopBluetoothSco()
            }
        } catch (_: Exception) {
        }
    }

    private fun computeRmsDb(samples: ShortArray, length: Int): Double {
        var sumSq = 0.0
        for (i in 0 until length) {
            val normalized = samples[i] / 32768.0
            sumSq += normalized * normalized
        }
        val rms = sqrt(sumSq / length.coerceAtLeast(1))
        return if (rms <= 1e-9) -90.0 else (20.0 * log10(rms)).coerceIn(-90.0, 0.0)
    }

    private fun describeDeviceType(type: Int): String = when (type) {
        AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> "speaker"
        AudioDeviceInfo.TYPE_BUILTIN_EARPIECE -> "earpiece"
        AudioDeviceInfo.TYPE_BLUETOOTH_SCO -> "bluetooth_sco"
        AudioDeviceInfo.TYPE_BLE_HEADSET -> "bluetooth_le"
        AudioDeviceInfo.TYPE_WIRED_HEADSET,
        AudioDeviceInfo.TYPE_WIRED_HEADPHONES -> "wired_headset"
        AudioDeviceInfo.TYPE_USB_HEADSET,
        AudioDeviceInfo.TYPE_USB_DEVICE -> "usb_headset"
        else -> "other"
    }

    companion object {
        private const val TAG = "TalkBridgeAudio"
        private const val SAMPLE_RATE_HZ = 16000
        private const val FRAME_SIZE_SAMPLES = 320 // 20 ms frame @ 16 kHz
        private const val VAD_EMIT_INTERVAL_MS = 120L
        private const val VAD_SPEECH_THRESHOLD_DB = -42.0
    }
}

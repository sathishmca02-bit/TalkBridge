package ai.talkbridge.mobile

import android.Manifest
import android.app.role.RoleManager
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioManager
import android.os.Build
import androidx.core.content.ContextCompat
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback

/**
 * Capacitor plugin exposing honest Android call-translation capabilities,
 * Telecom role diagnostics, audio device routing, hardware AEC/NS detection,
 * and a live AudioRecord + VAD probe using official Android APIs only.
 */
@CapacitorPlugin(
    name = "TalkBridgeAudio",
    permissions = [
        Permission(strings = [Manifest.permission.RECORD_AUDIO], alias = "microphone"),
        Permission(strings = [Manifest.permission.MODIFY_AUDIO_SETTINGS], alias = "audioSettings")
    ]
)
class TalkBridgeAudioPlugin : Plugin() {

    private lateinit var audioEngine: TalkBridgeAudioEngine

    override fun load() {
        audioEngine = TalkBridgeAudioEngine(context)
    }

    override fun handleOnDestroy() {
        if (::audioEngine.isInitialized) {
            audioEngine.stopMonitor()
        }
        super.handleOnDestroy()
    }

    @PluginMethod
    fun getCapabilities(call: PluginCall) {
        val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        val isDefaultDialer = isRoleHeld(RoleManager.ROLE_DIALER)
        val isCallScreener = isRoleHeld(RoleManager.ROLE_CALL_SCREENING)
        val micGranted = hasPermission(Manifest.permission.RECORD_AUDIO)
        val phoneStateGranted = hasPermission(Manifest.permission.READ_PHONE_STATE)
        val btConnectGranted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            hasPermission(Manifest.permission.BLUETOOTH_CONNECT)
        } else {
            true
        }

        val devices = JSArray()
        for (d in audioEngine.listCommunicationDevices()) {
            devices.put(
                JSObject()
                    .put("id", d.id)
                    .put("name", d.name)
                    .put("type", d.type)
                    .put("isActive", d.isActive)
            )
        }

        val result = JSObject()
            .put("platform", "android")
            .put("apiLevel", Build.VERSION.SDK_INT)
            .put("manufacturer", Build.MANUFACTURER)
            .put("model", Build.MODEL)
            .put("audioMode", audioEngine.getAudioModeLabel(audioManager.mode))
            .put("isMicrophoneMuted", audioManager.isMicrophoneMute)
            .put("hardwareAecAvailable", audioEngine.isHardwareAecAvailable())
            .put("hardwareNsAvailable", audioEngine.isHardwareNsAvailable())
            .put("isDefaultDialerRoleHeld", isDefaultDialer)
            .put("isCallScreeningRoleHeld", isCallScreener)
            .put("permissions", JSObject()
                .put("recordAudio", micGranted)
                .put("readPhoneState", phoneStateGranted)
                .put("bluetoothConnect", btConnectGranted)
                .put("modifyAudioSettings", hasPermission(Manifest.permission.MODIFY_AUDIO_SETTINGS))
            )
            .put("audioDevices", devices)
            .put("apps", buildCallingAppMatrix(isDefaultDialer))
            .put("activeCallSummary", buildEnvironmentVerdict(audioManager.mode, micGranted))

        call.resolve(result)
    }

    @PluginMethod
    fun checkEnvironment(call: PluginCall) {
        val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        val micGranted = hasPermission(Manifest.permission.RECORD_AUDIO)
        call.resolve(buildEnvironmentVerdict(audioManager.mode, micGranted))
    }

    @PluginMethod
    fun listAudioDevices(call: PluginCall) {
        val list = JSArray()
        for (device in audioEngine.listCommunicationDevices()) {
            list.put(
                JSObject()
                    .put("id", device.id)
                    .put("name", device.name)
                    .put("type", device.type)
                    .put("isActive", device.isActive)
            )
        }
        call.resolve(JSObject().put("devices", list))
    }

    @PluginMethod
    fun setAudioRoute(call: PluginCall) {
        val route = call.getString("route")?.trim().orEmpty()
        if (route.isEmpty()) {
            call.reject("Missing audio route name (speaker, earpiece, bluetooth, wired, default).", "INVALID_ARGUMENT")
            return
        }
        val ok = audioEngine.setAudioRoute(route)
        call.resolve(JSObject().put("success", ok).put("route", route))
    }

    @PluginMethod
    fun getAudioEngineStatus(call: PluginCall) {
        val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        call.resolve(
            JSObject()
                .put("running", audioEngine.isRunning())
                .put("hasAudioFocus", audioEngine.hasFocus())
                .put("audioMode", audioEngine.getAudioModeLabel(audioManager.mode))
                .put("sampleRateHz", audioEngine.getSampleRateHz())
                .put("hardwareAecAvailable", audioEngine.isHardwareAecAvailable())
                .put("hardwareNsAvailable", audioEngine.isHardwareNsAvailable())
                .put("aecEnabled", audioEngine.isEchoCancelerEnabled())
                .put("nsEnabled", audioEngine.isNoiseSuppressorEnabled())
        )
    }

    @PluginMethod
    fun startAudioMonitor(call: PluginCall) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "onMicrophonePermissionResult")
            return
        }
        beginMonitor(call)
    }

    @PermissionCallback
    private fun onMicrophonePermissionResult(call: PluginCall) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) {
            beginMonitor(call)
        } else {
            call.reject("Microphone permission is required for live voice translation.", "PERMISSION_DENIED")
        }
    }

    @PluginMethod
    fun stopAudioMonitor(call: PluginCall) {
        audioEngine.stopMonitor()
        call.resolve(JSObject().put("stopped", true))
    }

    private fun beginMonitor(call: PluginCall) {
        val outcome = audioEngine.startMonitor { frame ->
            val js =
                "window.dispatchEvent(new CustomEvent('talkbridge:audio-vad', { detail: { rmsDb: ${frame.rmsDb}, speechActive: ${frame.speechActive}, aecEnabled: ${frame.aecEnabled}, nsEnabled: ${frame.nsEnabled} } }));"
            bridge?.executeOnMainThread {
                bridge?.webView?.evaluateJavascript(js, null)
            }
        }
        outcome.fold(
            onSuccess = {
                call.resolve(
                    JSObject()
                        .put("running", true)
                        .put("sampleRateHz", audioEngine.getSampleRateHz())
                        .put("aecEnabled", audioEngine.isEchoCancelerEnabled())
                        .put("nsEnabled", audioEngine.isNoiseSuppressorEnabled())
                )
            },
            onFailure = { err ->
                call.reject(
                    err.message ?: "Unable to start native audio monitor.",
                    "AUDIO_START_FAILED"
                )
            }
        )
    }

    private fun buildEnvironmentVerdict(audioMode: Int, micGranted: Boolean): JSObject {
        val inCellularCall = audioMode == AudioManager.MODE_IN_CALL
        val inOtherVoipCall = audioMode == AudioManager.MODE_IN_COMMUNICATION && !audioEngine.isRunning()
        val canReceiveRemoteCallAudio = !inCellularCall && !inOtherVoipCall && micGranted
        val canDeliverTranslatedAudio = !inCellularCall && !inOtherVoipCall

        val recommendedMode = when {
            inCellularCall -> "unsupported_cellular_injection"
            inOtherVoipCall -> "unsupported_third_party_voip_injection"
            !micGranted -> "permission_required"
            else -> "talkbridge_webrtc_native"
        }

        val warningMessage = when {
            inCellularCall ->
                "Active SIM call detected. Standard Android apps cannot capture remote cellular audio or inject translated speech into the outgoing SIM uplink without OEM/system privileges."
            inOtherVoipCall ->
                "Another calling app owns MODE_IN_COMMUNICATION. Android prohibits capturing or replacing another app's private call audio; use TalkBridge in-app calls for full bi-directional translation."
            !micGranted ->
                "Microphone permission is not granted yet. Allow RECORD_AUDIO to enable live translation."
            else ->
                "Full bi-directional voice translation is supported inside TalkBridge AI in-app WebRTC calls."
        }

        return JSObject()
            .put("audioMode", audioEngine.getAudioModeLabel(audioMode))
            .put("canReceiveCallAudio", canReceiveRemoteCallAudio)
            .put("canDeliverTranslatedAudio", canDeliverTranslatedAudio)
            .put("canStartBiDirectionalTranslation", canReceiveRemoteCallAudio && canDeliverTranslatedAudio)
            .put("recommendedMode", recommendedMode)
            .put("warningMessage", warningMessage)
    }

    private fun buildCallingAppMatrix(isDefaultDialer: Boolean): JSArray {
        val arr = JSArray()
        arr.put(
            appEntry(
                id = "talkbridge_webrtc",
                name = "TalkBridge AI Calls (WebRTC)",
                category = "in_app_voip",
                canCaptureRemoteCallAudio = true,
                canInjectTranslatedOutgoingAudio = true,
                supportsFullBiDirectionalTranslation = true,
                status = "supported",
                officialApi = "WebRTC / AudioRecord / AudioTrack / ConnectionService (optional)",
                limitation = "Requires both participants on TalkBridge AI (or a shared call link)."
            )
        )
        arr.put(
            appEntry(
                id = "android_sim",
                name = "Normal Android SIM Calls",
                category = "cellular",
                canCaptureRemoteCallAudio = false,
                canInjectTranslatedOutgoingAudio = false,
                supportsFullBiDirectionalTranslation = false,
                status = "limited_system_api",
                officialApi = if (isDefaultDialer) {
                    "RoleManager ROLE_DIALER held (still no non-system call uplink injection)"
                } else {
                    "CallScreeningService (incoming popup/caller ID only)"
                },
                limitation = "Android blocks regular apps from capturing VOICE_CALL / remote SIM audio and injecting translated speech into the cellular uplink. Requires privileged OEM/carrier system permissions."
            )
        )
        val thirdPartyVoipApps = listOf(
            Triple("whatsapp", "WhatsApp Calls", "com.whatsapp"),
            Triple("telegram", "Telegram Calls", "org.telegram.messenger"),
            Triple("instagram", "Instagram Calls", "com.instagram.android"),
            Triple("messenger", "Facebook Messenger Calls", "com.facebook.orca"),
            Triple("google_meet", "Google Meet Calls", "com.google.android.apps.tachyon"),
            Triple("other_voip", "Other Android VoIP Apps", "")
        )
        for ((id, name, pkg) in thirdPartyVoipApps) {
            val installed = if (pkg.isNotEmpty()) isPackageInstalled(pkg) else null
            val entry = appEntry(
                id = id,
                name = name,
                category = "third_party_voip",
                canCaptureRemoteCallAudio = false,
                canInjectTranslatedOutgoingAudio = false,
                supportsFullBiDirectionalTranslation = false,
                status = "restricted_by_android",
                officialApi = "None for private call audio capture or uplink injection",
                limitation = "Third-party VoIP apps own private communication audio (USAGE_VOICE_COMMUNICATION) which Android blocks other apps from capturing or replacing. Only TalkBridge in-app calls support bi-directional translation."
            )
            if (installed != null) {
                entry.put("installed", installed)
            }
            arr.put(entry)
        }
        return arr
    }

    private fun appEntry(
        id: String,
        name: String,
        category: String,
        canCaptureRemoteCallAudio: Boolean,
        canInjectTranslatedOutgoingAudio: Boolean,
        supportsFullBiDirectionalTranslation: Boolean,
        status: String,
        officialApi: String,
        limitation: String
    ): JSObject = JSObject()
        .put("id", id)
        .put("name", name)
        .put("category", category)
        .put("canCaptureRemoteCallAudio", canCaptureRemoteCallAudio)
        .put("canInjectTranslatedOutgoingAudio", canInjectTranslatedOutgoingAudio)
        .put("supportsFullBiDirectionalTranslation", supportsFullBiDirectionalTranslation)
        .put("status", status)
        .put("officialApi", officialApi)
        .put("limitation", limitation)

    private fun isRoleHeld(role: String): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return false
        val roleManager = context.getSystemService(RoleManager::class.java) ?: return false
        return try {
            roleManager.isRoleHeld(role)
        } catch (_: Exception) {
            false
        }
    }

    private fun hasPermission(permission: String): Boolean {
        return ContextCompat.checkSelfPermission(context, permission) ==
            PackageManager.PERMISSION_GRANTED
    }

    private fun isPackageInstalled(packageName: String): Boolean {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                context.packageManager.getPackageInfo(
                    packageName,
                    PackageManager.PackageInfoFlags.of(0)
                )
            } else {
                @Suppress("DEPRECATION")
                context.packageManager.getPackageInfo(packageName, 0)
            }
            true
        } catch (_: PackageManager.NameNotFoundException) {
            false
        }
    }
}

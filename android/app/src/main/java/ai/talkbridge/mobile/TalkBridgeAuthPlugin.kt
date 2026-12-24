package ai.talkbridge.mobile

import android.content.Context
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import android.os.CancellationSignal
import android.util.Log
import androidx.core.content.ContextCompat
import androidx.credentials.ClearCredentialStateRequest
import androidx.credentials.CredentialManager
import androidx.credentials.CredentialManagerCallback
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.GetCredentialResponse
import androidx.credentials.exceptions.ClearCredentialException
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.GetCredentialInterruptedException
import androidx.credentials.exceptions.GetCredentialProviderConfigurationException
import androidx.credentials.exceptions.GetCredentialUnsupportedException
import androidx.credentials.exceptions.NoCredentialException
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.google.android.libraries.identity.googleid.GoogleIdTokenParsingException
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Native Android Google Sign-In bridge powered by Jetpack Credential Manager.
 *
 * Returns a Google ID Token (audience = Web OAuth Client ID) so the existing
 * Firebase JS SDK validates it via GoogleAuthProvider.credential(idToken) and
 * signInWithCredential(auth, credential), keeping a single Firebase Auth session
 * and avoiding WebView OAuth workarounds.
 *
 * Diagnostic logs intentionally omit ID tokens, access tokens, and secrets.
 */
@CapacitorPlugin(name = "TalkBridgeAuth")
class TalkBridgeAuthPlugin : Plugin() {

    private val isSignInInProgress = AtomicBoolean(false)

    private fun getCredentialManager(): CredentialManager {
        return CredentialManager.create(context.applicationContext)
    }

    @PluginMethod
    fun getDiagnostics(call: PluginCall) {
        val fingerprints = readSigningFingerprints()
        val playServicesCode = GoogleApiAvailability.getInstance()
            .isGooglePlayServicesAvailable(context)
        val hasDefaultWebClientId = readStringResource("default_web_client_id").isNotBlank()
        val hasGoogleWebClientId = readStringResource("google_web_client_id").isNotBlank()

        val result = JSObject()
            .put("packageName", context.packageName)
            .put("sha1", fingerprints.first)
            .put("sha256", fingerprints.second)
            .put("playServicesAvailable", playServicesCode == ConnectionResult.SUCCESS)
            .put("playServicesStatusCode", playServicesCode)
            .put("hasDefaultWebClientId", hasDefaultWebClientId)
            .put("hasGoogleWebClientId", hasGoogleWebClientId)
            .put("networkAvailable", isNetworkAvailable())
        call.resolve(result)
    }

    @PluginMethod
    fun signInWithGoogle(call: PluginCall) {
        val currentActivity = activity
        if (currentActivity == null || currentActivity.isFinishing || currentActivity.isDestroyed) {
            rejectError(
                call = call,
                code = CODE_SIGN_IN_FAILED,
                message = "Unable to open Google Sign-In because the app screen is not active."
            )
            return
        }

        if (!isSignInInProgress.compareAndSet(false, true)) {
            Log.w(TAG, "Ignoring duplicate signInWithGoogle request while one is active.")
            rejectError(
                call = call,
                code = CODE_IN_PROGRESS,
                message = "Google Sign-In is already open. Please finish or cancel the active prompt."
            )
            return
        }

        if (!isNetworkAvailable()) {
            isSignInInProgress.set(false)
            Log.w(TAG, "Sign-in aborted: no active internet connection.")
            rejectError(
                call = call,
                code = CODE_NETWORK_ERROR,
                message = "No internet connection detected. Check your network and try again."
            )
            return
        }

        val playServicesStatus = GoogleApiAvailability.getInstance()
            .isGooglePlayServicesAvailable(context)
        if (playServicesStatus != ConnectionResult.SUCCESS) {
            isSignInInProgress.set(false)
            val statusMsg = GoogleApiAvailability.getInstance().getErrorString(playServicesStatus)
            Log.e(
                TAG,
                "Google Play Services unavailable (package=${context.packageName}, status=$playServicesStatus:$statusMsg)"
            )
            rejectError(
                call = call,
                code = CODE_PLAY_SERVICES_UNAVAILABLE,
                message = "Google Play Services is unavailable or needs updating ($statusMsg).",
                detail = "status=$playServicesStatus"
            )
            return
        }

        val serverClientId = resolveServerClientId(call)
        if (serverClientId.isBlank() || !serverClientId.endsWith(".apps.googleusercontent.com")) {
            isSignInInProgress.set(false)
            Log.e(TAG, "Invalid or missing Web OAuth Client ID (package=${context.packageName}).")
            rejectError(
                call = call,
                code = CODE_INVALID_OAUTH_CLIENT,
                message = "Google OAuth Web Client ID is missing or invalid in app configuration."
            )
            return
        }

        val fingerprints = readSigningFingerprints()
        Log.i(
            TAG,
            "Starting Credential Manager Google Sign-In (package=${context.packageName}, sha1=${fingerprints.first}, sdk=${Build.VERSION.SDK_INT})"
        )

        val googleOption = GetSignInWithGoogleOption.Builder(serverClientId).build()
        val request = GetCredentialRequest.Builder()
            .addCredentialOption(googleOption)
            .build()

        val mainExecutor = ContextCompat.getMainExecutor(currentActivity)
        val cancellationSignal = CancellationSignal()

        currentActivity.runOnUiThread {
            try {
                getCredentialManager().getCredentialAsync(
                    currentActivity,
                    request,
                    cancellationSignal,
                    mainExecutor,
                    object : CredentialManagerCallback<GetCredentialResponse, GetCredentialException> {
                        override fun onResult(result: GetCredentialResponse) {
                            isSignInInProgress.set(false)
                            handleCredentialResponse(call, result)
                        }

                        override fun onError(e: GetCredentialException) {
                            isSignInInProgress.set(false)
                            handleCredentialError(call, e, fingerprints.first)
                        }
                    }
                )
            } catch (e: Throwable) {
                isSignInInProgress.set(false)
                Log.e(TAG, "Unexpected exception launching Credential Manager: ${e.javaClass.simpleName}: ${e.message}")
                rejectError(
                    call = call,
                    code = CODE_SIGN_IN_FAILED,
                    message = "Unable to start Google Sign-In on this device.",
                    detail = e.javaClass.simpleName
                )
            }
        }
    }

    @PluginMethod
    fun signOut(call: PluginCall) {
        val clearRequest = ClearCredentialStateRequest()
        val mainExecutor = ContextCompat.getMainExecutor(context)
        try {
            getCredentialManager().clearCredentialStateAsync(
                clearRequest,
                CancellationSignal(),
                mainExecutor,
                object : CredentialManagerCallback<Void?, ClearCredentialException> {
                    override fun onResult(result: Void?) {
                        Log.i(TAG, "Cleared Credential Manager state on sign-out.")
                        call.resolve(JSObject().put("cleared", true))
                    }

                    override fun onError(e: ClearCredentialException) {
                        Log.w(TAG, "Failed clearing Credential Manager state: ${e.type} (${e.message})")
                        // Do not block Firebase sign-out if local credential state clear fails
                        call.resolve(JSObject().put("cleared", false))
                    }
                }
            )
        } catch (e: Throwable) {
            Log.w(TAG, "Exception clearing Credential Manager state: ${e.javaClass.simpleName}")
            call.resolve(JSObject().put("cleared", false))
        }
    }

    private fun handleCredentialResponse(call: PluginCall, response: GetCredentialResponse) {
        val credential = response.credential
        if (credential is CustomCredential &&
            credential.type == GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL
        ) {
            try {
                val googleCredential = GoogleIdTokenCredential.createFrom(credential.data)
                if (googleCredential.idToken.isBlank()) {
                    Log.e(TAG, "Google credential returned an empty ID token.")
                    rejectError(
                        call = call,
                        code = CODE_SIGN_IN_FAILED,
                        message = "Google returned an empty authentication token. Please try again."
                    )
                    return
                }

                // Never log googleCredential.idToken
                Log.i(
                    TAG,
                    "Google Sign-In credential received (package=${context.packageName}, hasDisplayName=${!googleCredential.displayName.isNullOrBlank()}, hasPhoto=${googleCredential.profilePictureUri != null})"
                )

                val payload = JSObject()
                    .put("idToken", googleCredential.idToken)
                    .put("email", googleCredential.id)
                    .put("displayName", googleCredential.displayName ?: "")
                    .put("profilePictureUri", googleCredential.profilePictureUri?.toString() ?: "")
                    .put("provider", "credential_manager")
                call.resolve(payload)
            } catch (e: GoogleIdTokenParsingException) {
                Log.e(TAG, "Failed parsing GoogleIdTokenCredential: ${e.message}")
                rejectError(
                    call = call,
                    code = CODE_SIGN_IN_FAILED,
                    message = "Failed to verify the Google account response. Please try again.",
                    detail = "GoogleIdTokenParsingException"
                )
            }
        } else {
            Log.e(TAG, "Unexpected credential type returned: ${credential.type}")
            rejectError(
                call = call,
                code = CODE_SIGN_IN_FAILED,
                message = "Unsupported credential type returned by Google Sign-In.",
                detail = credential.type
            )
        }
    }

    private fun handleCredentialError(
        call: PluginCall,
        error: GetCredentialException,
        sha1: String
    ) {
        val rawMsg = (error.message ?: "").trim()
        val lowerMsg = rawMsg.lowercase()
        val type = error.type

        Log.e(
            TAG,
            "Credential Manager error (package=${context.packageName}, sha1=$sha1, type=$type, message=$rawMsg)"
        )

        when {
            error is GetCredentialCancellationException -> {
                rejectError(
                    call = call,
                    code = CODE_USER_CANCELLED,
                    message = "Google Sign-In was cancelled.",
                    detail = type
                )
            }

            looksLikeDeveloperError(rawMsg) -> {
                rejectError(
                    call = call,
                    code = CODE_DEVELOPER_ERROR,
                    message = "Google OAuth configuration error (DEVELOPER_ERROR / 12500). Register Android app ${context.packageName} with SHA-1 $sha1 in Firebase / Google Cloud Console and confirm the Web OAuth Client ID matches.",
                    detail = rawMsg
                )
            }

            looksLikeInvalidOAuthClient(rawMsg) -> {
                rejectError(
                    call = call,
                    code = CODE_INVALID_OAUTH_CLIENT,
                    message = "Invalid Google OAuth client ID configuration for ${context.packageName}.",
                    detail = rawMsg
                )
            }

            looksLikeNetworkError(rawMsg) -> {
                rejectError(
                    call = call,
                    code = CODE_NETWORK_ERROR,
                    message = "Network error during Google Sign-In. Check your internet connection and try again.",
                    detail = rawMsg
                )
            }

            error is NoCredentialException -> {
                rejectError(
                    call = call,
                    code = CODE_NO_CREDENTIAL,
                    message = "No Google account available for sign-in on this device. Add a Google account in device Settings, and verify ${context.packageName} + SHA-1 ($sha1) is registered in Firebase.",
                    detail = rawMsg
                )
            }

            error is GetCredentialProviderConfigurationException -> {
                rejectError(
                    call = call,
                    code = CODE_PROVIDER_CONFIG_ERROR,
                    message = "Google Sign-In provider is missing or misconfigured on this device.",
                    detail = rawMsg
                )
            }

            error is GetCredentialUnsupportedException -> {
                rejectError(
                    call = call,
                    code = CODE_UNSUPPORTED,
                    message = "This device does not support Android Credential Manager Google Sign-In.",
                    detail = rawMsg
                )
            }

            error is GetCredentialInterruptedException -> {
                rejectError(
                    call = call,
                    code = CODE_INTERRUPTED,
                    message = "Google Sign-In was interrupted. Please tap Continue with Google again.",
                    detail = rawMsg
                )
            }

            lowerMsg.contains("play services") -> {
                rejectError(
                    call = call,
                    code = CODE_PLAY_SERVICES_UNAVAILABLE,
                    message = "Google Play Services is unavailable or outdated. Update Google Play Services and try again.",
                    detail = rawMsg
                )
            }

            else -> {
                rejectError(
                    call = call,
                    code = CODE_SIGN_IN_FAILED,
                    message = "Google Sign-In failed. Please try again.",
                    detail = if (rawMsg.isNotEmpty()) "$type: $rawMsg" else type
                )
            }
        }
    }

    private fun resolveServerClientId(call: PluginCall): String {
        val fromJs = call.getString("serverClientId")?.trim().orEmpty()
        if (fromJs.isNotBlank()) return fromJs

        val fromGoogleServices = readStringResource("default_web_client_id")
        if (fromGoogleServices.isNotBlank()) return fromGoogleServices

        return readStringResource("google_web_client_id")
    }

    private fun readStringResource(name: String): String {
        val resId = context.resources.getIdentifier(name, "string", context.packageName)
        return if (resId != 0) context.getString(resId).trim() else ""
    }

    private fun isNetworkAvailable(): Boolean {
        val manager = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
            ?: return true
        val network = manager.activeNetwork ?: return false
        val capabilities = manager.getNetworkCapabilities(network) ?: return false
        return capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }

    private fun readSigningFingerprints(): Pair<String, String> {
        return try {
            val signatures = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                val info = context.packageManager.getPackageInfo(
                    context.packageName,
                    PackageManager.GET_SIGNING_CERTIFICATES
                )
                val signingInfo = info.signingInfo
                if (signingInfo == null) {
                    emptyArray()
                } else if (signingInfo.hasMultipleSigners()) {
                    signingInfo.apkContentsSigners
                } else {
                    signingInfo.signingCertificateHistory
                }
            } else {
                @Suppress("DEPRECATION")
                context.packageManager.getPackageInfo(
                    context.packageName,
                    PackageManager.GET_SIGNATURES
                ).signatures ?: emptyArray()
            }

            val first = signatures.firstOrNull()?.toByteArray() ?: return "UNAVAILABLE" to "UNAVAILABLE"
            digestHex(first, "SHA-1") to digestHex(first, "SHA-256")
        } catch (e: Exception) {
            Log.w(TAG, "Unable to read signing certificate fingerprints: ${e.javaClass.simpleName}")
            "UNAVAILABLE" to "UNAVAILABLE"
        }
    }

    private fun digestHex(bytes: ByteArray, algorithm: String): String {
        val md = MessageDigest.getInstance(algorithm)
        return md.digest(bytes).joinToString(":") { b -> "%02X".format(b) }
    }

    private fun looksLikeDeveloperError(message: String): Boolean {
        val lower = message.lowercase()
        return lower.contains("12500") ||
            lower.contains("28444") ||
            lower.contains("developer_error") ||
            lower.contains("developer console is not set up") ||
            lower.contains("sha-1") ||
            lower.contains("sha1") ||
            lower.contains("reauth") ||
            Regex("\\[10\\]|\\b10\\s*:").containsMatchIn(message)
    }

    private fun looksLikeInvalidOAuthClient(message: String): Boolean {
        val lower = message.lowercase()
        return lower.contains("invalid_client") ||
            lower.contains("invalid audience") ||
            lower.contains("server client id") ||
            lower.contains("invalid oauth")
    }

    private fun looksLikeNetworkError(message: String): Boolean {
        val lower = message.lowercase()
        return lower.contains("network") ||
            lower.contains("timeout") ||
            lower.contains("unable to resolve host") ||
            lower.contains("connection")
    }

    private fun rejectError(
        call: PluginCall,
        code: String,
        message: String,
        detail: String? = null
    ) {
        val data = JSObject()
            .put("code", code)
            .put("packageName", context.packageName)
        if (!detail.isNullOrBlank()) {
            data.put("detail", detail)
        }
        call.reject(message, code, data)
    }

    companion object {
        private const val TAG = "TalkBridgeAuth"
        private const val CODE_USER_CANCELLED = "USER_CANCELLED"
        private const val CODE_DEVELOPER_ERROR = "DEVELOPER_ERROR"
        private const val CODE_SIGN_IN_FAILED = "SIGN_IN_FAILED"
        private const val CODE_INVALID_OAUTH_CLIENT = "INVALID_OAUTH_CLIENT"
        private const val CODE_NETWORK_ERROR = "NETWORK_ERROR"
        private const val CODE_PLAY_SERVICES_UNAVAILABLE = "PLAY_SERVICES_UNAVAILABLE"
        private const val CODE_NO_CREDENTIAL = "NO_CREDENTIAL"
        private const val CODE_PROVIDER_CONFIG_ERROR = "PROVIDER_CONFIG_ERROR"
        private const val CODE_UNSUPPORTED = "UNSUPPORTED"
        private const val CODE_INTERRUPTED = "INTERRUPTED"
        private const val CODE_IN_PROGRESS = "IN_PROGRESS"
    }
}

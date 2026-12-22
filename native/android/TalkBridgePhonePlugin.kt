package ai.talkbridge.mobile

import android.Manifest
import android.app.role.RoleManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import android.os.Build
import android.provider.ContactsContract
import android.telephony.TelephonyManager
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import org.json.JSONObject
import java.lang.ref.WeakReference

/**
 * Capacitor plugin bridging Android SIM call ring events, RoleManager Call Screening,
 * and Android ContactsContract lookups directly into TalkBridge AI.
 */
@CapacitorPlugin(
    name = "TalkBridgePhone",
    permissions = [
        Permission(strings = [Manifest.permission.READ_PHONE_STATE], alias = "phoneState"),
        Permission(strings = [Manifest.permission.READ_CALL_LOG], alias = "callLog"),
        Permission(strings = [Manifest.permission.READ_CONTACTS], alias = "contacts"),
        Permission(strings = [Manifest.permission.POST_NOTIFICATIONS], alias = "notifications")
    ]
)
class TalkBridgePhonePlugin : Plugin() {

    private var phoneStateReceiver: BroadcastReceiver? = null

    override fun load() {
        activeInstance = WeakReference(this)
        registerPhoneStateFallback()
    }

    override fun handleOnDestroy() {
        phoneStateReceiver?.let {
            try {
                context.unregisterReceiver(it)
            } catch (_: IllegalArgumentException) {
            }
        }
        phoneStateReceiver = null
        super.handleOnDestroy()
    }

    override fun handleOnNewIntent(intent: Intent?) {
        super.handleOnNewIntent(intent)
        val number = intent?.getStringExtra("talkbridge_sim_phone") ?: return
        val name = intent.getStringExtra("talkbridge_sim_name").orEmpty()
        dispatchToWebView(number, name, "")
    }

    @PluginMethod
    fun requestCallScreeningRole(call: PluginCall) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val roleManager = context.getSystemService(RoleManager::class.java)
            if (roleManager != null && !roleManager.isRoleHeld(RoleManager.ROLE_CALL_SCREENING)) {
                val intent = roleManager.createRequestRoleIntent(RoleManager.ROLE_CALL_SCREENING)
                startActivityForResult(call, intent, "onRoleResult")
                return
            }
        }
        if (getPermissionState("phoneState") != PermissionState.GRANTED) {
            requestPermissionForAlias("phoneState", call, "onPermissionResult")
            return
        }
        call.resolve(JSObject().put("granted", true))
    }

    @PermissionCallback
    private fun onPermissionResult(call: PluginCall) {
        call.resolve(JSObject().put("granted", getPermissionState("phoneState") == PermissionState.GRANTED))
    }

    @PluginMethod
    fun getDeviceContacts(call: PluginCall) {
        if (getPermissionState("contacts") != PermissionState.GRANTED) {
            requestPermissionForAlias("contacts", call, "onContactsPermissionResult")
            return
        }
        resolveDeviceContacts(call)
    }

    @PermissionCallback
    private fun onContactsPermissionResult(call: PluginCall) {
        if (getPermissionState("contacts") == PermissionState.GRANTED) {
            resolveDeviceContacts(call)
        } else {
            call.reject("READ_CONTACTS permission denied.")
        }
    }

    private fun resolveDeviceContacts(call: PluginCall) {
        val list = JSArray()
        val seen = HashSet<String>()
        val projection = arrayOf(
            ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
            ContactsContract.CommonDataKinds.Phone.NUMBER
        )
        context.contentResolver.query(
            ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
            projection,
            null,
            null,
            "${ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME} ASC"
        )?.use { cursor ->
            while (cursor.moveToNext()) {
                val name = cursor.getString(0)?.trim().orEmpty()
                val phone = cursor.getString(1)?.trim().orEmpty()
                val key = phone.replace(Regex("\\D"), "")
                if (key.isEmpty() || !seen.add(key)) continue
                list.put(
                    JSObject()
                        .put("name", name.ifEmpty { phone })
                        .put("phoneNumber", phone)
                )
            }
        }
        call.resolve(JSObject().put("contacts", list))
    }

    private fun lookupContactName(phoneNumber: String): String {
        if (phoneNumber.isEmpty() || getPermissionState("contacts") != PermissionState.GRANTED) {
            return ""
        }
        return try {
            val lookupUri = Uri.withAppendedPath(
                ContactsContract.PhoneLookup.CONTENT_FILTER_URI,
                Uri.encode(phoneNumber)
            )
            context.contentResolver.query(
                lookupUri,
                arrayOf(ContactsContract.PhoneLookup.DISPLAY_NAME),
                null,
                null,
                null
            )?.use { cursor ->
                if (cursor.moveToFirst()) cursor.getString(0)?.trim().orEmpty() else ""
            } ?: ""
        } catch (_: SecurityException) {
            ""
        }
    }

    private fun registerPhoneStateFallback() {
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(ctx: Context?, intent: Intent?) {
                if (intent?.action != TelephonyManager.ACTION_PHONE_STATE_CHANGED) return
                val state = intent.getStringExtra(TelephonyManager.EXTRA_STATE)
                if (state == TelephonyManager.EXTRA_STATE_RINGING) {
                    @Suppress("DEPRECATION")
                    val incomingNumber = intent.getStringExtra(TelephonyManager.EXTRA_INCOMING_NUMBER).orEmpty()
                    val matchedName = lookupContactName(incomingNumber)
                    dispatchToWebView(incomingNumber, matchedName, "")
                }
            }
        }
        phoneStateReceiver = receiver
        val filter = IntentFilter(TelephonyManager.ACTION_PHONE_STATE_CHANGED)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            context.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED)
        } else {
            context.registerReceiver(receiver, filter)
        }
    }

    private fun dispatchToWebView(phoneNumber: String, contactName: String, region: String) {
        val detail = JSONObject().apply {
            put("phoneNumber", phoneNumber)
            put("contactName", contactName)
            put("region", region)
        }.toString()

        val js = "window.dispatchEvent(new CustomEvent('talkbridge:sim-incoming-call', { detail: $detail }));"
        bridge?.executeOnMainThread {
            bridge?.webView?.evaluateJavascript(js, null)
        }
    }

    companion object {
        private var activeInstance: WeakReference<TalkBridgePhonePlugin>? = null

        fun emitIncomingSimCall(phoneNumber: String, contactName: String, region: String) {
            activeInstance?.get()?.dispatchToWebView(phoneNumber, contactName, region)
        }
    }
}

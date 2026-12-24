package ai.talkbridge.mobile

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.ContactsContract
import android.telecom.Call
import android.telecom.CallScreeningService
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

/**
 * Android 10+ (API 29+) CallScreeningService that detects incoming SIM calls
 * without requiring full Default Dialer replacement, resolves saved Android
 * Contacts automatically via ContactsContract, posts a high-priority notification,
 * and wakes TalkBridge AI in the WebView.
 */
class TalkBridgeCallScreeningService : CallScreeningService() {

    override fun onScreenCall(callDetails: Call.Details) {
        // Only handle incoming cellular/SIM calls; allow call to ring normally
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q &&
            callDetails.callDirection == Call.Details.DIRECTION_INCOMING
        ) {
            val handle: Uri? = callDetails.handle
            val incomingNumber = handle?.schemeSpecificPart?.trim().orEmpty()
            val rawCallerName = callDetails.callerDisplayName?.trim().orEmpty()
            val callerDisplay = rawCallerName.ifEmpty {
                resolveContactNameFromPhoneBook(incomingNumber)
            }

            // Dispatch immediately to active Capacitor WebView if running
            TalkBridgePhonePlugin.emitIncomingSimCall(
                phoneNumber = incomingNumber,
                contactName = callerDisplay,
                region = inferIndianRegionHint(incomingNumber)
            )

            // Post high-priority heads-up / full-screen notification so user can tap straight into live translation
            showIncomingCallPopupNotification(incomingNumber, callerDisplay)
        }

        // Allow the normal SIM phone call through unmodified
        respondToCall(callDetails, CallResponse.Builder().build())
    }

    private fun resolveContactNameFromPhoneBook(phoneNumber: String): String {
        if (phoneNumber.isEmpty()) return ""
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.READ_CONTACTS)
            != PackageManager.PERMISSION_GRANTED
        ) {
            return ""
        }
        return try {
            val lookupUri = Uri.withAppendedPath(
                ContactsContract.PhoneLookup.CONTENT_FILTER_URI,
                Uri.encode(phoneNumber)
            )
            contentResolver.query(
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

    private fun showIncomingCallPopupNotification(phoneNumber: String, contactName: String) {
        val manager = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
        val channelId = "talkbridge_incoming_sim_call"

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                channelId,
                "Incoming SIM Call Translator",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Shows an instant popup when a mobile call arrives so you can translate live."
            }
            manager.createNotificationChannel(channel)
        }

        val launchIntent = packageManager.getLaunchIntentForPackage(packageName)?.apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
            putExtra("talkbridge_sim_phone", phoneNumber)
            putExtra("talkbridge_sim_name", contactName)
        } ?: return

        val pendingIntent = PendingIntent.getActivity(
            this,
            1001,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val title = if (contactName.isNotEmpty()) {
            "Incoming Call: $contactName"
        } else if (phoneNumber.isNotEmpty()) {
            "Incoming Call: $phoneNumber"
        } else {
            "Incoming SIM Call"
        }

        val notification = NotificationCompat.Builder(this, channelId)
            .setSmallIcon(android.R.drawable.sym_call_incoming)
            .setContentTitle(title)
            .setContentText("Tap to open TalkBridge live auto-translator")
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setAutoCancel(true)
            .setFullScreenIntent(pendingIntent, true)
            .setContentIntent(pendingIntent)
            .build()

        manager.notify(4201, notification)
    }

    private fun inferIndianRegionHint(phoneNumber: String): String {
        return when {
            phoneNumber.startsWith("+9111") || phoneNumber.startsWith("011") -> "Delhi NCR"
            phoneNumber.startsWith("+9144") || phoneNumber.startsWith("044") -> "Chennai / TN"
            phoneNumber.startsWith("+9122") || phoneNumber.startsWith("022") -> "Mumbai"
            else -> ""
        }
    }
}

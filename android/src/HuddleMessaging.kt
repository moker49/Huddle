package org.efren.huddle

import android.app.*
import android.content.*
import android.util.Base64
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import java.net.*
import javax.crypto.Cipher
import javax.crypto.spec.*
import org.json.JSONObject

internal val Context.pushPrefs get() = getSharedPreferences("notifications", Context.MODE_PRIVATE)
internal val Context.alerts get() = getSystemService(NotificationManager::class.java)
internal const val CHANNEL = "messages"
internal const val HOME = "https://chat.efren.org"
@Volatile internal var visibleTopic = ""

internal fun Context.clearTopic(id: String) {
    alerts.cancel(id, 1)
    if (alerts.activeNotifications.none { it.id == 1 && it.tag != id }) alerts.cancel(2)
}

class HuddleMessaging : FirebaseMessagingService() {
    override fun onNewToken(token: String) {
        if (!pushPrefs.getBoolean("enabled", false)) return
        val secret = pushPrefs.getString("secret", null) ?: return
        // The next authenticated launch also reconciles the current token.
        runCatching {
            val connection = URL("$HOME/api/push/rotate").openConnection() as HttpURLConnection
            try {
                connection.connectTimeout = 4000
                connection.readTimeout = 4000
                connection.instanceFollowRedirects = false
                connection.doOutput = true
                connection.setRequestProperty("Content-Type", "application/json")
                connection.outputStream.use { it.write(JSONObject().put("secret", secret).put("token", token).toString().toByteArray()) }
                connection.responseCode
            } finally { connection.disconnect() }
        }
    }

    override fun onMessageReceived(message: RemoteMessage) {
        val secret = pushPrefs.getString("secret", null) ?: return
        val preview = runCatching {
            val bytes = Base64.decode(message.data.getValue("box"), Base64.DEFAULT)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            val key = secret.chunked(2).map { it.toInt(16).toByte() }.toByteArray()
            cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, bytes, 0, 12))
            JSONObject(String(cipher.doFinal(bytes, 12, bytes.size - 12), Charsets.UTF_8))
        }.getOrNull() ?: return
        val id = preview.optString("topicId")
        if (!id.matches(Regex("[a-z0-9]+"))) return
        val target = if (preview.optBoolean("participation")) "$id/participation" else id
        mainExecutor.execute {
            if (!alerts.areNotificationsEnabled() || visibleTopic == target ||
                !pushPrefs.getBoolean("enabled", false) || secret != pushPrefs.getString("secret", null)) return@execute
            val intent = Intent(this, MainActivity::class.java).setAction(target).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP)
            val tap = PendingIntent.getActivity(this, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            fun builder() = Notification.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.ic_notification).setGroup("huddles")
                .setGroupAlertBehavior(Notification.GROUP_ALERT_CHILDREN)
                .setCategory(Notification.CATEGORY_MESSAGE).setAutoCancel(true)
            alerts.notify(target, 1, builder().setContentTitle(preview.optString("title"))
                .setContentText(preview.optString("body")).setContentIntent(tap).build())
            alerts.notify(2, builder().setGroupSummary(true).setContentTitle("Huddle")
                .setNumber(preview.optInt("unreadCount")).build())
        }
    }
}

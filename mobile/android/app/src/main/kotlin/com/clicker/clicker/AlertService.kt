package com.clicker.clicker

import androidx.core.app.NotificationCompat
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.net.Uri
import android.os.Build
import android.os.IBinder
import android.util.Base64
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Keeps a light connection to the PC's private alert channel and shows its messages as notifications:
 * new briefings, and "your agent needs your OK" with Approve / Reject buttons.
 * Messages are encrypted on the PC with a key derived from the Pocket PC key; only this phone can read them.
 */
class AlertService : Service() {
    @Volatile private var running = false
    @Volatile private var connection: HttpURLConnection? = null
    private var worker: Thread? = null
    private var networkCallback: ConnectivityManager.NetworkCallback? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopSelf()
            return START_NOT_STICKY
        }
        Alerts.createChannels(this)
        val notification = NotificationCompat.Builder(this, Alerts.CHANNEL_SERVICE)
            .setSmallIcon(R.drawable.ic_stat_pocketpc)
            .setContentTitle("Pocket PC")
            .setContentText("Ready for briefings and approvals")
            .setContentIntent(Alerts.openAppIntent(this, "clicker://open/home", 1))
            .setOngoing(true)
            .setShowWhen(false)
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .build()
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(SERVICE_NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING)
        } else {
            startForeground(SERVICE_NOTIFICATION_ID, notification)
        }
        if (!running) start()
        return START_STICKY
    }

    private fun start() {
        running = true
        // When the phone switches networks, drop the old connection right away instead of waiting for a timeout.
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        networkCallback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                connection?.disconnect()
            }
        }.also { runCatching { cm.registerDefaultNetworkCallback(it) } }

        worker = Thread {
            var backoff = 3_000L
            while (running) {
                val prefs = Alerts.prefs(this)
                val topic = prefs.getString("alerts", "") ?: ""
                if (topic.isEmpty() || prefs.getString("alertsEnabled", "1") != "1") {
                    stopSelf()
                    return@Thread
                }
                try {
                    listen(prefs, topic)
                    backoff = 3_000L
                } catch (_: Exception) {
                    // Network trouble: try again a bit later.
                }
                if (!running) break
                try {
                    Thread.sleep(backoff)
                } catch (_: InterruptedException) {
                    break
                }
                backoff = (backoff * 2).coerceAtMost(60_000L)
            }
        }.apply {
            name = "pocketpc-alerts"
            start()
        }
    }

    private fun listen(prefs: SharedPreferences, topic: String) {
        // First run: only new messages from now on.
        val since = prefs.getString("alertsSince", null) ?: (System.currentTimeMillis() / 1000).toString().also {
            prefs.edit().putString("alertsSince", it).apply()
        }
        val conn = URL("https://ntfy.sh/$topic/json?since=$since").openConnection() as HttpURLConnection
        connection = conn
        conn.connectTimeout = 20_000
        conn.readTimeout = 100_000 // ntfy sends a keepalive every 45 s
        try {
            if (conn.responseCode != 200) throw IllegalStateException("HTTP ${conn.responseCode}")
            BufferedReader(InputStreamReader(conn.inputStream)).use { reader ->
                while (running) {
                    val line = reader.readLine() ?: break
                    if (line.isBlank()) continue
                    val event = JSONObject(line)
                    if (event.optString("event") != "message") continue
                    val attachment = event.optJSONObject("attachment")?.optString("url") ?: ""
                    handle(event.optString("message"), attachment)
                    prefs.edit().putString("alertsSince", event.optString("id")).apply()
                }
            }
        } finally {
            conn.disconnect()
            connection = null
        }
    }

    private fun handle(message: String, attachmentUrl: String) {
        val token = Alerts.prefs(this).getString("bearerToken", "") ?: ""
        val alert = Alerts.decrypt(message, token) ?: return
        // A new briefing comes with its full text: keep it on the phone so it can be read without the PC.
        if (alert.kind == "briefing" && attachmentUrl.startsWith("https://")) {
            runCatching { Alerts.saveBriefing(this, alert.id, attachmentUrl, token) }
        }
        Alerts.show(this, alert)
    }

    override fun onDestroy() {
        running = false
        connection?.disconnect()
        worker?.interrupt()
        networkCallback?.let {
            runCatching { (getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager).unregisterNetworkCallback(it) }
        }
        super.onDestroy()
    }

    companion object {
        const val ACTION_STOP = "com.clicker.clicker.STOP_ALERTS"
        const val SERVICE_NOTIFICATION_ID = 4100

        fun start(context: Context) {
            val intent = Intent(context, AlertService::class.java)
            runCatching {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent) else context.startService(intent)
            }
        }

        fun stop(context: Context) {
            runCatching { context.stopService(Intent(context, AlertService::class.java)) }
        }
    }
}

/** Shared helpers for alerts: decryption, channels and notifications. */
object Alerts {
    const val CHANNEL_APPROVAL = "pocketpc_approvals"
    const val CHANNEL_BRIEFING = "pocketpc_briefings"
    const val CHANNEL_INFO = "pocketpc_info"
    const val CHANNEL_SERVICE = "pocketpc_connection"

    fun prefs(context: Context): SharedPreferences = context.getSharedPreferences("clicker_prefs", Context.MODE_PRIVATE)

    data class Alert(val kind: String, val title: String, val body: String, val id: String)

    fun decrypt(message: String, token: String): Alert? {
        if (!message.startsWith("pp1:") || token.isEmpty()) return null
        return try {
            val raw = Base64.decode(message.removePrefix("pp1:"), Base64.DEFAULT)
            val key = MessageDigest.getInstance("SHA-256").digest("pocketpc-alerts\n$token".toByteArray())
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, raw, 0, 12))
            val json = JSONObject(String(cipher.doFinal(raw, 12, raw.size - 12), Charsets.UTF_8))
            Alert(json.optString("kind", "info"), json.optString("title"), json.optString("body"), json.optString("id"))
        } catch (_: Exception) {
            null // not for us, or the key changed
        }
    }

    /** Folder shared with the Flutter side (BriefingStore): one JSON file per briefing. */
    fun briefingsDir(context: Context): java.io.File = java.io.File(context.filesDir, "briefings").apply { mkdirs() }

    fun saveBriefing(context: Context, id: String, url: String, token: String) {
        if (!Regex("^[\\w-]+$").matches(id)) return
        val conn = URL(url).openConnection() as HttpURLConnection
        conn.connectTimeout = 20_000
        conn.readTimeout = 30_000
        val text = try {
            conn.inputStream.bufferedReader().readText()
        } finally {
            conn.disconnect()
        }
        val json = decryptBlob(text.trim(), token) ?: return
        val dir = briefingsDir(context)
        val tmp = java.io.File(dir, "$id.json.tmp")
        tmp.writeText(json)
        tmp.renameTo(java.io.File(dir, "$id.json"))
    }

    /** "pp1z:" + base64(iv | AES-GCM ciphertext | tag) of gzipped JSON. */
    fun decryptBlob(text: String, token: String): String? {
        if (!text.startsWith("pp1z:") || token.isEmpty()) return null
        return try {
            val raw = Base64.decode(text.removePrefix("pp1z:"), Base64.DEFAULT)
            val key = MessageDigest.getInstance("SHA-256").digest("pocketpc-alerts\n$token".toByteArray())
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, raw, 0, 12))
            val zipped = cipher.doFinal(raw, 12, raw.size - 12)
            java.util.zip.GZIPInputStream(zipped.inputStream()).bufferedReader(Charsets.UTF_8).readText()
        } catch (_: Exception) {
            null
        }
    }

    fun createChannels(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL_APPROVAL, "Agent approvals", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "Your agent asks before sending, paying or deleting anything."
            }
        )
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL_BRIEFING, "Briefings", NotificationManager.IMPORTANCE_DEFAULT).apply {
                description = "When a new briefing is ready."
            }
        )
        manager.createNotificationChannel(NotificationChannel(CHANNEL_INFO, "Other alerts", NotificationManager.IMPORTANCE_DEFAULT))
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL_SERVICE, "Background connection", NotificationManager.IMPORTANCE_MIN).apply {
                description = "Android requires this while Pocket PC listens for alerts. You can hide it."
                setShowBadge(false)
            }
        )
    }

    fun notificationId(id: String): Int = 5000 + (id.hashCode() and 0x0fffffff) % 100000

    fun openAppIntent(context: Context, link: String, requestCode: Int): PendingIntent {
        val intent = Intent(context, MainActivity::class.java).apply {
            data = Uri.parse(link)
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        return PendingIntent.getActivity(context, requestCode, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    fun show(context: Context, alert: Alert) {
        createChannels(context)
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val nid = notificationId(alert.id.ifEmpty { alert.title + System.currentTimeMillis() })
        val (channel, link) = when (alert.kind) {
            "approval" -> CHANNEL_APPROVAL to "clicker://open/agent"
            "briefing" -> CHANNEL_BRIEFING to "clicker://open/briefings?id=${Uri.encode(alert.id)}"
            else -> CHANNEL_INFO to "clicker://open/home"
        }
        val builder = NotificationCompat.Builder(context, channel)
            .setSmallIcon(R.drawable.ic_stat_pocketpc)
            .setColor(0xFF22E1FF.toInt())
            .setContentTitle(alert.title)
            .setContentText(alert.body.lineSequence().firstOrNull() ?: "")
            .setStyle(NotificationCompat.BigTextStyle().bigText(alert.body))
            .setContentIntent(openAppIntent(context, link, nid))
            .setPriority(if (alert.kind == "approval") NotificationCompat.PRIORITY_HIGH else NotificationCompat.PRIORITY_DEFAULT)
            .setAutoCancel(true)
        if (alert.kind == "approval" && alert.id.isNotEmpty()) {
            builder.setCategory(NotificationCompat.CATEGORY_MESSAGE)
            builder.addAction(NotificationCompat.Action.Builder(0, "Approve", actionIntent(context, alert, nid, true)).build())
            builder.addAction(NotificationCompat.Action.Builder(0, "Reject", actionIntent(context, alert, nid, false)).build())
        }
        manager.notify(nid, builder.build())
    }

    private fun actionIntent(context: Context, alert: Alert, nid: Int, approve: Boolean): PendingIntent {
        val intent = Intent(context, AlertActionReceiver::class.java).apply {
            action = if (approve) "approve" else "reject"
            putExtra("id", alert.id)
            putExtra("title", alert.body.lineSequence().firstOrNull() ?: alert.title)
            putExtra("nid", nid)
        }
        return PendingIntent.getBroadcast(context, nid * 2 + if (approve) 1 else 0, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    /** Replaces a notification with a short result line. */
    fun showResult(context: Context, nid: Int, title: String, text: String, openOnTap: Boolean) {
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val builder = NotificationCompat.Builder(context, CHANNEL_APPROVAL)
            .setSmallIcon(R.drawable.ic_stat_pocketpc)
            .setColor(0xFF22E1FF.toInt())
            .setContentTitle(title)
            .setContentText(text)
            .setOnlyAlertOnce(true)
            .setAutoCancel(true)
        if (openOnTap) builder.setContentIntent(openAppIntent(context, "clicker://open/agent", nid))
        if (!openOnTap) builder.setTimeoutAfter(8_000)
        manager.notify(nid, builder.build())
    }
}

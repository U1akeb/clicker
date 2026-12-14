package com.clicker.clicker

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/** Approve / Reject pressed right in the notification: tells the PC without opening the app. */
class AlertActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val id = intent.getStringExtra("id") ?: return
        val nid = intent.getIntExtra("nid", 0)
        val what = intent.getStringExtra("title") ?: "the request"
        val approve = intent.action == "approve"
        val pending = goAsync()
        Alerts.showResult(context, nid, if (approve) "Approving…" else "Rejecting…", what, openOnTap = false)
        Thread {
            try {
                val ok = send(context, id, approve)
                if (ok) {
                    Alerts.showResult(context, nid, if (approve) "Approved" else "Rejected", what, openOnTap = false)
                } else {
                    Alerts.showResult(context, nid, "Couldn't reach your PC", "Tap to open Pocket PC and answer there.", openOnTap = true)
                }
            } finally {
                pending.finish()
            }
        }.start()
    }

    private fun send(context: Context, id: String, approve: Boolean): Boolean {
        val prefs = Alerts.prefs(context)
        val token = prefs.getString("bearerToken", "") ?: ""
        val base = prefs.getString("baseUrl", "") ?: ""
        if (token.isEmpty()) return false
        if (base.isNotEmpty() && post(base, token, id, approve)) return true
        // The PC may have a new address since the app last ran: ask its beacon, then try again.
        val fresh = latestAddress(prefs.getString("beacon", "") ?: "") ?: return false
        if (fresh == base) return false
        prefs.edit().putString("baseUrl", fresh).apply()
        return post(fresh, token, id, approve)
    }

    private fun post(base: String, token: String, id: String, approve: Boolean): Boolean = try {
        val conn = URL("${base.trimEnd('/')}/api/chat/approve").openConnection() as HttpURLConnection
        conn.requestMethod = "POST"
        conn.connectTimeout = 15_000
        conn.readTimeout = 15_000
        conn.doOutput = true
        conn.setRequestProperty("Authorization", "Bearer $token")
        conn.setRequestProperty("Content-Type", "application/json")
        conn.outputStream.use { it.write(JSONObject().put("id", id).put("approved", approve).toString().toByteArray()) }
        val code = conn.responseCode
        conn.disconnect()
        code in 200..299
    } catch (_: Exception) {
        false
    }

    private fun latestAddress(beacon: String): String? {
        if (beacon.isEmpty()) return null
        return try {
            val conn = URL("https://ntfy.sh/$beacon/json?poll=1&since=all").openConnection() as HttpURLConnection
            conn.connectTimeout = 15_000
            conn.readTimeout = 15_000
            val lines = conn.inputStream.bufferedReader().readLines()
            conn.disconnect()
            lines.asReversed().firstNotNullOfOrNull { line ->
                runCatching { JSONObject(JSONObject(line).optString("message")).optString("url") }.getOrNull()?.takeIf { it.startsWith("http") }
            }
        } catch (_: Exception) {
            null
        }
    }
}

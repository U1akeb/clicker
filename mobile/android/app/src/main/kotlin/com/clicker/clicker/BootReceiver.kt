package com.clicker.clicker

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Starts listening for alerts again after the phone restarts or the app is updated. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val prefs = Alerts.prefs(context)
        if (prefs.getString("alertsEnabled", "1") == "1" && !prefs.getString("alerts", "").isNullOrEmpty()) {
            AlertService.start(context)
        }
    }
}

package com.bookmyzone.fast.notifications

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import androidx.core.content.ContextCompat

/**
 * Restarts FloorMonitorService after device reboot or app update when an admin
 * session is still actively monitored.
 */
class FloorMonitorBootReceiver : BroadcastReceiver() {

  override fun onReceive(context: Context, intent: Intent?) {
    val action = intent?.action ?: return
    if (action != Intent.ACTION_BOOT_COMPLETED && action != Intent.ACTION_MY_PACKAGE_REPLACED) {
      return
    }
    val store = FloorMonitorStore(context)
    if (!store.isEnabled() || store.cookieHeader().isEmpty() || store.venueId().isEmpty()) {
      return
    }
    try {
      val serviceIntent = Intent(context, FloorMonitorService::class.java).apply {
        this.action = FloorMonitorService.ACTION_START
      }
      ContextCompat.startForegroundService(context, serviceIntent)
    } catch (e: Exception) {
      Log.w(TAG, "Unable to restart FloorMonitorService on $action: ${e.message}")
    }
  }

  companion object {
    private const val TAG = "FloorMonitorBootRx"
  }
}

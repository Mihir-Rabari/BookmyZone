package com.bookmyzone.fast.notifications

import android.content.Intent
import android.util.Log
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

/**
 * React Native bridge exposing FloorMonitorService controls to JS.
 */
class FloorMonitorModule(
  private val reactContext: ReactApplicationContext,
) : ReactContextBaseJavaModule(reactContext) {

  private val store = FloorMonitorStore(reactContext)

  override fun getName(): String = "FloorMonitor"

  @ReactMethod
  fun start(
    apiBaseUrl: String,
    venueId: String,
    venueName: String,
    timezone: String,
    cookieHeader: String,
  ) {
    if (apiBaseUrl.isBlank() || venueId.isBlank() || cookieHeader.isBlank()) return
    store.configure(apiBaseUrl, venueId, venueName, timezone, cookieHeader)
    try {
      val intent = Intent(reactContext, FloorMonitorService::class.java).apply {
        action = FloorMonitorService.ACTION_START
      }
      ContextCompat.startForegroundService(reactContext, intent)
    } catch (e: Exception) {
      Log.w(TAG, "Failed to start FloorMonitorService: ${e.message}")
    }
  }

  @ReactMethod
  fun updateCookie(cookieHeader: String) {
    if (cookieHeader.isBlank()) return
    store.updateCookie(cookieHeader)
  }

  @ReactMethod
  fun stop() {
    store.clear()
    try {
      reactContext.stopService(Intent(reactContext, FloorMonitorService::class.java))
    } catch (e: Exception) {
      Log.w(TAG, "Failed to stop FloorMonitorService: ${e.message}")
    }
  }

  companion object {
    private const val TAG = "FloorMonitorModule"
  }
}

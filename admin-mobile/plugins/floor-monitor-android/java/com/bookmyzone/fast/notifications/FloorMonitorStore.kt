package com.bookmyzone.fast.notifications

import android.content.Context
import android.content.SharedPreferences

/**
 * Persists floor-monitoring configuration and de-duplication state across
 * process restarts, app closes, and device reboots.
 */
class FloorMonitorStore(context: Context) {

  private val prefs: SharedPreferences =
    context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

  @Synchronized
  fun configure(
    apiBaseUrl: String,
    venueId: String,
    venueName: String,
    timezone: String,
    cookieHeader: String,
  ) {
    val cleanBase = apiBaseUrl.trim().trimEnd('/')
    val cleanVenue = venueId.trim()
    val previousVenue = prefs.getString(KEY_VENUE_ID, null)
    val previousBase = prefs.getString(KEY_API_BASE_URL, null)
    val changedTarget = previousVenue != cleanVenue || previousBase != cleanBase

    val editor = prefs.edit()
      .putBoolean(KEY_ENABLED, true)
      .putString(KEY_API_BASE_URL, cleanBase)
      .putString(KEY_VENUE_ID, cleanVenue)
      .putString(KEY_VENUE_NAME, venueName.trim().ifEmpty { "VirtualPlaystation" })
      .putString(KEY_TIMEZONE, timezone.trim().ifEmpty { "Asia/Kolkata" })
      .putString(KEY_COOKIE_HEADER, cookieHeader.trim())

    if (changedTarget) {
      editor
        .putBoolean(KEY_BASELINE_DONE, false)
        .remove(KEY_SEEN_BOOKINGS)
        .remove(KEY_NOTIFIED_ENDING_SOON)
        .remove(KEY_NOTIFIED_ENDED)
    }
    editor.apply()
  }

  @Synchronized
  fun updateCookie(cookieHeader: String) {
    val clean = cookieHeader.trim()
    if (clean.isEmpty()) return
    prefs.edit().putString(KEY_COOKIE_HEADER, clean).apply()
  }

  @Synchronized
  fun isEnabled(): Boolean = prefs.getBoolean(KEY_ENABLED, false)

  @Synchronized
  fun apiBaseUrl(): String = prefs.getString(KEY_API_BASE_URL, "") ?: ""

  @Synchronized
  fun venueId(): String = prefs.getString(KEY_VENUE_ID, "") ?: ""

  @Synchronized
  fun venueName(): String = prefs.getString(KEY_VENUE_NAME, "VirtualPlaystation") ?: "VirtualPlaystation"

  @Synchronized
  fun timezone(): String = prefs.getString(KEY_TIMEZONE, "Asia/Kolkata") ?: "Asia/Kolkata"

  @Synchronized
  fun cookieHeader(): String = prefs.getString(KEY_COOKIE_HEADER, "") ?: ""

  @Synchronized
  fun isBaselineDone(): Boolean = prefs.getBoolean(KEY_BASELINE_DONE, false)

  @Synchronized
  fun setBaselineDone(done: Boolean) {
    prefs.edit().putBoolean(KEY_BASELINE_DONE, done).apply()
  }

  @Synchronized
  fun getSeenBookingIds(): Set<String> = readOrderedSet(KEY_SEEN_BOOKINGS)

  @Synchronized
  fun saveSeenBookingIds(ids: Set<String>) = writeOrderedSet(KEY_SEEN_BOOKINGS, ids)

  @Synchronized
  fun getNotifiedEndingSoon(): Set<String> = readOrderedSet(KEY_NOTIFIED_ENDING_SOON)

  @Synchronized
  fun saveNotifiedEndingSoon(keys: Set<String>) = writeOrderedSet(KEY_NOTIFIED_ENDING_SOON, keys)

  @Synchronized
  fun getNotifiedEnded(): Set<String> = readOrderedSet(KEY_NOTIFIED_ENDED)

  @Synchronized
  fun saveNotifiedEnded(keys: Set<String>) = writeOrderedSet(KEY_NOTIFIED_ENDED, keys)

  @Synchronized
  fun clear() {
    prefs.edit().clear().apply()
  }

  private fun readOrderedSet(key: String): LinkedHashSet<String> {
    val raw = prefs.getString(key, null) ?: return LinkedHashSet()
    val out = LinkedHashSet<String>()
    for (part in raw.split('\n')) {
      val trimmed = part.trim()
      if (trimmed.isNotEmpty()) out.add(trimmed)
    }
    return out
  }

  private fun writeOrderedSet(key: String, values: Set<String>) {
    val list = if (values.size > MAX_SET_SIZE) {
      values.toList().takeLast(MAX_SET_SIZE)
    } else {
      values.toList()
    }
    prefs.edit().putString(key, list.joinToString("\n")).apply()
  }

  companion object {
    private const val PREFS_NAME = "bmz_floor_monitor"
    private const val KEY_ENABLED = "enabled"
    private const val KEY_API_BASE_URL = "api_base_url"
    private const val KEY_VENUE_ID = "venue_id"
    private const val KEY_VENUE_NAME = "venue_name"
    private const val KEY_TIMEZONE = "timezone"
    private const val KEY_COOKIE_HEADER = "cookie_header"
    private const val KEY_BASELINE_DONE = "baseline_done"
    private const val KEY_SEEN_BOOKINGS = "seen_booking_ids"
    private const val KEY_NOTIFIED_ENDING_SOON = "notified_ending_soon"
    private const val KEY_NOTIFIED_ENDED = "notified_ended"
    private const val MAX_SET_SIZE = 300
  }
}

package com.bookmyzone.fast.notifications

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.net.Uri
import android.os.Build
import android.os.IBinder
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.bookmyzone.fast.MainActivity
import com.bookmyzone.fast.R
import com.facebook.react.modules.network.OkHttpClientProvider
import java.net.URLEncoder
import java.text.SimpleDateFormat
import java.util.Date
import java.util.LinkedHashMap
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.regex.Pattern
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject

/**
 * Foreground Service that polls the Book My Zone backend every 20 seconds so
 * admins receive local notifications for new bookings, sessions ending within
 * 5 minutes, and sessions whose time is up — even when the app is closed.
 */
class FloorMonitorService : Service() {

  private lateinit var store: FloorMonitorStore
  private var scheduler: ScheduledExecutorService? = null
  private val polling = AtomicBoolean(false)

  // Bounded in-memory caches to reduce repeated catalog lookups per poll.
  private val stationLabels = boundedCache<String>(120)
  private val customerNames = boundedCache<String>(300)
  private val bookingCustomerIds = boundedCache<String>(300)

  override fun onCreate() {
    super.onCreate()
    store = FloorMonitorStore(this)
    ensureChannels()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      stopSelfCleanly()
      return START_NOT_STICKY
    }

    if (!store.isEnabled() || store.apiBaseUrl().isEmpty() || store.venueId().isEmpty() || store.cookieHeader().isEmpty()) {
      stopSelfCleanly()
      return START_NOT_STICKY
    }

    startMonitorForeground()
    ensureSchedulerRunning()
    return START_STICKY
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onDestroy() {
    scheduler?.shutdownNow()
    scheduler = null
    super.onDestroy()
  }

  private fun stopSelfCleanly() {
    scheduler?.shutdownNow()
    scheduler = null
    ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    stopSelf()
  }

  private fun startMonitorForeground() {
    val notification = buildMonitorNotification()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      ServiceCompat.startForeground(
        this,
        NOTIFICATION_ID_MONITOR,
        notification,
        ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING,
      )
    } else {
      ServiceCompat.startForeground(
        this,
        NOTIFICATION_ID_MONITOR,
        notification,
        0,
      )
    }
  }

  private fun ensureSchedulerRunning() {
    if (scheduler != null && !scheduler!!.isShutdown) return
    val exec = Executors.newSingleThreadScheduledExecutor { runnable ->
      Thread(runnable, "bmz-floor-monitor").apply { isDaemon = true }
    }
    exec.scheduleWithFixedDelay(
      {
        if (!polling.compareAndSet(false, true)) return@scheduleWithFixedDelay
        try {
          pollOnce()
        } catch (t: Throwable) {
          Log.w(TAG, "Poll failed: ${t.message}")
        } finally {
          polling.set(false)
        }
      },
      INITIAL_DELAY_SECONDS,
      POLL_INTERVAL_SECONDS,
      TimeUnit.SECONDS,
    )
    scheduler = exec
  }

  private fun pollOnce() {
    if (!store.isEnabled()) {
      stopSelfCleanly()
      return
    }
    val baseUrl = store.apiBaseUrl()
    val venueId = store.venueId()
    val cookie = store.cookieHeader()
    if (baseUrl.isEmpty() || venueId.isEmpty() || cookie.isEmpty()) {
      stopSelfCleanly()
      return
    }

    val client = OkHttpClientProvider.getOkHttpClient()
    val tz = safeTimeZone(store.timezone())
    val baselineDone = store.isBaselineDone()

    // 1. Live floor: refreshes station labels and checks active session timers.
    val floorJson = fetchJson(client, "$baseUrl/api/v1/admin/venues/$venueId/live-floor", cookie)
    if (floorJson == null && !store.isEnabled()) return
    if (floorJson != null) {
      processLiveFloor(client, baseUrl, venueId, cookie, floorJson, tz, baselineDone)
    }

    // 2. Bookings list (last 12h onwards): detects newly created bookings.
    val fromMs = System.currentTimeMillis() - TimeUnit.HOURS.toMillis(12)
    val fromIso = URLEncoder.encode(formatIsoUtc(fromMs), "UTF-8")
    val bookingsJson = fetchJson(
      client,
      "$baseUrl/api/v1/admin/venues/$venueId/bookings?from=$fromIso&limit=100",
      cookie,
    )
    if (bookingsJson == null && !store.isEnabled()) return
    if (bookingsJson != null) {
      processBookings(client, baseUrl, venueId, cookie, bookingsJson, tz, baselineDone)
    }
  }

  private fun processLiveFloor(
    client: OkHttpClient,
    baseUrl: String,
    venueId: String,
    cookie: String,
    floorJson: JSONObject,
    tz: TimeZone,
    baselineDone: Boolean,
  ) {
    val serverNowMs = parseIsoMs(floorJson.optString("at", "")) ?: System.currentTimeMillis()
    val stations = floorJson.optJSONArray("stations") ?: return

    val notifiedEndingSoon = LinkedHashSet(store.getNotifiedEndingSoon())
    val notifiedEnded = LinkedHashSet(store.getNotifiedEnded())
    var endingChanged = false
    var endedChanged = false

    for (i in 0 until stations.length()) {
      val s = stations.optJSONObject(i) ?: continue
      val stationId = s.optString("stationId", "")
      val stationLabel = s.optString("label", "").ifEmpty { "Station" }
      if (stationId.isNotEmpty()) stationLabels[stationId] = stationLabel

      val session = s.optJSONObject("session")
      val allocation = s.optJSONObject("allocation")
      if (session == null || allocation == null) continue

      val bookingId = allocation.optString("bookingId", "")
      val endAtStr = allocation.optString("endAt", "")
      if (bookingId.isEmpty() || endAtStr.isEmpty()) continue

      val endAtMs = parseIsoMs(endAtStr) ?: continue
      val remainingSec = (endAtMs - serverNowMs) / 1000L
      val key = "$bookingId:$endAtStr"
      val endTimeText = formatClock(endAtMs, tz)

      if (remainingSec in 1..ENDING_SOON_WINDOW_SECONDS) {
        if (!notifiedEndingSoon.contains(key)) {
          val customerName = resolveCustomerNameForBooking(client, baseUrl, venueId, cookie, bookingId)
          val minsLeft = maxOf(1L, (remainingSec + 59L) / 60L)
          val title = "Session ending soon — $stationLabel"
          val body = "$customerName has $minsLeft min left (ends at $endTimeText)"
          postAlertNotification(
            notificationId = stableNotificationId("soon:$key"),
            channelId = CHANNEL_SESSION_ALERTS,
            title = title,
            body = body,
            bookingId = bookingId,
          )
          notifiedEndingSoon.add(key)
          endingChanged = true
        }
      } else if (remainingSec <= 0L) {
        if (!notifiedEnded.contains(key)) {
          // On the very first scan, ignore sessions that ended more than 15 min ago to avoid spam.
          if (!baselineDone && remainingSec < -STALE_ENDED_THRESHOLD_SECONDS) {
            notifiedEnded.add(key)
            endedChanged = true
          } else {
            val customerName = resolveCustomerNameForBooking(client, baseUrl, venueId, cookie, bookingId)
            val title = "Session time's up — $stationLabel"
            val body = "$customerName's session ended at $endTimeText"
            postAlertNotification(
              notificationId = stableNotificationId("ended:$key"),
              channelId = CHANNEL_SESSION_ALERTS,
              title = title,
              body = body,
              bookingId = bookingId,
            )
            notifiedEnded.add(key)
            endedChanged = true
            if (notifiedEndingSoon.add(key)) endingChanged = true
          }
        }
      }
    }

    if (endingChanged) store.saveNotifiedEndingSoon(notifiedEndingSoon)
    if (endedChanged) store.saveNotifiedEnded(notifiedEnded)
  }

  private fun processBookings(
    client: OkHttpClient,
    baseUrl: String,
    venueId: String,
    cookie: String,
    bookingsJson: JSONObject,
    tz: TimeZone,
    baselineDone: Boolean,
  ) {
    val items: JSONArray = bookingsJson.optJSONArray("items") ?: JSONArray()
    val seen = LinkedHashSet(store.getSeenBookingIds())

    if (!baselineDone) {
      for (i in 0 until items.length()) {
        val b = items.optJSONObject(i) ?: continue
        val id = b.optString("id", "")
        if (id.isNotEmpty()) seen.add(id)
      }
      store.saveSeenBookingIds(seen)
      store.setBaselineDone(true)
      Log.i(TAG, "Baseline complete with ${seen.size} existing bookings")
      return
    }

    var changed = false
    for (i in 0 until items.length()) {
      val b = items.optJSONObject(i) ?: continue
      val id = b.optString("id", "")
      if (id.isEmpty() || seen.contains(id)) continue

      seen.add(id)
      changed = true

      val state = b.optString("state", "")
      if (state !in NOTIFIABLE_BOOKING_STATES) continue

      val stationId = b.optString("stationId", "")
      val customerId = b.optString("customerId", "")
      if (customerId.isNotEmpty()) bookingCustomerIds[id] = customerId

      val stationLabel = stationLabels[stationId] ?: "Station"
      val customerName = if (customerId.isNotEmpty()) {
        resolveCustomerName(client, baseUrl, venueId, cookie, customerId)
      } else {
        "Guest"
      }

      val current = b.optJSONObject("current")
      val startAtMs = parseIsoMs(current?.optString("startAt", "") ?: "")
      val startText = if (startAtMs != null) formatClock(startAtMs, tz) else "Upcoming"
      val reservedMinutes = b.optInt("reservedMinutes", 0)
      val durationText = formatDuration(reservedMinutes)
      val players = b.optInt("players", 1)
      val playerWord = if (players == 1) "player" else "players"

      val title = "New booking — $stationLabel"
      val body = if (durationText.isNotEmpty()) {
        "$customerName · $startText ($durationText, $players $playerWord)"
      } else {
        "$customerName · $startText ($players $playerWord)"
      }
      postAlertNotification(
        notificationId = stableNotificationId("booking:$id"),
        channelId = CHANNEL_NEW_BOOKINGS,
        title = title,
        body = body,
        bookingId = id,
      )
    }

    if (changed) store.saveSeenBookingIds(seen)
  }

  private fun resolveCustomerNameForBooking(
    client: OkHttpClient,
    baseUrl: String,
    venueId: String,
    cookie: String,
    bookingId: String,
  ): String {
    var customerId = bookingCustomerIds[bookingId]
    if (customerId.isNullOrEmpty()) {
      val bookingJson = fetchJson(
        client,
        "$baseUrl/api/v1/admin/venues/$venueId/bookings/$bookingId",
        cookie,
      )
      customerId = bookingJson?.optString("customerId", "")?.takeIf { it.isNotEmpty() }
      if (customerId != null) bookingCustomerIds[bookingId] = customerId
    }
    return if (customerId != null) {
      resolveCustomerName(client, baseUrl, venueId, cookie, customerId)
    } else {
      "Guest"
    }
  }

  private fun resolveCustomerName(
    client: OkHttpClient,
    baseUrl: String,
    venueId: String,
    cookie: String,
    customerId: String,
  ): String {
    customerNames[customerId]?.let { return it }
    val json = fetchJson(
      client,
      "$baseUrl/api/v1/admin/venues/$venueId/customers/$customerId",
      cookie,
    )
    val name = json?.optString("displayName", "")?.trim().orEmpty()
    if (name.isNotEmpty()) {
      customerNames[customerId] = name
      return name
    }
    return "Guest"
  }

  private fun fetchJson(client: OkHttpClient, url: String, cookie: String): JSONObject? {
    val req = Request.Builder()
      .url(url)
      .get()
      .header("Accept", "application/json")
      .header("Cookie", cookie)
      .build()

    return try {
      client.newCall(req).execute().use { res ->
        if (res.code == 401) {
          Log.w(TAG, "Received 401 from backend; clearing FloorMonitor and stopping service")
          store.clear()
          stopSelfCleanly()
          return null
        }
        if (!res.isSuccessful) {
          Log.w(TAG, "HTTP ${res.code} polling $url")
          return null
        }
        val body = res.body?.string() ?: return null
        JSONObject(body)
      }
    } catch (e: Exception) {
      Log.w(TAG, "Network error polling $url: ${e.message}")
      null
    }
  }

  private fun buildMonitorNotification(): Notification {
    val openIntent = Intent(this, MainActivity::class.java).apply {
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
    }
    val pi = PendingIntent.getActivity(
      this,
      0,
      openIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    val venue = store.venueName()
    return NotificationCompat.Builder(this, CHANNEL_MONITOR)
      .setSmallIcon(R.drawable.ic_stat_bmz)
      .setContentTitle("Book My Zone")
      .setContentText("Monitoring $venue for bookings & session alerts")
      .setOngoing(true)
      .setSilent(true)
      .setShowWhen(false)
      .setPriority(NotificationCompat.PRIORITY_MIN)
      .setCategory(NotificationCompat.CATEGORY_SERVICE)
      .setContentIntent(pi)
      .build()
  }

  private fun postAlertNotification(
    notificationId: Int,
    channelId: String,
    title: String,
    body: String,
    bookingId: String,
  ) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      val granted = ContextCompat.checkSelfPermission(
        this,
        Manifest.permission.POST_NOTIFICATIONS,
      ) == PackageManager.PERMISSION_GRANTED
      if (!granted) {
        Log.w(TAG, "POST_NOTIFICATIONS not granted; skipping alert: $title")
        return
      }
    }

    val deepLink = Intent(Intent.ACTION_VIEW, Uri.parse("bmz-fast:///bookings/${Uri.encode(bookingId)}")).apply {
      `package` = packageName
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
    }
    val pi = PendingIntent.getActivity(
      this,
      notificationId,
      deepLink,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

    val notification = NotificationCompat.Builder(this, channelId)
      .setSmallIcon(R.drawable.ic_stat_bmz)
      .setContentTitle(title)
      .setContentText(body)
      .setStyle(NotificationCompat.BigTextStyle().bigText(body))
      .setAutoCancel(true)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setDefaults(NotificationCompat.DEFAULT_ALL)
      .setContentIntent(pi)
      .build()

    try {
      NotificationManagerCompat.from(this).notify(notificationId, notification)
    } catch (e: SecurityException) {
      Log.w(TAG, "SecurityException posting notification: ${e.message}")
    }
  }

  private fun ensureChannels() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

    val monitor = NotificationChannel(
      CHANNEL_MONITOR,
      "Floor monitor",
      NotificationManager.IMPORTANCE_MIN,
    ).apply {
      description = "Quiet background indicator while monitoring bookings and sessions"
      setSound(null, null)
      enableVibration(false)
      setShowBadge(false)
    }

    val newBookings = NotificationChannel(
      CHANNEL_NEW_BOOKINGS,
      "New bookings",
      NotificationManager.IMPORTANCE_HIGH,
    ).apply {
      description = "Alerts when a new booking is created"
      enableVibration(true)
    }

    val sessionAlerts = NotificationChannel(
      CHANNEL_SESSION_ALERTS,
      "Session timers",
      NotificationManager.IMPORTANCE_HIGH,
    ).apply {
      description = "Alerts 5 minutes before a session ends and when time is up"
      enableVibration(true)
    }

    manager.createNotificationChannel(monitor)
    manager.createNotificationChannel(newBookings)
    manager.createNotificationChannel(sessionAlerts)
  }

  companion object {
    private const val TAG = "FloorMonitorService"
    const val ACTION_START = "com.bookmyzone.fast.action.START_MONITOR"
    const val ACTION_STOP = "com.bookmyzone.fast.action.STOP_MONITOR"

    private const val CHANNEL_MONITOR = "bmz_monitor"
    private const val CHANNEL_NEW_BOOKINGS = "bmz_new_bookings"
    private const val CHANNEL_SESSION_ALERTS = "bmz_session_alerts"

    private const val NOTIFICATION_ID_MONITOR = 1001
    private const val INITIAL_DELAY_SECONDS = 1L
    private const val POLL_INTERVAL_SECONDS = 20L
    private const val ENDING_SOON_WINDOW_SECONDS = 300L
    private const val STALE_ENDED_THRESHOLD_SECONDS = 900L

    private val NOTIFIABLE_BOOKING_STATES = setOf("pending_payment", "confirmed", "live")
    private val ISO_PATTERN = Pattern.compile(
      "^(\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2})(?:\\.(\\d+))?(Z|[+-]\\d{2}:?\\d{2})$",
    )

    private fun <V> boundedCache(maxEntries: Int): MutableMap<String, V> =
      object : LinkedHashMap<String, V>(maxEntries, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, V>?): Boolean =
          size > maxEntries
      }

    private fun stableNotificationId(key: String): Int =
      (key.hashCode() and 0x7FFFFFFF).let { if (it < 2000) it + 2000 else it }

    private fun safeTimeZone(id: String): TimeZone {
      val tz = TimeZone.getTimeZone(id)
      return tz ?: TimeZone.getTimeZone("Asia/Kolkata")
    }

    private fun formatIsoUtc(ms: Long): String {
      val sdf = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US)
      sdf.timeZone = TimeZone.getTimeZone("UTC")
      return sdf.format(Date(ms))
    }

    private fun formatClock(ms: Long, tz: TimeZone): String {
      val sdf = SimpleDateFormat("h:mm a", Locale.US)
      sdf.timeZone = tz
      return sdf.format(Date(ms))
    }

    private fun formatDuration(minutes: Int): String {
      if (minutes <= 0) return ""
      val hours = minutes / 60
      val rem = minutes % 60
      return when {
        hours > 0 && rem > 0 -> "${hours}h ${rem}m"
        hours > 0 -> "${hours}h"
        else -> "${rem}m"
      }
    }

    private fun parseIsoMs(raw: String): Long? {
      val trimmed = raw.trim()
      if (trimmed.isEmpty()) return null
      val m = ISO_PATTERN.matcher(trimmed)
      if (!m.matches()) return null
      val base = m.group(1) ?: return null
      val frac = m.group(2)
      val offsetRaw = m.group(3) ?: return null
      val offset = when {
        offsetRaw == "Z" -> "+0000"
        offsetRaw.contains(":") -> offsetRaw.replace(":", "")
        else -> offsetRaw
      }
      val millis = if (frac != null) {
        val padded = (frac + "000").substring(0, 3)
        padded.toLongOrNull() ?: 0L
      } else {
        0L
      }
      return try {
        val sdf = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ssZ", Locale.US)
        val parsed = sdf.parse(base + offset) ?: return null
        parsed.time + millis
      } catch (_: Exception) {
        null
      }
    }
  }
}

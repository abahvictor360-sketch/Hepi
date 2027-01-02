package app.hepi.android

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import app.hepi.core.Applications

/** The follow-up reminder: a notification at most once a day when applications have had no news for a week. */
object Reminders {
    private const val CHANNEL = "follow-ups"
    private const val ID = 7001

    fun allowed(ctx: Context) =
        Build.VERSION.SDK_INT < 33 || ctx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    fun check(ctx: Context) {
        val prefs = Prefs(ctx)
        val due = Applications.dueForFollowUp(prefs.applications.all()).size
        val today = java.time.LocalDate.now().toString()
        if (due == 0 || prefs.followUpNoticeDay == today || !allowed(ctx)) return
        prefs.followUpNoticeDay = today
        val nm = ctx.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CHANNEL, ctx.getString(R.string.followup_channel), NotificationManager.IMPORTANCE_DEFAULT))
        val open = PendingIntent.getActivity(
            ctx, 0, Intent(ctx, ApplicationsActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val text = "$due job application${if (due == 1) " has" else "s have"} had no news for a week. Hepi can draft short follow-up emails for you to send."
        val n = android.app.Notification.Builder(ctx, CHANNEL)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(ctx.getString(R.string.followup_title))
            .setContentText(text)
            .setStyle(android.app.Notification.BigTextStyle().bigText(text))
            .setContentIntent(open)
            .setAutoCancel(true)
            .build()
        runCatching { nm.notify(ID, n) }
    }
}

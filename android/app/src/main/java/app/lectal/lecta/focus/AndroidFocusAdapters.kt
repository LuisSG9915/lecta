package app.lectal.lecta.focus

import android.app.AlarmManager
import android.app.AutomaticZenRule
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.service.notification.Condition

private val CONDITION_ID: Uri = Uri.parse("condition://app.lectal.lecta/retiro")
private const val RULE_NAME = "Lectura con Lecta"

/** Adaptador real: solo AutomaticZenRule, jamás el filtro global. */
class AndroidZenApi(private val context: Context) : ZenApi {
    private val nm = context.getSystemService(NotificationManager::class.java)

    override fun hasPolicyAccess() = nm.isNotificationPolicyAccessGranted

    override fun createRule(): String? {
        val rule = AutomaticZenRule(
            RULE_NAME,
            ComponentName(context, LectaConditionService::class.java),
            CONDITION_ID,
            NotificationManager.INTERRUPTION_FILTER_PRIORITY,
            true,
        )
        return nm.addAutomaticZenRule(rule)
    }

    override fun ruleExists(id: String) = nm.getAutomaticZenRule(id) != null

    override fun setRuleActive(id: String, active: Boolean) {
        nm.setAutomaticZenRuleState(
            id,
            Condition(CONDITION_ID, RULE_NAME, if (active) Condition.STATE_TRUE else Condition.STATE_FALSE),
        )
    }
}

/** Alarma inexacta que despierta aunque el proceso haya muerto (sin permiso de alarmas exactas). */
class AlarmSafetyScheduler(private val context: Context) : SafetyScheduler {
    private val am = context.getSystemService(AlarmManager::class.java)

    private fun intent() = PendingIntent.getBroadcast(
        context,
        0,
        Intent(context, FocusSafetyReceiver::class.java).setAction(ACTION),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

    override fun schedule(atEpochMs: Long) {
        // Ventana corta: setAndAllowWhileIdle deja hasta 1 h de margen, inútil para un Retiro de 25 min.
        am.setWindow(AlarmManager.RTC_WAKEUP, atEpochMs, WINDOW_MS, intent())
    }

    override fun cancel() {
        am.cancel(intent())
    }

    companion object {
        const val ACTION = "app.lectal.lecta.FOCUS_SAFETY_OFF"
        const val WINDOW_MS = 60_000L
    }
}

class PrefsFocusStore(context: Context) : FocusStateStore {
    private val p = context.getSharedPreferences("lecta_focus", Context.MODE_PRIVATE)

    override var ruleId: String?
        get() = p.getString("ruleId", null)
        set(v) = p.edit().putString("ruleId", v).apply()
    override var active: Boolean
        get() = p.getBoolean("active", false)
        set(v) = p.edit().putBoolean("active", v).apply()
    override var deadlineMs: Long
        get() = p.getLong("deadline", 0)
        set(v) = p.edit().putLong("deadline", v).apply()
}

fun focusController(context: Context) = FocusRuleController(
    AndroidZenApi(context),
    AlarmSafetyScheduler(context),
    PrefsFocusStore(context),
) { System.currentTimeMillis() }

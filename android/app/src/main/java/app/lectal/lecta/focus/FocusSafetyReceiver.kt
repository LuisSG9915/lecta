package app.lectal.lecta.focus

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Alarma de seguridad: apaga la regla aunque el proceso estuviera muerto. */
class FocusSafetyReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == AlarmSafetyScheduler.ACTION) focusController(context).onSafetyDeadline()
    }
}

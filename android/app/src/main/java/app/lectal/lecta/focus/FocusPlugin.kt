package app.lectal.lecta.focus

import android.content.Intent
import android.provider.Settings
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/** Puente: solo traduce llamadas JS a [FocusRuleController]. */
@CapacitorPlugin(name = "Focus")
class FocusPlugin : Plugin() {
    private val ctl by lazy { focusController(context) }

    @PluginMethod
    fun start(call: PluginCall) {
        // getLong de Capacitor devuelve null si el número llega como Int: se lee del JSON.
        val dur = call.data.optLong("durationMs", -1L).takeIf { it > 0 }
        val out = JSObject()
        when (val r = ctl.start(dur)) {
            is StartResult.Started -> out.put("state", "started").put("deadlineMs", r.deadlineMs)
            StartResult.NoPermission -> out.put("state", "no-permission")
            StartResult.Failed -> out.put("state", "failed")
        }
        call.resolve(out)
    }

    @PluginMethod
    fun stop(call: PluginCall) {
        ctl.stop()
        call.resolve()
    }

    /** Al abrir la app: limpia una regla huérfana si no hay Retiro en curso. */
    @PluginMethod
    fun cleanup(call: PluginCall) {
        val cleaned = ctl.cleanupOnOpen(call.getBoolean("retreatRunning", false) == true)
        call.resolve(JSObject().put("cleaned", cleaned))
    }

    @PluginMethod
    fun hasPermission(call: PluginCall) {
        call.resolve(JSObject().put("granted", AndroidZenApi(context).hasPolicyAccess()))
    }

    @PluginMethod
    fun openPermissionSettings(call: PluginCall) {
        val i = Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(i)
        call.resolve()
    }
}

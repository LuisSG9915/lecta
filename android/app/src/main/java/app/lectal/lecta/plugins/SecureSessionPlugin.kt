package app.lectal.lecta.plugins

import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/** Puente: solo traduce llamadas JS a [SessionStore]. */
@CapacitorPlugin(name = "SecureSession")
class SecureSessionPlugin : Plugin() {
    private val store by lazy { SessionStore(context) }

    @PluginMethod
    fun get(call: PluginCall) {
        call.resolve(JSObject().put("token", store.get()))
    }

    @PluginMethod
    fun set(call: PluginCall) {
        val t = call.getString("token") ?: return call.reject("token requerido")
        store.set(t)
        call.resolve()
    }

    @PluginMethod
    fun clear(call: PluginCall) {
        store.clear()
        call.resolve()
    }
}

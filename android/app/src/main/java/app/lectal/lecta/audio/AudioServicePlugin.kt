package app.lectal.lecta.audio

import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/** Puente: solo arranca y detiene el servicio en primer plano. */
@CapacitorPlugin(name = "AudioService")
class AudioServicePlugin : Plugin() {
    @PluginMethod
    fun start(call: PluginCall) {
        PlaybackService.start(context)
        call.resolve()
    }

    @PluginMethod
    fun stop(call: PluginCall) {
        PlaybackService.stop(context)
        call.resolve()
    }
}

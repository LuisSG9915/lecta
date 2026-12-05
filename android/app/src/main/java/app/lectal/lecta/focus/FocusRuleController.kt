package app.lectal.lecta.focus

/** Acceso al sistema de «No molestar» (lo implementa NotificationManager en producción). */
interface ZenApi {
    fun hasPolicyAccess(): Boolean

    /** Crea la regla «Lectura con Lecta» y devuelve su id. */
    fun createRule(): String?

    fun ruleExists(id: String): Boolean

    /** Activa o apaga la regla con Condition STATE_TRUE / STATE_FALSE. */
    fun setRuleActive(id: String, active: Boolean)
}

/** Apagado de seguridad: dispara [FocusRuleController.onSafetyDeadline] aunque la app muera. */
interface SafetyScheduler {
    fun schedule(atEpochMs: Long)

    fun cancel()
}

/** Estado que sobrevive a la muerte del proceso. */
interface FocusStateStore {
    var ruleId: String?
    var active: Boolean
    var deadlineMs: Long
}

sealed interface StartResult {
    data class Started(val deadlineMs: Long) : StartResult

    data object NoPermission : StartResult

    data object Failed : StartResult
}

/**
 * Ciclo de vida de la AutomaticZenRule del Retiro. Nunca toca el filtro global
 * (setInterruptionFilter): solo la regla propia, con tres defensas:
 * apagado programado al fin del Retiro con tope duro, limpieza al abrir la
 * app sin Retiro en curso y ninguna regla sin plazo.
 */
class FocusRuleController(
    private val api: ZenApi,
    private val scheduler: SafetyScheduler,
    private val store: FocusStateStore,
    private val now: () -> Long,
) {
    fun start(durationMs: Long?): StartResult {
        if (!api.hasPolicyAccess()) return StartResult.NoPermission
        val id =
            store.ruleId?.takeIf { api.ruleExists(it) }
                ?: runCatching { api.createRule() }.getOrNull()
                ?: return StartResult.Failed
        store.ruleId = id
        val wanted = durationMs?.takeIf { it > 0 } ?: MAX_DURATION_MS
        val deadline = now() + minOf(wanted, MAX_DURATION_MS)
        // El plazo se agenda ANTES de activar: si la app muere entre las dos, ya hay apagado.
        scheduler.schedule(deadline)
        store.deadlineMs = deadline
        return try {
            api.setRuleActive(id, true)
            store.active = true
            StartResult.Started(deadline)
        } catch (e: RuntimeException) {
            scheduler.cancel()
            store.deadlineMs = 0
            StartResult.Failed
        }
    }

    fun stop() {
        store.ruleId?.let { runCatching { api.setRuleActive(it, false) } }
        scheduler.cancel()
        store.active = false
        store.deadlineMs = 0
    }

    /** Al abrir la app: una regla activa sin Retiro en curso se apaga. Devuelve si limpió. */
    fun cleanupOnOpen(retreatRunning: Boolean): Boolean {
        if (!store.active || retreatRunning) return false
        stop()
        return true
    }

    /**
     * El sistema enlazó el servicio de condición (arranque, reinicio, proceso nuevo): si el plazo
     * ya venció se apaga; si no, se reagenda la alarma (se pierde con el reinicio y con force-stop).
     */
    fun reconcile() {
        if (!store.active) return
        if (now() >= store.deadlineMs) stop() else scheduler.schedule(store.deadlineMs)
    }

    /** Llegó la alarma de seguridad (puede ser en un proceso recién creado). */
    fun onSafetyDeadline() {
        if (store.active || store.ruleId != null) stop()
    }

    companion object {
        const val MAX_DURATION_MS = 3L * 60 * 60 * 1000
    }
}

package app.lectal.lecta.focus

import android.net.Uri
import android.service.notification.ConditionProviderService

/** Propietario de la regla: Android lo exige. El estado lo fija la app con setAutomaticZenRuleState. */
class LectaConditionService : ConditionProviderService() {
    override fun onConnected() = focusController(applicationContext).reconcile()

    override fun onSubscribe(conditionId: Uri?) = Unit

    override fun onUnsubscribe(conditionId: Uri?) = Unit
}

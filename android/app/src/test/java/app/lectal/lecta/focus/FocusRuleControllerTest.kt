package app.lectal.lecta.focus

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private class FakeZen(var access: Boolean = true) : ZenApi {
    val active = mutableMapOf<String, Boolean>()
    var created = 0
    var failActivate = false

    override fun hasPolicyAccess() = access

    var failCreate = false

    override fun createRule(): String {
        if (failCreate) throw SecurityException("tope")
        created++
        return "rule-$created".also { active[it] = false }
    }

    override fun ruleExists(id: String) = active.containsKey(id)

    override fun setRuleActive(id: String, active: Boolean) {
        if (failActivate && active) throw SecurityException("boom")
        this.active[id] = active
    }
}

private class FakeScheduler : SafetyScheduler {
    var at: Long? = null

    override fun schedule(atEpochMs: Long) {
        at = atEpochMs
    }

    override fun cancel() {
        at = null
    }
}

private class FakeStore : FocusStateStore {
    override var ruleId: String? = null
    override var active = false
    override var deadlineMs = 0L
}

class FocusRuleControllerTest {
    private val zen = FakeZen()
    private val sched = FakeScheduler()
    private val store = FakeStore()
    private var clock = 1_000L
    private val ctl = FocusRuleController(zen, sched, store) { clock }

    @Test
    fun startWithoutPermissionDoesNothing() {
        zen.access = false
        assertEquals(StartResult.NoPermission, ctl.start(60_000))
        assertEquals(0, zen.created)
        assertNull(sched.at)
    }

    @Test
    fun startSchedulesDeadlineAndActivates() {
        val r = ctl.start(60_000) as StartResult.Started
        assertEquals(61_000L, r.deadlineMs)
        assertEquals(61_000L, sched.at)
        assertTrue(zen.active["rule-1"]!!)
        assertTrue(store.active)
    }

    @Test
    fun noDurationUsesHardCap() {
        val r = ctl.start(null) as StartResult.Started
        assertEquals(1_000L + FocusRuleController.MAX_DURATION_MS, r.deadlineMs)
    }

    @Test
    fun durationAboveCapIsClamped() {
        val r = ctl.start(FocusRuleController.MAX_DURATION_MS * 5) as StartResult.Started
        assertEquals(1_000L + FocusRuleController.MAX_DURATION_MS, r.deadlineMs)
    }

    @Test
    fun ruleIsReusedAcrossRetreats() {
        ctl.start(1000)
        ctl.stop()
        ctl.start(1000)
        assertEquals(1, zen.created)
    }

    @Test
    fun failedActivationCancelsDeadline() {
        zen.failActivate = true
        assertEquals(StartResult.Failed, ctl.start(1000))
        assertNull(sched.at)
        assertFalse(store.active)
    }

    @Test
    fun stopTurnsRuleOffAndCancelsAlarm() {
        ctl.start(1000)
        ctl.stop()
        assertFalse(zen.active["rule-1"]!!)
        assertNull(sched.at)
        assertFalse(store.active)
    }

    @Test
    fun cleanupOnOpenTurnsOffOrphanRule() {
        ctl.start(1000)
        assertTrue(ctl.cleanupOnOpen(retreatRunning = false))
        assertFalse(zen.active["rule-1"]!!)
    }

    @Test
    fun cleanupKeepsRuleWhenRetreatRuns() {
        ctl.start(1000)
        assertFalse(ctl.cleanupOnOpen(retreatRunning = true))
        assertTrue(zen.active["rule-1"]!!)
    }

    @Test
    fun safetyDeadlineTurnsRuleOff() {
        ctl.start(1000)
        ctl.onSafetyDeadline()
        assertFalse(zen.active["rule-1"]!!)
        assertFalse(store.active)
    }

    @Test
    fun createRuleFailureReturnsFailedWithoutThrowing() {
        zen.failCreate = true
        assertEquals(StartResult.Failed, ctl.start(1000))
        assertNull(sched.at)
    }

    @Test
    fun reconcileTurnsOffExpiredRule() {
        ctl.start(1000)
        sched.cancel()
        clock = 10_000
        ctl.reconcile()
        assertFalse(zen.active["rule-1"]!!)
        assertFalse(store.active)
    }

    @Test
    fun reconcileReschedulesPendingDeadline() {
        val r = ctl.start(60_000) as StartResult.Started
        sched.cancel()
        clock = 2_000
        ctl.reconcile()
        assertEquals(r.deadlineMs, sched.at)
        assertTrue(zen.active["rule-1"]!!)
    }

    @Test
    fun reconcileDoesNothingWhenInactive() {
        ctl.reconcile()
        assertNull(sched.at)
    }
}
